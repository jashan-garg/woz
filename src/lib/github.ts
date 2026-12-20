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

export async function github(path: string, token: string, method = "GET") {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
  return response.status === 204 ? null : response.json();
}

async function installationToken() {
  const privateKey = process.env.GITHUB_APP_PRIVATE_KEY?.replace(/\\n/g, "\n")
    || await readFile(required("GITHUB_APP_PRIVATE_KEY_FILE"), "utf8");
  const now = Math.floor(Date.now() / 1000);
  const encode = (data: unknown) => Buffer.from(JSON.stringify(data)).toString("base64url");
  const claims = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: now - 30, exp: now + 480, iss: required("GITHUB_APP_ID") })}`;
  const signed = `${claims}.${createSign("sha256").update(claims).sign(privateKey, "base64url")}`;
  const id = z.string().regex(/^\d+$/).parse(required("GITHUB_INSTALLATION_ID"));
  const credentials = await github(`/app/installations/${id}/access_tokens`, signed, "POST");
  return z.object({ token: z.string() }).parse(credentials).token;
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

  const token = await installationToken();
  try {
    const [saved] = await database().select({ url: deployments.url }).from(deployments)
      .where(and(eq(deployments.project, project.id), eq(deployments.sha, revision)))
      .orderBy(desc(deployments.deployedAt)).limit(1);

    const deploymentUrl = saved?.url ?? await findDeployment(repo, revision, token);
    if (!deploymentUrl) throw new Error("No successful staging deployment matches the failing release.");

    const file = await github(`/repos/${repo}/contents/${project.sourceFile}?ref=${revision}`, token);
    const { content } = z.object({ content: z.string().max(32_000), encoding: z.literal("base64") }).parse(file);
    return { source: Buffer.from(content, "base64").toString("utf8"), revisionUrl, deploymentUrl };
  } finally {
    await github("/installation/token", token, "DELETE").catch(() => console.warn("Temporary GitHub token revocation failed"));
  }
}

async function findDeployment(repo: string, sha: string, token: string) {
  const query = new URLSearchParams({ sha, environment: project.environment, per_page: "5" });
  const matches = z.array(z.object({ id: z.number().int() })).parse(await github(`/repos/${repo}/deployments?${query}`, token));
  for (const deployment of matches) {
    const history = z.array(z.object({ state: z.string() })).parse(
      await github(`/repos/${repo}/deployments/${deployment.id}/statuses?per_page=10`, token),
    );
    if (history.some(({ state }) => state === "success")) return `https://github.com/${repo}/deployments`;
  }
  return null;
}
