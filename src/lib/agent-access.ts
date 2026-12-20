import { and, eq, isNull, or, sql } from "drizzle-orm";
import { database } from "./db.ts";
import { projectAgentSubscriptions, userProjects } from "./schema.ts";

export function agentAvailable() {
  return or(eq(userProjects.agentBillingRequired, false), sql<boolean>`exists (
    select 1 from ${projectAgentSubscriptions}
    where ${projectAgentSubscriptions.projectId} = ${userProjects.id}
      and ${projectAgentSubscriptions.paidUntil} > now()
  )`);
}

export async function projectAgentEnabled(projectId: string) {
  const [project] = await database().select({ id: userProjects.id }).from(userProjects)
    .where(and(eq(userProjects.id, projectId), isNull(userProjects.archivedAt), agentAvailable()));
  return Boolean(project);
}
