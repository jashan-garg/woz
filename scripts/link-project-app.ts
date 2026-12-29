// Operator-only. Never accept repository IDs from a dashboard request.
import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { agentAvailable } from "../src/lib/agent-access.ts";
import { closeDatabase, database } from "../src/lib/db.ts";
import { verifyGitHubSource } from "../src/lib/project-github.ts";
import { sealIncidentSource, storedGitHubSource } from "../src/lib/project-incident-sources.ts";
import { projectIncidentSources, userProjects } from "../src/lib/schema.ts";

const [id, repository, repositoryId, environment, sourcePath, testPath, ...supportPaths] = process.argv.slice(2);
const projectId = z.uuid().parse(id);
const source = storedGitHubSource.parse({ repository, repositoryId: Number(repositoryId), sourcePath, testPath, supportPaths });
try {
  await verifyGitHubSource(source, environment);
  await database().transaction(async (tx) => {
    const [project] = await tx.select({ id: userProjects.id }).from(userProjects).where(and(
      eq(userProjects.id, projectId), eq(userProjects.environment, environment), eq(userProjects.repository, repository),
      isNull(userProjects.archivedAt), agentAvailable(),
    )).for("update");
    if (!project) throw Error("No matching active project.");
    const [saved] = await tx.update(projectIncidentSources).set({
      repository, revision: randomUUID(), github: sealIncidentSource(source, projectId, "github"),
    }).where(and(eq(projectIncidentSources.projectId, projectId), eq(projectIncidentSources.environment, environment),
      isNull(projectIncidentSources.github))).returning({ projectId: projectIncidentSources.projectId });
    if (!saved) throw Error("Check the Grafana environment and disconnect any existing GitHub source first.");
  });
  console.log("Verified and linked read-only repository", repository, "to", projectId);
} finally {
  await closeDatabase();
}
