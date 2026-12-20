import { z } from "zod";
import { commitSha, github } from "./github.ts";
import { projectTestPaths, sandboxFile, type GitHubSource } from "./project-incident-sources.ts";

const deployment = z.object({ id: z.number().int().positive(), sha: commitSha, environment: z.string() });
const deploymentStatus = z.object({
  state: z.string(),
  environment_url: z.string().nullable().optional(),
});
const file = z.object({ type: z.literal("file"), encoding: z.literal("base64"), content: z.string().max(28_000) });

export async function readProjectFile(source: GitHubSource, path: string, ref: string) {
  sandboxFile.parse(path);
  const query = new URLSearchParams({ ref });
  const data = await github(`/repos/${source.repository}/contents/${path}?${query}`, source.token);
  const bytes = Buffer.from(file.parse(data).content, "base64");
  const contents = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (bytes.length > 16_000 || contents.includes("\u0000")) throw new Error("GitHub source must be a small text file.");
  return contents;
}

async function readTestBundle(source: GitHubSource, ref: string) {
  const { tests, files } = projectTestPaths(source);
  const entries = await Promise.all(files.map(async (path) => [path, await readProjectFile(source, path, ref)] as const));
  const bytes = entries.reduce((total, [, contents]) => total + Buffer.byteLength(contents), 0);
  if (bytes > 96_000) throw new Error("The project test bundle exceeds 96 KB.");
  return { files: Object.fromEntries(entries), testPaths: tests };
}

export async function verifyGitHubSource(source: GitHubSource, environment: string) {
  const metadata = z.object({ full_name: z.string(), default_branch: z.string().min(1) })
    .parse(await github(`/repos/${source.repository}`, source.token));
  if (metadata.full_name.toLowerCase() !== source.repository.toLowerCase()) throw new Error("GitHub repository mismatch.");
  const query = new URLSearchParams({ environment, per_page: "1" });
  const [deployments] = await Promise.all([
    github(`/repos/${source.repository}/deployments?${query}`, source.token),
    readTestBundle(source, metadata.default_branch),
  ]);
  z.array(deployment).parse(deployments);
}

export async function readProjectRelease(source: GitHubSource, sha: string, environment: string) {
  const revision = commitSha.parse(sha);
  const query = new URLSearchParams({ sha: revision, environment, per_page: "8" });
  const matches = z.array(deployment).parse(await github(`/repos/${source.repository}/deployments?${query}`, source.token));
  const statuses = await Promise.all(matches
    .filter((entry) => entry.sha === revision && entry.environment === environment)
    .map(async (entry) => {
      const history = z.array(deploymentStatus).parse(await github(
        `/repos/${source.repository}/deployments/${entry.id}/statuses?per_page=10`, source.token,
      ));
      return history.some(({ state }) => state === "success");
    }));
  if (!statuses.some(Boolean)) return null;

  return {
    ...await readTestBundle(source, revision),
    revisionUrl: `https://github.com/${source.repository}/commit/${revision}`,
    deploymentUrl: `https://github.com/${source.repository}/deployments`,
  };
}

export async function readCurrentProjectDeployment(source: GitHubSource, environment: string) {
  const query = new URLSearchParams({ environment, per_page: "8" });
  const deployments = z.array(deployment).parse(await github(
    `/repos/${source.repository}/deployments?${query}`, source.token,
  ));
  const matches = await Promise.all(deployments.filter((entry) => entry.environment === environment).map(async (entry) => {
    const [status] = z.array(deploymentStatus).parse(await github(
      `/repos/${source.repository}/deployments/${entry.id}/statuses?per_page=1`, source.token,
    ));
    return status?.state === "success"
      ? { sha: entry.sha, url: status.environment_url || null }
      : null;
  }));
  return matches.find((entry) => entry !== null) ?? null;
}
