import { afterEach, expect, it, vi } from "vitest";
import { collectProjectTelemetry } from "./project-telemetry.ts";
import { type GrafanaSource } from "./project-incident-sources.ts";
import { withInstallationToken } from "./github.ts";
import { generateKeyPairSync } from "node:crypto";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("scopes temporary read access to a numeric repository and revokes it on failure", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  vi.stubEnv("GITHUB_APP_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  vi.stubEnv("GITHUB_INSTALLATION_ID", "123");
  vi.stubEnv("GITHUB_APP_ID", "42");
  const api = vi.fn(async (url: string, options: RequestInit) => {
    if (options.method === "DELETE") return new Response(null, { status: 204 });
    expect(JSON.parse(String(options.body))).toEqual({ repository_ids: [55], permissions: { contents: "read", deployments: "read" } });
    return Response.json({ token: "temporary", permissions: { contents: "read", deployments: "read" },
      repositories: [{ full_name: "owner/shipping", id: 55 }] });
  });
  vi.stubGlobal("fetch", api);
  const run = vi.fn(async () => { throw Error("provider unavailable"); });
  await expect(withInstallationToken("owner/other", run, 55)).rejects.toThrow("scope mismatch");
  expect(run).not.toHaveBeenCalled();
  await expect(withInstallationToken("owner/shipping", run, 55)).rejects.toThrow("provider unavailable");
  expect(run).toHaveBeenCalledOnce();
  expect(api.mock.calls.filter(([url, options]) => url.endsWith("/installation/token") && options.method === "DELETE")).toHaveLength(2);
});

it("matches a second available trace without mixing versions or environments", async () => {
  const sha = "a".repeat(40);
  const source = { service: "shipping", errorField: "code", errorMetric: "requests_total",
    logsUrl: "https://logs.test", tracesUrl: "https://traces.test", metricsUrl: "https://metrics.test",
    logsUser: "1", tracesUser: "2", metricsUser: "3", token: "local-fixture" } satisfies GrafanaSource;
  const ids = ["1", "2", "3", "4"].map(x => x.repeat(32));
  let version = sha;
  vi.stubGlobal("fetch", vi.fn(async (url: URL) => {
    if (url.hostname === "logs.test") return Response.json({ data: { result: [{ values: ids.map((id, i) =>
      [String(10 - i).padStart(3, "0"), `${id}|${i === 3 ? "b".repeat(40) : sha}|RATE_FAILED`]) }] } });
    if (url.hostname === "metrics.test") return Response.json({ data: { result: [{ value: [1, "0"] }] } });
    if (url.pathname.endsWith(ids[0])) return Response.json({ trace: {} });
    const attributes = { "service.name": "shipping", "service.version": version,
      "deployment.environment.name": url.pathname.endsWith(ids[1]) ? "production" : "staging" };
    return Response.json({ trace: { resourceSpans: [{
      resource: { attributes: Object.entries(attributes).map(([key, stringValue]) => ({ key, value: { stringValue } })) },
      scopeSpans: [{ spans: [{ name: "rate", status: { code: 2 } }] }],
    }] } });
  }));
  expect(await collectProjectTelemetry(source, "staging", new Date())).toMatchObject({ traceId: ids[2], sha, errorRequests: 0 });
  version = "b".repeat(40);
  expect(await collectProjectTelemetry(source, "staging", new Date())).toBeNull();
});
