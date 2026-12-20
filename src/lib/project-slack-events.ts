import { and, eq, isNull, sql } from "drizzle-orm";
import { fromDrizzle } from "pg-boss";
import { z } from "zod";
import { incidentKey } from "./alerts.ts";
import { database, projectInvestigationQueue, projectSlackQueue, queueClient } from "./db.ts";
import type { SlackMention } from "./project-slack-api.ts";
import { projectIncidentSources, projectSlackAlerts, projectSlackLinks, projectSlackMessages, userProjects } from "./schema.ts";

export type ProjectSlackJob =
  | { kind: "mention"; linkId: string; eventId: string }
  | { kind: "alert"; linkId: string; alertId: string };

export type ProjectInvestigationJob = { linkId: string; alertId: string };

export const projectAlertEnvelope = z.object({
  alerts: z.array(z.object({
    status: z.enum(["firing", "resolved"]),
    fingerprint: z.string().min(1).max(100),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }).optional(),
    labels: z.object({
      alertname: z.string().max(1000).optional(),
      service_name: z.string().max(80).optional(),
      environment: z.string().max(40).optional(),
    }).optional(),
    annotations: z.object({ summary: z.string().max(5000).optional() }).optional(),
  })).min(1).max(50),
});

export async function recordSlackMention({ api_app_id, team_id, event, event_id, is_ext_shared_channel }: SlackMention) {
  if (event.bot_id || event.subtype || is_ext_shared_channel || (event.team && event.team !== team_id)) return;

  const db = database();
  const [link] = await db.select({
    id: projectSlackLinks.id, botUserId: projectSlackLinks.botUserId, linkedAt: projectSlackLinks.linkedAt,
  }).from(projectSlackLinks)
    .innerJoin(userProjects, eq(userProjects.id, projectSlackLinks.projectId))
    .where(and(
      eq(projectSlackLinks.teamId, team_id), eq(projectSlackLinks.channelId, event.channel),
      eq(projectSlackLinks.appId, api_app_id), isNull(userProjects.archivedAt),
    ));
  if (!link || event.user === link.botUserId || Number(event.ts) * 1000 < link.linkedAt.getTime()) return;
  const address = `<@${link.botUserId}>`;
  if (!event.text.includes(address)) return;
  const prompt = event.text.replaceAll(address, "").trim().slice(0, 4000);
  if (!prompt) return;

  const boss = await queueClient();
  await db.transaction(async (tx) => {
    const [stillLinked] = await tx.select({ id: projectSlackLinks.id }).from(projectSlackLinks)
      .where(eq(projectSlackLinks.id, link.id)).for("key share");
    if (!stillLinked) return;

    const [message] = await tx.insert(projectSlackMessages).values({
      linkId: link.id, eventId: event_id, eventTs: event.ts, threadTs: event.thread_ts ?? event.ts, prompt,
    }).onConflictDoNothing().returning({ eventId: projectSlackMessages.eventId });
    if (!message) return;
    const job: ProjectSlackJob = { kind: "mention", linkId: link.id, eventId: message.eventId };
    if (!await boss.send(projectSlackQueue, job, { db: fromDrizzle(tx, sql) })) {
      throw new Error("Slack mention was not queued.");
    }
  });
}

export async function recordProjectAlerts(linkId: string, alerts: z.infer<typeof projectAlertEnvelope>["alerts"]) {
  const boss = await queueClient();
  return database().transaction(async (tx) => {
    const [link] = await tx.select({
      id: projectSlackLinks.id, sources: projectIncidentSources,
      repository: userProjects.repository, environment: userProjects.environment,
    }).from(projectSlackLinks)
      .innerJoin(userProjects, eq(userProjects.id, projectSlackLinks.projectId))
      .leftJoin(projectIncidentSources, eq(projectIncidentSources.projectId, userProjects.id))
      .where(and(eq(projectSlackLinks.id, linkId), isNull(userProjects.archivedAt)))
      .for("key share", { of: projectSlackLinks });
    if (!link) return false;

    for (const alert of alerts) {
      const fingerprint = incidentKey(alert);
      const startedAt = new Date(alert.startsAt);
      const resolvedAt = alert.status === "resolved" ? new Date(alert.endsAt ?? Date.now()) : null;
      const title = (alert.annotations?.summary?.trim() || alert.labels?.alertname?.trim() || "Grafana alert")
        .replace(/\s+/g, " ").slice(0, 300);
      const sources = link.sources;
      const sourcesRevision = alert.status === "firing" && sources?.github && sources.grafana &&
        sources.repository === link.repository && sources.environment === link.environment &&
        alert.labels?.service_name === sources.service && alert.labels?.environment === link.environment
        ? sources.revision : null;
      let [change] = await tx.insert(projectSlackAlerts).values({
        linkId, fingerprint, startedAt, resolvedAt, title, sourcesRevision,
        investigationStatus: sourcesRevision ? "queued" : null,
      })
        .onConflictDoNothing().returning({ id: projectSlackAlerts.id });
      if (!change && resolvedAt) {
        [change] = await tx.update(projectSlackAlerts).set({ resolvedAt }).where(and(
          eq(projectSlackAlerts.linkId, linkId), eq(projectSlackAlerts.fingerprint, fingerprint),
          isNull(projectSlackAlerts.resolvedAt),
        )).returning({ id: projectSlackAlerts.id });
      }
      if (change) {
        const job: ProjectSlackJob = { kind: "alert", linkId, alertId: change.id };
        if (!await boss.send(projectSlackQueue, job, { db: fromDrizzle(tx, sql) })) {
          throw new Error("Project incident alert was not queued.");
        }
        if (sourcesRevision) {
          const investigation: ProjectInvestigationJob = { linkId, alertId: change.id };
          if (!await boss.send(projectInvestigationQueue, investigation, { db: fromDrizzle(tx, sql) })) {
            throw new Error("Project investigation was not queued.");
          }
        }
      }
    }
    return true;
  });
}
