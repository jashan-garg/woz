import { z } from "zod";
import { commitSha, github } from "./github.ts";
import { type GitHubSource } from "./project-incident-sources.ts";

const deployment = z.object({ id: z.number().int().positive(), sha: commitSha, environment: z.string() });
const deploymentStatus = z.object({ state: z.string() });
const file = z.object({ type: z.literal("file"), encoding: z.literal("base64"), content: z.string().max(28_000) });

async function readFile(source: GitHubSource, path: string, ref: string) {
  const query = new URLSearchParams({ ref });
  const data = await github(`/repos/${source.repository}/contents/${path}?${query}`, source.token);
  const contents = Buffer.from(file.parse(data).content, "base64").toString("utf8");
  if (contents.length > 16_000 || contents.includes("\u0000")) throw new Error("GitHub source must be a small text file.");
  return contents;
}

export async function verifyGitHubSource(source: GitHubSource, environment: string) {
  const metadata = z.object({ full_name: z.string(), default_branch: z.string().min(1) })
    .parse(await github(`/repos/${source.repository}`, source.token));
  if (metadata.full_name.toLowerCase() !== source.repository.toLowerCase()) throw new Error("GitHub repository mismatch.");
  const query = new URLSearchParams({ environment, per_page: "1" });
  const [deployments] = await Promise.all([
    github(`/repos/${source.repository}/deployments?${query}`, source.token),
    readFile(source, source.sourcePath, metadata.default_branch),
    readFile(source, source.testPath, metadata.default_branch),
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

  const [code, test] = await Promise.all([
    readFile(source, source.sourcePath, revision), readFile(source, source.testPath, revision),
  ]);
  return {
    source: code,
    test,
    revisionUrl: `https://github.com/${source.repository}/commit/${revision}`,
    deploymentUrl: `https://github.com/${source.repository}/deployments`,
  };
}
