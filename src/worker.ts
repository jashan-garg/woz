import { and, eq } from "drizzle-orm";
import { project } from "./lib/config.ts";
import { closeDatabase, database, projectInvestigationQueue, projectSlackQueue, queue, queueClient } from "./lib/db.ts";
import { investigate } from "./lib/investigation.ts";
import type { ProjectInvestigationJob, ProjectSlackJob } from "./lib/project-slack-events.ts";
import { startMonitor } from "./lib/project-monitor.ts";
import { processProjectInvestigation } from "./lib/project-investigation-worker.ts";
import { processProjectSlackJob } from "./lib/project-slack-worker.ts";
import { incidents } from "./lib/schema.ts";
import { notify } from "./lib/slack.ts";

const boss = await queueClient();
const db = database();

await boss.work<{ incidentId: string }>(queue, { pollingIntervalSeconds: 1 }, async ([job]) => {
  const scope = and(eq(incidents.project, project.id), eq(incidents.id, job.data.incidentId));
  const [incident] = await db.select().from(incidents).where(scope).limit(1);
  if (!incident || incident.reportDeliveredAt) return;

  if (!incident.thread) {
    incident.thread = await notify(incident, "alert");
    await db.update(incidents).set({ thread: incident.thread }).where(scope);
  }

  if (!incident.result) {
    await db.update(incidents).set({ status: "investigating" }).where(scope);
    const finding = await investigate(incident.startedAt);
    await db.update(incidents).set(finding).where(scope);
    Object.assign(incident, finding);
  }

  await notify(incident, "report");
  await db.update(incidents).set({ reportDeliveredAt: new Date() }).where(scope);
  console.log(`Incident ${incident.id} finished with status ${incident.status}`);
});

await boss.work<ProjectSlackJob>(projectSlackQueue, { pollingIntervalSeconds: 1 }, async ([job]) => {
  await processProjectSlackJob(job.data);
});

await boss.work<ProjectInvestigationJob>(projectInvestigationQueue, { pollingIntervalSeconds: 1 }, async ([job]) => {
  await processProjectInvestigation(job.data);
});

await startMonitor();
console.log("Woz incident worker is listening.");
process.once("SIGINT", closeDatabase);
process.once("SIGTERM", closeDatabase);
