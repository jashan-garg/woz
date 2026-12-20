import { randomUUID } from "node:crypto";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, expect, it, describe, vi } from "vitest";
import { POST as razorpayWebhook } from "../app/api/webhooks/razorpay/route.ts";
import { projectAgentEnabled } from "./agent-access.ts";
import { closeDatabase, database } from "./db.ts";
import { projectBilling, refreshProjectBilling, startProjectCheckout } from "./project-billing.ts";
import { razorpayConfig } from "./razorpay.ts";
import { userProjects } from "./schema.ts";
import { sign } from "./signatures.ts";

const testDatabase = process.env.WOZ_BILLING_TEST_DATABASE_URL;
const config = { keyId: "rzp_test_fixture", secret: "test-fixture-api-secret", planId: "plan_monthly" };
const webhookSecret = "test-fixture-webhook-secret";

describe.skipIf(!testDatabase)("project billing", () => {
  beforeAll(async () => {
    const url = new URL(testDatabase!);
    if (url.hostname !== "127.0.0.1" || url.pathname !== "/woz_billing_test") {
      throw new Error("Use a disposable loopback database named woz_billing_test.");
    }
    vi.stubEnv("DATABASE_URL", url.href);
    vi.stubEnv("RAZORPAY_KEY_ID", config.keyId);
    vi.stubEnv("RAZORPAY_KEY_SECRET", config.secret);
    vi.stubEnv("RAZORPAY_PLAN_ID", config.planId);
    vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", webhookSecret);
    await migrate(database(), { migrationsFolder: "drizzle" });
  });

  afterAll(async () => {
    await closeDatabase();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("creates one test subscription and activates only the project with a verified paid period", async () => {
    const owner = randomUUID();
    const [alpha, beta, preview] = await database().insert(userProjects).values([
      { ownerSubject: owner, name: "Alpha", environment: "staging", agentBillingRequired: true },
      { ownerSubject: owner, name: "Beta", environment: "staging", agentBillingRequired: true },
      { ownerSubject: owner, name: "Preview", environment: "staging" },
    ]).returning();
    let current = {
      id: "sub_alpha", plan_id: config.planId, quantity: 1, status: "created",
      paid_count: 0, current_end: null as number | null,
    };
    let createCalls = 0;
    const monthFromNow = Math.floor(Date.now() / 1000) + 30 * 86400;
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      expect(input).toMatch(/^https:\/\/api\.razorpay\.com\/v1\//);
      expect(new Headers(init?.headers).get("authorization"))
        .toBe("Basic " + Buffer.from(config.keyId + ":" + config.secret).toString("base64"));
      if (input.endsWith("/plans/" + config.planId)) {
        return Response.json({ id: config.planId, period: "monthly", interval: 1, item: { amount: 100_000, currency: "INR" } });
      }
      if (input.endsWith("/subscriptions")) {
        createCalls++;
        expect(JSON.parse(String(init?.body))).toMatchObject({
          plan_id: config.planId, quantity: 1, total_count: 12, customer_notify: false,
        });
      } else if (input.endsWith("/cancel")) {
        current = { ...current, status: "cancelled" };
      } else {
        expect(input.endsWith("/subscriptions/" + current.id)).toBe(true);
      }
      return Response.json(current);
    }));

    expect(await projectAgentEnabled(preview.id)).toBe(true);
    expect(await projectAgentEnabled(alpha.id)).toBe(false);
    await expect(startProjectCheckout(config, alpha.id, "different-owner")).rejects.toThrow("Project unavailable.");
    const concurrent = await Promise.allSettled([
      startProjectCheckout(config, alpha.id, owner),
      startProjectCheckout(config, alpha.id, owner),
    ]);
    expect(concurrent.some(({ status }) => status === "fulfilled")).toBe(true);
    expect(createCalls).toBe(1);
    expect((await startProjectCheckout(config, alpha.id, owner)).subscriptionId).toBe(current.id);
    expect(createCalls).toBe(1);

    const paymentId = "pay_test";
    const verification = {
      kind: "verify" as const, paymentId, subscriptionId: current.id,
      signature: sign(config.secret, paymentId + "|" + current.id),
    };
    await expect(refreshProjectBilling(config, beta.id, owner, verification)).rejects.toThrow("no checkout");
    await expect(refreshProjectBilling(config, alpha.id, owner, { ...verification, signature: "0".repeat(64) }))
      .rejects.toThrow("could not verify");
    current = { ...current, status: "authenticated" };
    expect((await refreshProjectBilling(config, alpha.id, owner, verification))?.paidUntil).toBeNull();
    expect(await projectAgentEnabled(alpha.id)).toBe(false);

    const sendWebhook = (event: string, secret: string) => {
      const body = JSON.stringify({ event, payload: { subscription: { entity: { id: current.id, status: "created" } } } });
      return razorpayWebhook(new Request("http://localhost/api/webhooks/razorpay", {
        method: "POST", headers: { "x-razorpay-signature": sign(secret, body) }, body,
      }));
    };
    current = { ...current, status: "active", paid_count: 1, current_end: monthFromNow };
    expect((await sendWebhook("subscription.charged", "wrong-secret")).status).toBe(401);
    expect(await projectAgentEnabled(alpha.id)).toBe(false);
    expect((await sendWebhook("subscription.charged", webhookSecret)).status).toBe(204);
    expect((await sendWebhook("subscription.authenticated", webhookSecret)).status).toBe(204);
    const [row] = await projectBilling(alpha.id);
    expect(row).toMatchObject({ status: "active", paidUntil: new Date(monthFromNow * 1000) });
    expect(await projectAgentEnabled(alpha.id)).toBe(true);
    expect(await projectAgentEnabled(beta.id)).toBe(false);
    expect((await startProjectCheckout(config, alpha.id, owner)).status).toBe("active");
    expect(createCalls).toBe(1);

    expect((await refreshProjectBilling(config, alpha.id, owner, { kind: "cancel" }))?.status).toBe("cancelled");
    expect(await projectAgentEnabled(alpha.id)).toBe(false);
    vi.stubEnv("RAZORPAY_KEY_ID", "rzp_live_fixture");
    expect(razorpayConfig()).toBeNull();
    expect((await sendWebhook("subscription.charged", webhookSecret)).status).toBe(503);
  });
});
