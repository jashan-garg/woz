import { setTimeout as delay } from "node:timers/promises";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { agentAvailable } from "./agent-access.ts";
import { incidentKey } from "./alerts.ts";
import { database, queueClient } from "./db.ts";
import { apiCheckInput, apiCheckTarget, checkProjectApi } from "./project-api-check.ts";
import { recordProjectAlerts } from "./project-slack-events.ts";
import { projectIncidentSources, projectSlackAlerts, projectSlackLinks, userProjects } from "./schema.ts";

const monitor = apiCheckInput.extend({
  projectId: z.uuid(), repository: z.string().min(1), service: z.string().min(1).max(80),
  environment: z.string().min(1).max(40), origin: z.url(),
});
const queue = "project-api-monitor";

export async function checkMonitor(config: z.infer<typeof monitor>, check = checkProjectApi, retryMs = 10_000) {
  const { projectId, repository, environment, service, origin } = config;
  const db = database();
  const [link] = await db.select({ id: projectSlackLinks.id }).from(userProjects)
    .innerJoin(projectSlackLinks, eq(userProjects.id, projectSlackLinks.projectId))
    .innerJoin(projectIncidentSources, eq(userProjects.id, projectIncidentSources.projectId))
    .where(and(eq(userProjects.id, projectId), eq(userProjects.environment, environment),
      eq(userProjects.repository, repository), eq(projectIncidentSources.service, service),
      eq(projectIncidentSources.environment, environment), isNull(userProjects.archivedAt), agentAvailable()));
  if (!link) return;

  // Recover the original event identity after restarts. Only close this monitor's incident.
  const fingerprint = "api-check:" + projectId;
  const pending = await db.select({ startedAt: projectSlackAlerts.startedAt, fingerprint: projectSlackAlerts.fingerprint })
    .from(projectSlackAlerts).where(and(eq(projectSlackAlerts.linkId, link.id), isNull(projectSlackAlerts.resolvedAt)));
  const open = pending.find(a => a.fingerprint === incidentKey({ fingerprint, startsAt: a.startedAt.toISOString() }));
  const sample = async () => {
    const result = await check(origin, config).catch(() => null);
    console.log("API monitor", projectId, result?.status ?? "unreachable", result?.passed ? "pass" : "fail");
    return Boolean(result?.passed);
  };
  const startsAt = (open?.startedAt ?? new Date()).toISOString();
  const passed = await sample();
  if ((passed && !open) || (!passed && open)) return;
  if (!passed) {
    await delay(retryMs);
    if (await sample()) return;
  }
  await recordProjectAlerts(link.id, [{
    fingerprint, startsAt, status: passed ? "resolved" : "firing",
    endsAt: passed ? new Date().toISOString() : undefined,
    labels: { service_name: service, environment, alertname: `GET ${config.path.split("?")[0]} failed two checks` },
  }]);
}

export async function startMonitor() {
  if (!process.env.WOZ_API_MONITOR) return;
  const config = monitor.parse(JSON.parse(process.env.WOZ_API_MONITOR));
  apiCheckTarget(config.origin, config.path);
  const boss = await queueClient();
  await boss.createQueue(queue, { policy: "exclusive", retryLimit: 0, expireInSeconds: 50 });
  await boss.schedule(queue, "* * * * *");
  await boss.work(queue, { pollingIntervalSeconds: 1 }, async () => checkMonitor(config));
}
