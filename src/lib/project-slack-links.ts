import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { database } from "./db.ts";
import { sealSlackToken, type exchangeSlackCode } from "./project-slack-api.ts";
import { projectSlackLinks, userProjects } from "./schema.ts";

export class SlackChannelConflict extends Error {}
export class SlackProjectUnavailable extends Error {}

export async function saveSlackLink(
  projectId: string,
  ownerSubject: string,
  grant: Awaited<ReturnType<typeof exchangeSlackCode>>,
) {
  await database().transaction(async (tx) => {
    const [project] = await tx.select({ id: userProjects.id }).from(userProjects).where(and(
      eq(userProjects.id, projectId), eq(userProjects.ownerSubject, ownerSubject), isNull(userProjects.archivedAt),
    )).for("update");
    if (!project) throw new SlackProjectUnavailable();

    const [existing] = await tx.select().from(projectSlackLinks).where(eq(projectSlackLinks.projectId, projectId));
    const { token, ...channel } = grant;
    if (existing && existing.teamId === channel.teamId && existing.channelId === channel.channelId && existing.appId === channel.appId) {
      await tx.update(projectSlackLinks)
        .set({ ...channel, sealedToken: sealSlackToken(token, existing.id) })
        .where(eq(projectSlackLinks.id, existing.id));
      return;
    }

    const id = randomUUID();
    if (existing) await tx.delete(projectSlackLinks).where(eq(projectSlackLinks.id, existing.id));
    const [created] = await tx.insert(projectSlackLinks)
      .values({ ...channel, id, projectId, sealedToken: sealSlackToken(token, id) })
      .onConflictDoNothing()
      .returning({ id: projectSlackLinks.id });
    if (!created) throw new SlackChannelConflict();
  });
}

export async function removeSlackLink(projectId: string, ownerSubject: string, linkId: string) {
  return database().transaction(async (tx) => {
    const [project] = await tx.select({ id: userProjects.id }).from(userProjects)
      .where(and(eq(userProjects.id, projectId), eq(userProjects.ownerSubject, ownerSubject))).for("update");
    if (!project) return false;
    await tx.delete(projectSlackLinks)
      .where(and(eq(projectSlackLinks.id, linkId), eq(projectSlackLinks.projectId, projectId)));
    return true;
  });
}
