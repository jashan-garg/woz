import { z } from "zod";
import { commitSha, findDeployment, github, listDeployments } from "./github.ts";
import { projectTestPaths, sandboxFile, type GitHubSource } from "./project-incident-sources.ts";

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
  await Promise.all([
    listDeployments(source.repository, source.token, environment),
    readTestBundle(source, metadata.default_branch),
  ]);
}

export async function readProjectRelease(source: GitHubSource, sha: string, environment: string) {
  const revision = commitSha.parse(sha);
  if (!await findDeployment(source.repository, source.token, environment, revision)) return null;

  return {
    ...await readTestBundle(source, revision),
    revisionUrl: `https://github.com/${source.repository}/commit/${revision}`,
    deploymentUrl: `https://github.com/${source.repository}/deployments`,
  };
}

export function readCurrentProjectDeployment(source: GitHubSource, environment: string) {
  return findDeployment(source.repository, source.token, environment);
}
