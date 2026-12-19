import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNotNull, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { database } from "./db.ts";
import { userProjects, vscodeConnections } from "./schema.ts";

export const pairingCode = z.string().regex(/^woz_link_[A-Za-z0-9_-]{43}$/);
export const connectionToken = z.string().regex(/^woz_vsc_[A-Za-z0-9_-]{43}$/);
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export function vscodeToken(request: Request) {
  const bearer = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  return connectionToken.safeParse(bearer).data;
}

export async function issueVscodeCode(projectId: string, ownerSubject: string) {
  const code = "woz_link_" + randomBytes(32).toString("base64url");
  const now = new Date();
  const expires = new Date(now.getTime() + 5 * 60_000);
  return database().transaction(async (tx) => {
    const [project] = await tx.select({ id: userProjects.id }).from(userProjects).where(and(
      eq(userProjects.id, projectId), eq(userProjects.ownerSubject, ownerSubject), isNull(userProjects.archivedAt),
    )).for("update");
    if (!project) return null;

    await tx.delete(vscodeConnections).where(and(
      eq(vscodeConnections.projectId, projectId), isNull(vscodeConnections.tokenHash), lte(vscodeConnections.codeExpiresAt, now),
    ));
    await tx.insert(vscodeConnections).values({ projectId, codeHash: sha256(code), codeExpiresAt: expires });
    return code;
  });
}

const projectDetails = {
  id: userProjects.id, name: userProjects.name, environment: userProjects.environment,
};

export async function claimVscodeCode(code: string, token: string, workspaceName: string) {
  const digest = sha256(token);
  return database().transaction(async (tx) => {
    const [match] = await tx.select({
      connectionId: vscodeConnections.id, tokenHash: vscodeConnections.tokenHash, project: projectDetails,
    }).from(vscodeConnections).innerJoin(userProjects, eq(userProjects.id, vscodeConnections.projectId)).where(and(
      eq(vscodeConnections.codeHash, sha256(code)), gt(vscodeConnections.codeExpiresAt, new Date()),
      isNull(vscodeConnections.revokedAt), isNull(userProjects.archivedAt),
    )).for("update", { of: [vscodeConnections, userProjects] });

    if (!match || (match.tokenHash && match.tokenHash !== digest)) return null;
    // The same client can retry an exchange whose response was lost.
    if (!match.tokenHash) {
      await tx.update(vscodeConnections).set({ tokenHash: digest, workspaceName, connectedAt: new Date() })
        .where(eq(vscodeConnections.id, match.connectionId));
    }
    return match.project;
  });
}

type VscodeQuery = Pick<ReturnType<typeof database>, "select">;

export async function vscodeAccess(token: string, db: VscodeQuery = database(), lock = false) {
  const query = db.select({
    connectionId: vscodeConnections.id,
    project: { ...projectDetails, repository: userProjects.repository, description: userProjects.description },
  }).from(vscodeConnections).innerJoin(userProjects, eq(userProjects.id, vscodeConnections.projectId)).where(and(
    eq(vscodeConnections.tokenHash, sha256(token)), isNull(vscodeConnections.revokedAt), isNull(userProjects.archivedAt),
  ));
  const [access] = await (lock ? query.for("share", { of: [vscodeConnections, userProjects] }) : query);
  return access ?? null;
}

export function vscodeConnectionsForProject(projectId: string, ownerSubject: string) {
  return database().select({
    id: vscodeConnections.id, workspaceName: vscodeConnections.workspaceName, connectedAt: vscodeConnections.connectedAt,
  }).from(vscodeConnections).innerJoin(userProjects, eq(userProjects.id, vscodeConnections.projectId)).where(and(
    eq(vscodeConnections.projectId, projectId), eq(userProjects.ownerSubject, ownerSubject),
    isNotNull(vscodeConnections.connectedAt), isNull(vscodeConnections.revokedAt),
  )).orderBy(desc(vscodeConnections.connectedAt));
}

export async function revokeVscodeConnection(projectId: string, ownerSubject: string, connectionId: string) {
  const db = database();
  const [connection] = await db.update(vscodeConnections).set({ revokedAt: new Date() }).where(and(
    eq(vscodeConnections.id, connectionId), eq(vscodeConnections.projectId, projectId), isNull(vscodeConnections.revokedAt),
    eq(vscodeConnections.projectId, db.select({ id: userProjects.id }).from(userProjects)
      .where(and(eq(userProjects.id, projectId), eq(userProjects.ownerSubject, ownerSubject)))),
  )).returning({ id: vscodeConnections.id });
  return Boolean(connection);
}

export async function disconnectVscodeToken(token: string) {
  await database().update(vscodeConnections).set({ revokedAt: new Date() })
    .where(and(eq(vscodeConnections.tokenHash, sha256(token)), isNull(vscodeConnections.revokedAt)));
}

export function vscodeJson(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
