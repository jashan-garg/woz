import { z } from "zod";
import { isLocal, required } from "./config.ts";
import { database } from "./db.ts";
import { incidents, notifications } from "./schema.ts";

type Incident = typeof incidents.$inferSelect;

function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function report(incident: Incident) {
  const result = incident.result;
  if (!result) throw new Error("Cannot deliver an investigation without a result");
  const lines = [incident.status === "proposed" ? "*Recovery proposal ready*" : "*Investigation inconclusive*", escape(result.diagnosis)];
  if (incident.evidence) {
    const { sha, traceId, error, errorRequests, revisionUrl } = incident.evidence;
    lines.push(`Release <${revisionUrl}|${sha.slice(0, 8)}> · trace \`${traceId}\` · \`${error}\``);
    if (errorRequests !== null) lines.push(`Observed failed requests: ${errorRequests}`);
  }
  if (result.before && result.after) {
    lines.push(`Sandbox exit codes: before ${result.before.exitCode}, after ${result.after.exitCode}.`);
  }
  lines.push(`*Recovery* ${escape(result.recovery)}`);
  if (result.patch) lines.push(`\`\`\`\n${escape(result.patch.slice(0, 1800)).replaceAll("\`", "′")}\n\`\`\``);
  const dashboard = process.env.WOZ_PUBLIC_URL;
  if (dashboard) lines.push(`<${dashboard.replace(/\/$/, "")}/incidents?incident=${incident.id}|Open incident in Woz>`);
  return lines.join("\n");
}

export async function notify(incident: Incident, kind: "alert" | "report") {
  const body = kind === "alert"
    ? `*Staging quote check failed*\n${escape(incident.title)}. Woz is investigating.\nIncident \`${incident.id}\``
    : report(incident);

  if (isLocal() && !process.env.SLACK_BOT_TOKEN) {
    await database().insert(notifications).values({ incidentId: incident.id, kind, body }).onConflictDoNothing();
    return incident.thread ?? `local:${incident.id}`;
  }

  const response = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: { authorization: `Bearer ${required("SLACK_BOT_TOKEN")}`, "content-type": "application/json" },
    body: JSON.stringify({
      channel: required("SLACK_CHANNEL_ID"), text: body,
      thread_ts: kind === "report" ? incident.thread : undefined,
      unfurl_links: false, unfurl_media: false,
    }),
    signal: AbortSignal.timeout(8_000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`Slack returned HTTP ${response.status}`);
  const data = z.object({ ok: z.boolean(), ts: z.string().optional(), error: z.string().optional() }).parse(await response.json());
  if (!data.ok || !data.ts) throw new Error(`Slack message failed (${data.error ?? "missing thread"})`);
  await database().insert(notifications).values({ incidentId: incident.id, kind, body }).onConflictDoNothing();
  return data.ts;
}
