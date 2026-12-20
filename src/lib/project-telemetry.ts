import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { commitSha } from "./github.ts";
import type { GrafanaSource } from "./project-incident-sources.ts";

type Signal = "logs" | "metrics" | "traces";

async function query(source: GrafanaSource, signal: Signal, path: string, params: Record<string, string>) {
  const url = new URL(source[`${signal}Url`] + path);
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, {
    headers: {
      authorization: "Basic " + Buffer.from(source[`${signal}User`] + ":" + source.token).toString("base64"),
      accept: "application/json",
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(7000),
  });
  if (!response.ok) throw new Error(`Grafana ${signal} returned HTTP ${response.status}.`);

  // Bound decompressed telemetry responses before parsing.
  if (!response.body) throw new Error(`Grafana ${signal} returned no data.`);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1_000_000) throw new Error(`Grafana ${signal} result exceeded the incident size limit.`);
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

function labels(source: GrafanaSource, environment: string, environmentLabel: string) {
  return `service_name=${JSON.stringify(source.service)},${environmentLabel}=${JSON.stringify(environment)}`;
}

const logResults = z.object({ data: z.object({ result: z.array(z.object({
  values: z.array(z.tuple([z.string(), z.string()]).rest(z.unknown())),
})) }) });
const metricResults = z.object({ data: z.object({ result: z.array(z.object({
  value: z.tuple([z.number(), z.string()]),
})) }) });
const logLine = z.tuple([
  z.string().regex(/^[a-f0-9]{32}$/).refine((id) => id !== "0".repeat(32)),
  commitSha,
  z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{2,79}$/),
]);
const traceBody = z.object({
  batches: z.array(z.unknown()).optional(),
  resourceSpans: z.array(z.unknown()).optional(),
});
const trace = z.object({
  batches: z.array(z.unknown()).optional(),
  resourceSpans: z.array(z.unknown()).optional(),
  trace: traceBody.optional(),
});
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
  const data = metricResults.parse(await query(source, "metrics", "/api/v1/query", { query: queryText }));
  const value = Number(data.data.result[0]?.value[1]);
  return Number.isFinite(value) ? value : null;
}

export async function retryProjectErrorMetric(source: GrafanaSource, environment: string) {
  // A log and trace can arrive before the next metric export. Recheck before posting the report.
  for (let attempt = 0; attempt < 3; attempt++) {
    const count = await metricValue(source, environment).catch(() => null);
    if (count !== null) return count;
    if (attempt < 2) await delay(1000);
  }
  return null;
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
  for (const [, line] of values) {
    const candidate = logLine.safeParse(line.split("|"));
    if (!candidate.success) continue;
    const [traceId, sha, error] = candidate.data;
    const [data, errorRequests] = await Promise.all([
      query(source, "traces", `/api/v2/traces/${traceId}`, {}).catch(() => null),
      metricValue(source, environment).catch(() => null),
    ]);
    const decoded = trace.safeParse(data);
    if (!decoded.success) continue;
    const batches = decoded.data.trace ?? decoded.data;
    for (const raw of batches.batches ?? batches.resourceSpans ?? []) {
      const parsed = batch.safeParse(raw);
      if (!parsed.success) continue;
      const attributes = new Map(parsed.data.resource.attributes.map(({ key, value }) => [key, value.stringValue]));
      if (attributes.get("service.name") !== source.service ||
          attributes.get("deployment.environment.name") !== environment) continue;
      const span = parsed.data.scopeSpans.flatMap((scope) => scope.spans)
        .find((span) => [2, "2", "STATUS_CODE_ERROR"].includes(span.status?.code ?? ""));
      if (span) return { traceId, sha, error, span: span.name, errorRequests };
    }
    // Failed requests can repeat rapidly. Retry the newest correlated trace on the next attempt.
    return null;
  }
  return null;
}
