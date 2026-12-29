import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { proxy } from "./proxy.ts";

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it("bounds pairing attempts independently and reopens after a minute", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-21T11:10:01Z"));
  const call = (address: string, path = "/api/vscode/connect") => proxy(new NextRequest("https://example.com" + path, {
    method: "POST", headers: { "x-forwarded-for": address },
  }));
  for (let i = 0; i < 12; i++) expect(call("192.0.2.10").status).toBe(200);
  const blocked = call("192.0.2.35, 192.0.2.10");
  expect(blocked.status).toBe(429);
  expect(blocked.headers.get("retry-after")).toBe("59");
  expect(call("192.0.2.11").status).toBe(200);
  expect(call("192.0.2.10", "/api/webhooks/slack").status).toBe(200);
  vi.advanceTimersByTime(60_000);
  expect(call("192.0.2.10").status).toBe(200);
});

it("keeps the private incident dashboard protected and leaves public pages accessible", () => {
  vi.stubEnv("WOZ_MODE", "hosted");
  vi.stubEnv("WOZ_DASHBOARD_TOKEN", "fixture-only");
  const request = new NextRequest("https://example.com/incidents");
  expect(proxy(request).status).toBe(401);
  request.headers.set("authorization", "Basic " + Buffer.from("woz:fixture-only").toString("base64"));
  expect(proxy(request).status).toBe(200);
  expect(proxy(new NextRequest("https://example.com/")).status).toBe(200);
});
