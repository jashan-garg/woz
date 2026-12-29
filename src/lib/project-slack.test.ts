import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as grafanaWebhook } from "../app/api/webhooks/grafana/projects/[linkId]/route.ts";
import { POST as slackWebhook } from "../app/api/webhooks/slack/route.ts";
import { closeDatabase, database, projectInvestigationQueue, projectSlackQueue, queueClient } from "./db.ts";
import { githubSource, openIncidentSource, sealIncidentSource } from "./project-incident-sources.ts";
import { openSlackToken, projectAlertSecret, sealSlackToken, verifySlackRequest } from "./project-slack-api.ts";
import type { ProjectInvestigationJob, ProjectSlackJob } from "./project-slack-events.ts";
import { removeSlackLink, saveSlackLink, SlackChannelConflict, SlackProjectUnavailable } from "./project-slack-links.ts";
import { checkMonitor } from "./project-monitor.ts";
import { takeQuota } from "./rate-limit.ts";
import { processProjectSlackJob } from "./project-slack-worker.ts";
import { projectIncidentSources, projectSlackAlerts, projectSlackLinks, userProjects } from "./schema.ts";
import { sign } from "./signatures.ts";

const signingSecret = "slack-test-signing-key";
const seconds = () => String(Math.floor(Date.now() / 1000));
function signedSlackRequest(body: unknown, timestamp = seconds()) {
  const raw = JSON.stringify(body);
  return new Request("https://woz.example.test/api/webhooks/slack", {
    method: "POST",
    headers: {
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": "v0=" + sign(signingSecret, `v0:${timestamp}:${raw}`),
    },
    body: raw,
  });
}

it("authenticates Slack's raw body and rejects tampering or replay after five minutes", async () => {
  const timestamp = "1797680000";
  const request = signedSlackRequest({ type: "url_verification", challenge: "expected" }, timestamp);
  const raw = await request.text();
  const now = Number(timestamp) * 1000;
  expect(verifySlackRequest(request.headers, raw, signingSecret, now)).toBe(true);
  expect(verifySlackRequest(request.headers, raw + " ", signingSecret, now)).toBe(false);
  expect(verifySlackRequest(request.headers, raw, signingSecret, now + 300_001)).toBe(false);
});

it("binds each encrypted credential and Grafana secret to the individual connection", () => {
  vi.stubEnv("WOZ_SLACK_ENCRYPTION_KEY", randomBytes(32).toString("base64url"));
  try {
    const token = "xoxb-test-token";
    const sealed = sealSlackToken(token, "link-a");
    expect(sealed).not.toContain(token);
    expect(openSlackToken(sealed, "link-a")).toBe(token);
    expect(() => openSlackToken(sealed, "link-b")).toThrow();
    expect(projectAlertSecret("link-a")).not.toBe(projectAlertSecret("link-b"));
  } finally {
    vi.unstubAllEnvs();
  }
});

