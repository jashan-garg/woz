import { and, eq, isNull, or, sql } from "drizzle-orm";
import { database } from "./db.ts";
import { projectAgentPayments, userProjects } from "./schema.ts";

export function agentAvailable() {
  return or(eq(userProjects.agentBillingRequired, false), sql<boolean>`exists (
    select 1 from ${projectAgentPayments}
    where ${projectAgentPayments.projectId} = ${userProjects.id}
      and ${projectAgentPayments.paidAt} is not null
  )`);
}

export async function projectAgentEnabled(projectId: string) {
  const [project] = await database().select({ id: userProjects.id }).from(userProjects)
    .where(and(eq(userProjects.id, projectId), isNull(userProjects.archivedAt), agentAvailable()));
  return Boolean(project);
}
