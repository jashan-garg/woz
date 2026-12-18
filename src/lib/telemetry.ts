import { z } from "zod";
import { project, required } from "./config.ts";
import { commitSha } from "./github.ts";

type Signal = "METRICS" | "LOGS" | "TRACES";

async function query(signal: Signal, path: string, params?: Record<string, string>) {
  const base = required(`GRAFANA_${signal}_URL`).replace(/\/$/, "");
  const url = new URL(`${base}${path}`);
  for (const [name, value] of Object.entries(params ?? {})) url.searchParams.set(name, value);
  const user = required(`GRAFANA_${signal}_USER`);
  const password = required("GRAFANA_READ_TOKEN");
  const headers = { authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`, accept: "application/json" };
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(7_000), redirect: "error" });
  if (!response.ok) throw new Error(`Grafana ${signal.toLowerCase()} returned HTTP ${response.status}`);
  return response.json();
}

const logResults = z.object({ data: z.object({ result: z.array(z.object({
  values: z.array(z.tuple([z.string(), z.string()]).rest(z.unknown())),
})) }) });
const logLine = z.tuple([z.string().regex(/^[a-f0-9]{32}$/).refine((id) => id !== "0".repeat(32)), commitSha, z.string().regex(/^[A-Z_]{3,64}$/)]);

async function failingRequest(startedAt: Date) {
  const now = Date.now();
  const start = new Date(startedAt.getTime() - 180_000).toISOString();
  const end = new Date(Math.min(now, startedAt.getTime() + 120_000)).toISOString();
  const filter = `{service_name="${project.service}", deployment_environment_name="${project.environment}"}`;
  const payload = await query("LOGS", "/loki/api/v1/query_range", {
    query: `${filter} |= "Quote calculation failed" | line_format "{{.trace_id}}|{{.release_sha}}|{{.quote_error}}"`,
    start, end, limit: "10", direction: "backward",
  });
  const rows = logResults.parse(payload).data.result.flatMap(({ values }) => values);
  rows.sort((left, right) => right[0].localeCompare(left[0]));
  for (const [, line] of rows) {
    const entry = logLine.safeParse(line.split("|"));
    if (entry.success) return entry.data;
  }
  return null;
}

async function errorCount(startedAt: Date) {
  const metric = `sum(woz_demo_quote_requests_total{service_name="${project.service}",environment="${project.environment}",outcome="error"})`;
  const response = await query("METRICS", "/api/v1/query", { query: metric, time: String((startedAt.getTime() + 5000) / 1000) });
  const data = z.object({ data: z.object({ result: z.array(z.object({ value: z.tuple([z.number(), z.string()]) })) }) }).parse(response);
  const value = Number(data.data.result[0]?.value[1]);
  return Number.isFinite(value) ? value : null;
}

const traceSpan = z.object({ name: z.string(), status: z.object({ code: z.union([z.string(), z.number()]).optional() }).optional() });
const batch = z.object({ scopeSpans: z.array(z.object({ spans: z.array(traceSpan) })) });

export async function collectTelemetry(startedAt: Date) {
  const log = await failingRequest(startedAt);
  if (!log) return null;
  const [traceId, sha, error] = log;
  const [trace, errorRequests] = await Promise.all([
    query("TRACES", `/api/traces/${traceId}`),
    errorCount(startedAt).catch(() => null),
  ]);
  const data = z.object({ batches: z.array(batch).optional(), resourceSpans: z.array(batch).optional() }).parse(trace);
  const spans = (data.batches ?? data.resourceSpans ?? []).flatMap(({ scopeSpans }) => scopeSpans.flatMap(({ spans }) => spans));
  const span = spans.find(({ name, status }) => name === "quote.calculate" && [2, "STATUS_CODE_ERROR"].includes(status?.code ?? ""));
  return span ? { traceId, sha, error, span: span.name, errorRequests } : null;
}
