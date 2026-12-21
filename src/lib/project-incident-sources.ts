import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";
import { required } from "./config.ts";

const tokenKey = /^[A-Za-z0-9_-]{43}$/;

export function incidentSourcesConfigured() {
  return tokenKey.test(process.env.WOZ_INCIDENT_SOURCES_KEY ?? "");
}

const repoName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/)
  .refine((name) => !name.endsWith("/.") && !name.endsWith("/.."));
export const sandboxFile = z.string().max(180).regex(/^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_][A-Za-z0-9_.-]*\.(?:[cm]?js|[cm]?ts|json)$/);
export const incidentFile = sandboxFile.refine((path) => !path.endsWith(".json"));
const githubFields = z.object({
  repository: repoName,
  token: z.string().max(4096).regex(/^(?:github_pat_[A-Za-z0-9_]{20,235}|ghs_[A-Za-z0-9_.-]{20,})$/),
  sourcePath: incidentFile,
  testPath: incidentFile,
  additionalTestPaths: z.array(incidentFile).max(7).optional(),
  supportPaths: z.array(sandboxFile).max(16).optional(),
});
// Only the operator provisioning script may bind an installation. Browser input stays token-only.
const appFields = githubFields.omit({ token: true }).extend({ repositoryId: z.number().int().positive() });
export type GitHubSource = z.infer<typeof githubFields> | z.infer<typeof appFields>;

function uniquePaths(source: GitHubSource) {
  const { files } = projectTestPaths(source);
  return new Set(files).size === files.length;
}
export const githubSource = githubFields.refine(uniquePaths);
export const storedGitHubSource = z.union([githubSource, appFields.refine(uniquePaths)]);

export function projectTestPaths(source: Pick<GitHubSource, "sourcePath" | "testPath" | "additionalTestPaths" | "supportPaths">) {
  const tests = [source.testPath, ...(source.additionalTestPaths ?? [])];
  return { tests, files: [source.sourcePath, ...tests, ...(source.supportPaths ?? [])] };
}

export const grafanaSource = z.object({
  service: z.string().max(80).regex(/^[A-Za-z0-9_.-]+$/),
  errorField: z.string().max(64).regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
  errorMetric: z.string().max(120).regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
  token: z.string().min(20).max(650).regex(/^[!-~]+$/),
  logsUrl: grafanaUrl("logs"),
  logsUser: tenant(),
  metricsUrl: grafanaUrl("prometheus"),
  metricsUser: tenant(),
  tracesUrl: grafanaUrl("tempo"),
  tracesUser: tenant(),
});
export type GrafanaSource = z.infer<typeof grafanaSource>;

function tenant() {
  return z.string().regex(/^\d{1,20}$/);
}

function grafanaUrl(service: string) {
  const host = new RegExp(`^${service}-[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.grafana\\.net$`);
  return z.string().max(220).url().refine((value) => {
    const url = new URL(value);
    return url.protocol === "https:" && host.test(url.hostname) && !url.port &&
      !url.username && !url.password && !url.search && !url.hash &&
      /^\/(?:[A-Za-z0-9_-]+\/?)*$/.test(url.pathname);
  }).transform((value) => value.replace(/\/+$/, ""));
}

function encryptionKey() {
  const key = required("WOZ_INCIDENT_SOURCES_KEY");
  if (!tokenKey.test(key)) throw new Error("Incident source encryption is not configured.");
  return Buffer.from(key, "base64url");
}

export function sealIncidentSource(value: GitHubSource | GrafanaSource, projectId: string, kind: "github" | "grafana") {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(`woz-incident:${projectId}:${kind}`));
  return Buffer.concat([iv, cipher.update(JSON.stringify(value), "utf8"), cipher.final(), cipher.getAuthTag()])
    .toString("base64url");
}

export function openIncidentSource<T>(sealed: string, projectId: string, kind: "github" | "grafana", schema: z.ZodType<T>) {
  const data = Buffer.from(sealed, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), data.subarray(0, 12));
  decipher.setAAD(Buffer.from(`woz-incident:${projectId}:${kind}`));
  decipher.setAuthTag(data.subarray(-16));
  const json = Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString("utf8");
  return schema.parse(JSON.parse(json));
}
