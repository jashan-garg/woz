import { expect, test } from "vitest";
import { alertEnvelope, incidentKey, isProjectAlert } from "./alerts.ts";
import { matchesSignature, sign, validTimestamp } from "./signatures.ts";

test("a signed Grafana delivery cannot be altered or replayed outside the timestamp window", () => {
  const now = 1_797_610_000_000;
  const timestamp = String(now / 1000);
  const raw = '{"alerts":[]}';
  const signature = sign("local-only-test-secret", `${timestamp}:${raw}`);
  expect(validTimestamp(timestamp, now)).toBe(true);
  expect(validTimestamp(timestamp, now + 301_000)).toBe(false);
  expect(matchesSignature(signature, "local-only-test-secret", `${timestamp}:${raw}`)).toBe(true);
  expect(matchesSignature(signature, "local-only-test-secret", `${timestamp}:${raw} `)).toBe(false);
  expect(matchesSignature("x", "local-only-test-secret", raw)).toBe(false);
});

test("repeated notifications deduplicate by occurrence and cross-project alerts are rejected", () => {
  const parsed = alertEnvelope.parse({ alerts: [{
    status: "firing", startsAt: "2026-12-18T10:00:00Z", fingerprint: "test-fingerprint",
    labels: { project: "woz-demo-api", service_name: "woz-demo-api", environment: "staging" },
  }] }).alerts[0];
  expect(isProjectAlert(parsed)).toBe(true);
  expect(isProjectAlert({ ...parsed, labels: { ...parsed.labels, project: "other-project" } })).toBe(false);
  expect(incidentKey(parsed)).toBe(incidentKey({ ...parsed, status: "resolved" }));
  expect(incidentKey(parsed)).not.toBe(incidentKey({ ...parsed, startsAt: "2026-12-18T11:00:00Z" }));
});