const testDatabase = process.env.WOZ_SLACK_TEST_DATABASE_URL;
describe.skipIf(!testDatabase)("project Slack integration", () => {
  beforeAll(async () => {
    const url = new URL(testDatabase!);
    if (url.hostname !== "127.0.0.1" || url.pathname !== "/woz_slack_test") {
      throw new Error("Use a disposable loopback database named woz_slack_test.");
    }
    vi.stubEnv("DATABASE_URL", url.href);
    vi.stubEnv("AUTH_URL", "https://woz.example.test");
    vi.stubEnv("WOZ_SLACK_ENCRYPTION_KEY", randomBytes(32).toString("base64url"));
    vi.stubEnv("WOZ_SLACK_SIGNING_SECRET", signingSecret);
    vi.stubEnv("WOZ_SLACK_CLIENT_ID", "test-client-id");
    vi.stubEnv("WOZ_SLACK_CLIENT_SECRET", "test-client-secret");
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    await migrate(database(), { migrationsFolder: "drizzle" });
  });

  afterAll(async () => {
    await closeDatabase();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("reserves quota atomically across competing requests and isolates accounts", async () => {
    const results = await Promise.all(Array.from({ length: 16 }, () => takeQuota("a", "test", 5)));
    expect(results.filter(Boolean)).toHaveLength(5);
    expect(await takeQuota("b", "test", 5)).toBe(true);
    expect(await takeQuota("a", "another", 5)).toBe(true);
  });

  it("routes signed alerts and threaded chat to only the matching workspace and project", async () => {
    const db = database();
    const [{ id: a }, { id: b }] = await db.insert(userProjects).values([
      { ownerSubject: "owner-a", name: "Mercury", environment: "staging", description: "MERCURY_PRIVATE" },
      { ownerSubject: "owner-b", name: "Venus", environment: "production", description: "VENUS_PRIVATE" },
    ]).returning({ id: userProjects.id });
    const grant = { token: "xoxb-test-a", botUserId: "UWOZ", appId: "AWOZ", channelId: "C123456", channelName: "incidents" };
    await saveSlackLink(a, "owner-a", { ...grant, teamId: "TAAAA" });
    await saveSlackLink(b, "owner-b", { ...grant, token: "xoxb-test-b", teamId: "TBBBB" });
    await expect(saveSlackLink(b, "owner-b", { ...grant, teamId: "TAAAA" })).rejects.toBeInstanceOf(SlackChannelConflict);
    await expect(saveSlackLink(a, "owner-b", { ...grant, teamId: "TBBBB" })).rejects.toBeInstanceOf(SlackProjectUnavailable);
    const [linkA] = await db.select().from(projectSlackLinks).where(eq(projectSlackLinks.projectId, a));
    const [linkB] = await db.select().from(projectSlackLinks).where(eq(projectSlackLinks.projectId, b));
    expect(linkB.teamId).toBe("TBBBB");

    const posts: Array<{ token: string; channel: string; thread?: string; text: string; ts: string }> = [];
    const generations: Array<{ model: string; input: string; store: boolean }> = [];
    let simulateShared = false;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input);
      const auth = new Headers(init?.headers).get("authorization") ?? "";
      if (url.href.startsWith("https://slack.com/api/conversations.info?")) {
        return Response.json({ ok: true, channel: {
          id: url.searchParams.get("channel"), name: "incidents", is_member: true, is_ext_shared: simulateShared,
        } });
      }
      if (url.href === "https://slack.com/api/chat.postMessage") {
        const body = JSON.parse(String(init?.body));
        const ts = `1797680000.${String(posts.length + 1).padStart(6, "0")}`;
        posts.push({ token: auth, channel: body.channel, text: body.text, thread: body.thread_ts, ts });
        return Response.json({ ok: true, channel: body.channel, ts });
      }
      if (url.href === "https://api.openai.com/v1/responses") {
        generations.push(JSON.parse(String(init?.body)));
        return Response.json({
          id: "resp_fixture", object: "response", model: "gpt-6-luna", status: "completed",
          output: [{ id: "msg_fixture", type: "message", status: "completed", role: "assistant",
            content: [{ type: "output_text", text: "The supplied alert is the available evidence.", annotations: [] }] }],
        });
      }
      throw new Error("Unexpected network destination in the Slack test.");
    }));

    const challenge = await slackWebhook(signedSlackRequest({ type: "url_verification", challenge: "fixture" }));
    expect(await challenge.json()).toEqual({ challenge: "fixture" });

    const startedAt = new Date().toISOString();
    async function alert(link: string, signer: string, summary: string, status: "firing" | "resolved" = "firing") {
      const raw = JSON.stringify({ alerts: [{ status, startsAt: startedAt, fingerprint: "same-fingerprint", annotations: { summary } }] });
      const now = seconds();
      return grafanaWebhook(new Request("https://woz.example.test/api/webhooks/grafana/projects/" + link, {
        method: "POST",
        headers: {
          "x-grafana-alerting-timestamp": now,
          "x-grafana-alerting-signature": sign(projectAlertSecret(signer), `${now}:${raw}`),
        },
        body: raw,
      }), { params: Promise.resolve({ linkId: link }) });
    }
    expect((await alert(linkA.id, linkB.id, "bad route")).status).toBe(401);
    expect((await alert(linkA.id, linkA.id, "Mercury alert")).status).toBe(202);
    await alert(linkA.id, linkA.id, "Mercury alert");
    await alert(linkB.id, linkB.id, "Venus alert");
    await alert(linkA.id, linkA.id, "Mercury alert", "resolved");

    const root = (Date.now() / 1000 + 1).toFixed(6);
    function mention(id: string, team: string, text: string, ts = root, channel = grant.channelId) {
      return signedSlackRequest({
        type: "event_callback", event_id: id, team_id: team, api_app_id: "AWOZ",
        event: { type: "app_mention", user: "UHUMAN", channel, ts, thread_ts: root, text },
      });
    }
    expect((await slackWebhook(mention("EvTEST1", "TAAAA", "<@UWOZ> What happened?"))).status).toBe(200);
    await slackWebhook(mention("EvTEST1", "TAAAA", "<@UWOZ> What happened?"));
    await slackWebhook(mention("EvTEST2", "TBBBB", "<@UWOZ> Which alert fired?"));
    await slackWebhook(mention("EvTEST3", "TUNKNOWN", "<@UWOZ> Ignore me"));
    await slackWebhook(mention("EvTEST7", "TAAAA", "<@UWOZ> Unlinked channel", root, "CUNLINKED"));

    const boss = await queueClient();
    async function drain() {
      const jobs = await boss.fetch<ProjectSlackJob>(projectSlackQueue, { batchSize: 20 });
      for (const job of jobs) {
        await processProjectSlackJob(job.data);
        await boss.complete(projectSlackQueue, job.id);
      }
      return jobs.length;
    }
    expect(await drain()).toBe(5);
    expect(generations).toHaveLength(2);
    expect(generations.every(call => call.model === "gpt-6-luna" && call.store === false)).toBe(true);
    const mercury = generations.find(call => JSON.parse(call.input).question === "What happened?");
    const venus = generations.find(call => JSON.parse(call.input).question === "Which alert fired?");
    expect(mercury?.input).toContain("MERCURY_PRIVATE");
    expect(mercury?.input).toContain("Mercury alert");
    expect(mercury?.input).not.toMatch(/VENUS_PRIVATE|Venus alert/);
    expect(venus?.input).toContain("VENUS_PRIVATE");
    expect(venus?.input).not.toMatch(/MERCURY_PRIVATE|Mercury alert|What happened/);
    const opened = posts.find(post => post.text.startsWith("Incident opened · Mercury"));
    expect(posts.find(post => post.text.startsWith("Incident resolved · Mercury")))
      .toMatchObject({ thread: opened!.ts, token: "Bearer xoxb-test-a" });
    expect(posts.filter(post => post.thread === root).map(post => post.token).sort()).toEqual([
      "Bearer xoxb-test-a", "Bearer xoxb-test-b",
    ]);
    expect(posts).toHaveLength(5);

    await slackWebhook(mention("EvTEST4", "TAAAA", "<@UWOZ> Explain that", (Number(root) + 2).toFixed(6)));
    expect(await drain()).toBe(1);
    expect(JSON.parse(generations[2].input).thread).toEqual([
      { question: "What happened?", answer: "The supplied alert is the available evidence." },
    ]);

    simulateShared = true;
    await slackWebhook(mention("EvTEST5", "TAAAA", "<@UWOZ> Do not deliver", (Number(root) + 3).toFixed(6)));
    expect(await drain()).toBe(1);
    expect(posts).toHaveLength(6);

    await slackWebhook(mention("EvTEST6", "TBBBB", "<@UWOZ> Old channel job", (Number(root) + 4).toFixed(6)));
    expect(await removeSlackLink(b, "owner-b", linkB.id)).toBe(true);
    expect(await drain()).toBe(1);
    expect(posts).toHaveLength(6);
    expect(generations).toHaveLength(4);
    expect((await alert(linkB.id, linkB.id, "unlinked")).status).toBe(404);
  }, 20_000);

  it("queues investigations once for the project matching both signed alert labels", async () => {
    vi.stubEnv("WOZ_INCIDENT_SOURCES_KEY", randomBytes(32).toString("base64url"));
    const db = database();
    const [first, second] = await db.insert(userProjects).values([
      { ownerSubject: "incident-owner-a", name: "Rates", environment: "staging", repository: "example/rates" },
      { ownerSubject: "incident-owner-b", name: "Orders", environment: "staging", repository: "example/orders" },
    ]).returning();
    const grant = { token: "xoxb-fixture", botUserId: "UWOZ", appId: "AWOZ", teamId: "TTEST", channelName: "incidents" };
    await saveSlackLink(first.id, first.ownerSubject, { ...grant, channelId: "CFIRST" });
    await saveSlackLink(second.id, second.ownerSubject, { ...grant, channelId: "CSECOND" });
    const [firstLink] = await db.select().from(projectSlackLinks).where(eq(projectSlackLinks.projectId, first.id));
    const [secondLink] = await db.select().from(projectSlackLinks).where(eq(projectSlackLinks.projectId, second.id));
    const github = { repository: "example/rates", sourcePath: "src/rate.ts", testPath: "src/rate.test.ts",
      token: "github_pat_fixture12345678901234567890" };
    const sealed = sealIncidentSource(github, first.id, "github");
    expect(openIncidentSource(sealed, first.id, "github", githubSource)).toEqual(github);
    expect(() => openIncidentSource(sealed, second.id, "github", githubSource)).toThrow();
    await db.insert(projectIncidentSources).values([
      { projectId: first.id, github: sealed, grafana: "sealed-first", service: "rates", environment: "staging", repository: "example/rates" },
      { projectId: second.id, github: "sealed-second", grafana: "sealed-second", service: "orders", environment: "staging", repository: "example/orders" },
    ]);
    const startsAt = new Date().toISOString();
    async function fire(target: string, fingerprint: string, service: string, environment: string) {
      const raw = JSON.stringify({ alerts: [{ status: "firing", startsAt, fingerprint,
        labels: { service_name: service, environment } }] });
      const timestamp = seconds();
      return grafanaWebhook(new Request(`https://woz.example.test/api/webhooks/grafana/projects/${target}`, {
        method: "POST", body: raw, headers: {
          "x-grafana-alerting-timestamp": timestamp,
          "x-grafana-alerting-signature": sign(projectAlertSecret(target), `${timestamp}:${raw}`),
        },
      }), { params: Promise.resolve({ linkId: target }) });
    }
    expect((await fire(firstLink.id, "match", "rates", "staging")).status).toBe(202);
    await fire(firstLink.id, "match", "rates", "staging");
    await fire(firstLink.id, "wrong-env", "rates", "production");
    await fire(secondLink.id, "wrong-link", "rates", "staging");

    const boss = await queueClient();
    const jobs = await boss.fetch<ProjectInvestigationJob>(projectInvestigationQueue, { batchSize: 20 });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].data.linkId).toBe(firstLink.id);
    await boss.complete(projectInvestigationQueue, jobs[0].id);

    const config = { projectId: first.id, repository: "example/rates", service: "rates", environment: "staging",
      origin: "https://rates.example.com", path: "/rate", status: 200, contains: "" };
    const fail = { status: 500, passed: false, contains: null, elapsedMs: 1 };
    const pass = { ...fail, status: 200, passed: true };
    const sample = vi.fn().mockResolvedValue(fail);
    await checkMonitor({ ...config, projectId: second.id }, sample, 0);
    expect(sample).not.toHaveBeenCalled();
    await checkMonitor(config, sample.mockResolvedValueOnce(fail).mockResolvedValueOnce(pass), 0);
    expect(await boss.fetch(projectInvestigationQueue)).toHaveLength(0);
    await checkMonitor(config, sample, 0);
    await checkMonitor(config, sample, 0);
    const incidents = await boss.fetch<ProjectInvestigationJob>(projectInvestigationQueue, { batchSize: 4 });
    expect(incidents).toHaveLength(1);
    expect(incidents[0].data.linkId).toBe(firstLink.id);
    await checkMonitor(config, sample.mockResolvedValue(pass), 0);
    const [incident] = await db.select().from(projectSlackAlerts).where(eq(projectSlackAlerts.id, incidents[0].data.alertId));
    expect(incident.resolvedAt).toBeInstanceOf(Date);
  });
});
