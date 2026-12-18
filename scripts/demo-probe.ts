import { project, required } from "../src/lib/config.ts";
import { sign } from "../src/lib/signatures.ts";

if (process.env.WOZ_MODE !== "local") throw new Error("The demo probe requires WOZ_MODE=local");
const target = new URL(required("WOZ_DEMO_API_URL"));
const receiver = new URL(required("WOZ_PUBLIC_URL"));
if ([target, receiver].some((url) => url.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(url.hostname))) {
  throw new Error("The demo probe is restricted to local services");
}

const quote = await fetch(new URL("/quote?quantity=2", target), { signal: AbortSignal.timeout(5_000), redirect: "error" });
console.log(`quote probe: HTTP ${quote.status}`);
if (quote.status === 200) process.exit(0);
if (quote.status !== 500) throw new Error("Expected the staging fixture to return HTTP 500");

const startsAt = new Date().toISOString();
const payload = JSON.stringify({ alerts: [{
  status: "firing", startsAt, fingerprint: "local-demo-quote-check",
  labels: { project: project.id, service_name: project.service, environment: project.environment },
}] });
const timestamp = String(Math.floor(Date.now() / 1000));
const headers = {
  "content-type": "application/json",
  "x-grafana-alerting-timestamp": timestamp,
  "x-grafana-alerting-signature": sign(required("WOZ_GRAFANA_WEBHOOK_SECRET"), `${timestamp}:${payload}`),
};

for (let delivery = 1; delivery <= 2; delivery++) {
  const response = await fetch(new URL("/api/webhooks/grafana", receiver), {
    method: "POST", body: payload, headers, signal: AbortSignal.timeout(10_000), redirect: "error",
  });
  const result = await response.json();
  const expectedCount = delivery === 1 ? 1 : 0;
  console.log(`delivery ${delivery}: HTTP ${response.status}`, result);
  if (response.status !== 202 || result.incidents?.length !== expectedCount) throw new Error("Alert deduplication check failed");
}
