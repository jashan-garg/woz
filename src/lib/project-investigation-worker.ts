import { and, eq, isNull } from "drizzle-orm";
import { agentAvailable } from "./agent-access.ts";
import { database } from "./db.ts";
import { investigateProject } from "./project-investigation.ts";
import type { ProjectInvestigationJob } from "./project-slack-events.ts";
import { deliverToProjectSlack } from "./project-slack-worker.ts";
import { projectIncidentSources, projectSlackAlerts, projectSlackLinks, userProjects } from "./schema.ts";

export async function processProjectInvestigation({ linkId, alertId }: ProjectInvestigationJob) {
  const scope = and(eq(projectSlackAlerts.id, alertId), eq(projectSlackAlerts.linkId, linkId));
  const db = database();
  const [target] = await db.select({
    alert: projectSlackAlerts, project: userProjects, sources: projectIncidentSources,
  }).from(projectSlackAlerts)
    .innerJoin(projectSlackLinks, eq(projectSlackLinks.id, projectSlackAlerts.linkId))
    .innerJoin(userProjects, eq(userProjects.id, projectSlackLinks.projectId))
    .innerJoin(projectIncidentSources, and(
      eq(projectIncidentSources.projectId, userProjects.id),
      eq(projectIncidentSources.revision, projectSlackAlerts.sourcesRevision),
      eq(projectIncidentSources.environment, userProjects.environment),
      eq(projectIncidentSources.repository, userProjects.repository),
    ))
    .where(and(scope, isNull(projectSlackAlerts.reportDeliveredAt), isNull(userProjects.archivedAt), agentAvailable()));
  if (!target?.sources.github || !target.sources.grafana || !target.sources.repository) return;

  if (!target.alert.result) {
    const finding = await investigateProject({
      projectId: target.project.id, name: target.project.name, environment: target.project.environment,
      repository: target.sources.repository, title: target.alert.title, startedAt: target.alert.startedAt,
      github: target.sources.github, grafana: target.sources.grafana,
    });
    await db.update(projectSlackAlerts).set({
      investigationStatus: finding.status, evidence: finding.evidence, result: finding.result,
    }).where(and(scope, isNull(projectSlackAlerts.result)));
  }

  await deliverToProjectSlack(linkId, async (tx, project, post) => {
    const [current] = await tx.select({ revision: projectIncidentSources.revision }).from(projectIncidentSources)
      .where(and(eq(projectIncidentSources.projectId, project.id),
        eq(projectIncidentSources.revision, target.sources.revision),
        eq(projectIncidentSources.repository, target.sources.repository!),
        eq(projectIncidentSources.environment, project.environment)));
    if (!current || project.repository !== target.sources.repository) return;
    const [alert] = await tx.select().from(projectSlackAlerts).where(scope);
    if (!alert?.result || alert.reportDeliveredAt) return;
    if (!alert.slackTs) throw new Error("Waiting for the project Slack incident thread.");

    const lines = [
      alert.investigationStatus === "proposed" ? "Recovery proposal ready" : "Investigation inconclusive",
      alert.result.diagnosis,
    ];
    if (alert.evidence) {
      lines.push(
        `Release ${alert.evidence.sha.slice(0, 12)} · trace ${alert.evidence.traceId} · ${alert.evidence.error}`,
        alert.evidence.revisionUrl,
      );
      if (alert.evidence.deploymentUrl) lines.push(alert.evidence.deploymentUrl);
      if (alert.evidence.errorRequests !== null) lines.push(`Observed failed requests: ${alert.evidence.errorRequests}`);
    }
    if (alert.result.before && alert.result.after) {
      lines.push(`Sandbox exit codes: before ${alert.result.before.exitCode}, after ${alert.result.after.exitCode}.`);
    }
    lines.push(alert.result.recovery);
    const origin = process.env.AUTH_URL;
    if (origin) lines.push(new URL(`/projects/${project.id}/incidents#${alert.id}`, origin).href);
    await post(lines.join("\n"), alert.slackTs);
    await tx.update(projectSlackAlerts).set({ reportDeliveredAt: new Date() }).where(scope);
    console.log("Project incident report delivered", { projectId: project.id, alertId, status: alert.investigationStatus });
  });
}
