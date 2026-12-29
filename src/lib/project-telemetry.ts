import { logResults, metricCount, readGrafana, traceId, waitForTelemetry } from "./telemetry.ts";
import { z } from "zod";
import { commitSha } from "./github.ts";
import type { GrafanaSource } from "./project-incident-sources.ts";

type Signal = "logs" | "metrics" | "traces";

async function query(source: GrafanaSource, signal: Signal, path: string, params: Record<string, string>) {
  const url = new URL(source[`${signal}Url`] + path);
  url.search = new URLSearchParams(params).toString();
  return readGrafana(url, source[`${signal}User`], source.token, signal, 1_000_000);
}

function labels(source: GrafanaSource, environment: string, environmentLabel: string) {
  return `service_name=${JSON.stringify(source.service)},${environmentLabel}=${JSON.stringify(environment)}`;
}

const logLine = z.tuple([traceId, commitSha, z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{2,79}$/)]);
const traceBody = z.object({
  batches: z.array(z.unknown()).optional(),
  resourceSpans: z.array(z.unknown()).optional(),
});
const trace = traceBody.extend({ trace: traceBody.optional() });
const batch = z.object({
  resource: z.object({ attributes: z.array(z.object({
    key: z.string(), value: z.object({ stringValue: z.string().optional() }),
  })) }),
  scopeSpans: z.array(z.object({ spans: z.array(z.object({
    name: z.string().max(160), status: z.object({ code: z.union([z.number(), z.string()]).optional() }).optional(),
  })) })),
});

export async function verifyGrafanaSource(source: GrafanaSource, environment: string) {
  const checks = await Promise.allSettled([
    query(source, "logs", "/loki/api/v1/query_range", {
      query: `{${labels(source, environment, "deployment_environment_name")}}`,
      start: new Date(Date.now() - 60_000).toISOString(), end: new Date().toISOString(), limit: "1",
    }).then((data) => logResults.parse(data)),
    metricValue(source, environment),
    query(source, "traces", "/api/search", {
      q: `{ resource.service.name = ${JSON.stringify(source.service)} }`, limit: "1",
      start: String(Math.floor(Date.now() / 1000) - 120), end: String(Math.floor(Date.now() / 1000)),
    }).then((data) => z.object({ traces: z.array(z.unknown()).nullable().optional() }).parse(data)),
  ]);
  return (["logs", "metrics", "traces"] as const).filter((_, i) => checks[i].status === "rejected");
}

async function metricValue(source: GrafanaSource, environment: string) {
  const queryText = `sum(${source.errorMetric}{${labels(source, environment, "environment")},outcome="error"})`;
  return metricCount(await query(source, "metrics", "/api/v1/query", { query: queryText }));
}

// Logs and traces can arrive before the next metric export.
export function retryProjectErrorMetric(source: GrafanaSource, environment: string) {
  return waitForTelemetry(() => metricValue(source, environment), 3, 1000);
}

export async function collectProjectTelemetry(source: GrafanaSource, environment: string, startedAt: Date) {
  const selector = labels(source, environment, "deployment_environment_name");
  const data = logResults.parse(await query(source, "logs", "/loki/api/v1/query_range", {
    query: `{${selector}} | ${source.errorField} != "" | line_format "{{.trace_id}}|{{.release_sha}}|{{.${source.errorField}}}"`,
    start: new Date(startedAt.getTime() - 180_000).toISOString(),
    end: new Date(Math.min(Date.now(), startedAt.getTime() + 120_000)).toISOString(),
    direction: "backward", limit: "25",
  }));
  const values = data.data.result.flatMap((stream) => stream.values)
    .sort((left, right) => right[0].localeCompare(left[0]));
  // Logs can arrive before their spans. Try up to three recent traces from the same failure.
  const candidates = new Set<string>();
  let latest: { sha: string; error: string } | undefined;
  for (const [, line] of values) {
    const candidate = logLine.safeParse(line.split("|"));
    if (!candidate.success) continue;
    const [traceId, sha, error] = candidate.data;
    latest ??= { sha, error };
    if (sha !== latest.sha || error !== latest.error) break;
    candidates.add(traceId);
    if (candidates.size === 3) break;
  }
  if (!latest) return null;
  const { sha, error } = latest;
  const [traces, errorRequests] = await Promise.all([
    Promise.all(Array.from(candidates, async traceId => ({
      traceId, data: await query(source, "traces", `/api/v2/traces/${traceId}`, {}).catch(() => null),
    }))),
    metricValue(source, environment).catch(() => null),
  ]);
  for (const { traceId, data } of traces) {
    const decoded = trace.safeParse(data);
    if (!decoded.success) continue;
    const batches = decoded.data.trace ?? decoded.data;
    for (const raw of batches.batches ?? batches.resourceSpans ?? []) {
      const parsed = batch.safeParse(raw);
      if (!parsed.success) continue;
      const attributes = new Map(parsed.data.resource.attributes.map(({ key, value }) => [key, value.stringValue]));
      if (attributes.get("service.name") !== source.service ||
          attributes.get("deployment.environment.name") !== environment ||
          (attributes.has("service.version") && attributes.get("service.version") !== sha)) continue;
      const span = parsed.data.scopeSpans.flatMap((scope) => scope.spans)
        .find((span) => [2, "2", "STATUS_CODE_ERROR"].includes(span.status?.code ?? ""));
      if (span) return { traceId, sha, error, span: span.name, errorRequests };
    }
  }
  return null;
}
