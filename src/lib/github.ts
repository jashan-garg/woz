import { createSign } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { githubRepo, isLocal, project, required } from "./config.ts";
import { database } from "./db.ts";
import { deployments } from "./schema.ts";

const exec = promisify(execFile);
export const commitSha = z.string().regex(/^[a-f0-9]{40}$/);

const deployment = z.object({ id: z.number().int().positive(), sha: commitSha, environment: z.string() });
const deploymentStatus = z.object({
  state: z.string(),
  environment_url: z.string().nullable().optional(),
});

const event = z.object({
  installation: z.object({ id: z.number().int() }),
  repository: z.object({ full_name: z.string() }),
  deployment: z.object({ id: z.number().int(), sha: commitSha, environment: z.string() }),
  deployment_status: z.object({ state: z.string(), created_at: z.iso.datetime({ offset: true }) }),
});

export async function recordDeployment(payload: unknown) {
  const delivery = event.parse(payload);
  if (delivery.installation.id !== Number(required("GITHUB_INSTALLATION_ID"))
    || delivery.repository.full_name !== githubRepo()) return false;
  if (delivery.deployment.environment !== project.environment || delivery.deployment_status.state !== "success") return true;

  await database().insert(deployments).values({
    id: String(delivery.deployment.id),
    project: project.id,
    sha: delivery.deployment.sha,
    url: `https://github.com/${githubRepo()}/deployments`,
    deployedAt: new Date(delivery.deployment_status.created_at),
  }).onConflictDoNothing();
  return true;
}

export async function github(path: string, token: string, method = "GET", body?: object) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28",
      ...(body && { "content-type": "application/json" }) },
    body: body && JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
  return response.status === 204 ? null : response.json();
}

export async function withInstallationToken<T>(repo: string, run: (token: string) => Promise<T>, repositoryId?: number) {
  const privateKey = process.env.GITHUB_APP_PRIVATE_KEY?.replace(/\\n/g, "\n")
    || await readFile(required("GITHUB_APP_PRIVATE_KEY_FILE"), "utf8");
  const now = Math.floor(Date.now() / 1000);
  const encode = (data: unknown) => Buffer.from(JSON.stringify(data)).toString("base64url");
  const claims = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: now - 30, exp: now + 480, iss: required("GITHUB_APP_ID") })}`;
  const signed = `${claims}.${createSign("sha256").update(claims).sign(privateKey, "base64url")}`;
  const id = z.string().regex(/^\d+$/).parse(required("GITHUB_INSTALLATION_ID"));
  const credentials = await github(`/app/installations/${id}/access_tokens`, signed, "POST", {
    ...(repositoryId ? { repository_ids: [repositoryId] } : { repositories: [repo.split("/")[1]] }),
    permissions: { contents: "read", deployments: "read" },
  });
  const { token } = z.object({ token: z.string().min(1) }).parse(credentials);
  try {
    const access = z.object({
      repositories: z.array(z.object({ full_name: z.string(), id: z.number() })).length(1),
      permissions: z.record(z.string(), z.literal("read")),
    }).parse(credentials);
    const [allowed] = access.repositories;
    if (allowed.full_name !== repo || (repositoryId && allowed.id !== repositoryId) ||
        !access.permissions.contents || !access.permissions.deployments) throw new Error("GitHub App scope mismatch.");
    return await run(token);
  } finally {
    await github("/installation/token", token, "DELETE").catch(() => console.warn("Temporary GitHub token revocation failed"));
  }
}

export async function readRelease(sha: string) {
  const revision = commitSha.parse(sha);
  const repo = githubRepo();
  const revisionUrl = `https://github.com/${repo}/commit/${revision}`;
  if (isLocal()) {
    const result = await exec("git", ["-C", required("WOZ_DEMO_REPO"), "show", `${revision}:${project.sourceFile}`], {
      timeout: 4_000, maxBuffer: 32_000,
    });
    return { source: result.stdout, revisionUrl, deploymentUrl: null };
  }

  return withInstallationToken(repo, async (token) => {
    const [saved] = await database().select({ url: deployments.url }).from(deployments)
      .where(and(eq(deployments.project, project.id), eq(deployments.sha, revision)))
      .orderBy(desc(deployments.deployedAt)).limit(1);

    if (!saved && !await findDeployment(repo, token, project.environment, revision)) {
      throw new Error("No successful staging deployment matches the failing release.");
    }
    const deploymentUrl = saved?.url ?? `https://github.com/${repo}/deployments`;

    const file = await github(`/repos/${repo}/contents/${project.sourceFile}?ref=${revision}`, token);
    const { content } = z.object({ content: z.string().max(32_000), encoding: z.literal("base64") }).parse(file);
    return { source: Buffer.from(content, "base64").toString("utf8"), revisionUrl, deploymentUrl };
  });
}

export async function listDeployments(repo: string, token: string, environment: string, sha?: string) {
  const query = new URLSearchParams({ environment, per_page: "8" });
  if (sha !== undefined) query.set("sha", commitSha.parse(sha));
  const rows = z.array(deployment).parse(await github(`/repos/${repo}/deployments?${query}`, token));
  return rows.filter((row) => row.environment === environment && (!sha || row.sha === sha));
}

export async function findDeployment(repo: string, token: string, environment: string, sha?: string) {
  const entries = await listDeployments(repo, token, environment, sha);
  // An incident can predate a rollback. On-demand checks need the current status.
  const matches = await Promise.all(entries.map(async (entry) => {
    const path = `/repos/${repo}/deployments/${entry.id}/statuses?per_page=${sha ? 10 : 1}`;
    const history = z.array(deploymentStatus).parse(await github(path, token));
    const status = sha ? history.find((item) => item.state === "success") : history[0];
    return status?.state === "success" ? { sha: entry.sha, url: status.environment_url || null } : null;
  }));
  return matches.find(Boolean) ?? null;
}
