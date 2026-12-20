import { randomUUID } from "node:crypto";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, expect, it, describe, vi } from "vitest";
import { POST as razorpayWebhook } from "../app/api/webhooks/razorpay/route.ts";
import { projectAgentEnabled } from "./agent-access.ts";
import { closeDatabase, database } from "./db.ts";
import { projectBilling, refreshProjectBilling, startProjectCheckout } from "./project-billing.ts";
import { agentPricePaise, razorpayConfig } from "./razorpay.ts";
import { userProjects } from "./schema.ts";
import { sign } from "./signatures.ts";

const testDatabase = process.env.WOZ_BILLING_TEST_DATABASE_URL;
const config = { keyId: "rzp_test_fixture", secret: "test-fixture-api-secret" };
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
    vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", webhookSecret);
    await migrate(database(), { migrationsFolder: "drizzle" });
  });

  afterAll(async () => {
    await closeDatabase();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("reuses one order and activates only its project after a captured one-time payment", async () => {
    const owner = randomUUID();
    const [alpha, beta, preview] = await database().insert(userProjects).values([
      { ownerSubject: owner, name: "Alpha", environment: "staging", agentBillingRequired: true },
      { ownerSubject: owner, name: "Beta", environment: "staging", agentBillingRequired: true },
      { ownerSubject: owner, name: "Preview", environment: "staging" },
    ]).returning();
    const fixtureId = alpha.id.replaceAll("-", "");
    const order = { id: "order_" + fixtureId, receipt: "woz_" + alpha.id, amount: agentPricePaise, currency: "INR" };
    const payment = {
      id: "pay_" + fixtureId, order_id: order.id, amount: agentPricePaise, currency: "INR",
      status: "authorized", amount_refunded: 0,
    };
    let createCalls = 0;
    let interruptCreate = true;
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      expect(url.origin).toBe("https://api.razorpay.com");
      expect(new Headers(init?.headers).get("authorization"))
        .toBe("Basic " + Buffer.from(config.keyId + ":" + config.secret).toString("base64"));
      switch (url.pathname) {
        case "/v1/orders":
          if (init?.method === "POST") {
            createCalls++;
            expect(JSON.parse(String(init.body))).toEqual({
              amount: agentPricePaise, currency: "INR", receipt: order.receipt, partial_payment: false,
            });
            if (interruptCreate) {
              interruptCreate = false;
              throw new Error("Lost Razorpay API response");
            }
            return Response.json(order);
          }
          expect(url.searchParams.get("receipt")).toBe(order.receipt);
          return Response.json({ items: createCalls ? [order] : [] });
        case "/v1/orders/" + order.id + "/payments":
          return Response.json({ items: [payment] });
        case "/v1/payments/" + payment.id:
          return Response.json(payment);
        default:
          throw new Error("Unexpected Razorpay endpoint");
      }
    }));

    expect(await projectAgentEnabled(preview.id)).toBe(true);
    expect(await projectAgentEnabled(alpha.id)).toBe(false);
    await expect(startProjectCheckout(config, alpha.id, "different-owner")).rejects.toThrow("Project unavailable.");
    await expect(startProjectCheckout(config, alpha.id, owner)).rejects.toThrow("Lost Razorpay API response");
    const concurrent = await Promise.all([
      startProjectCheckout(config, alpha.id, owner),
      startProjectCheckout(config, alpha.id, owner),
    ]);
    expect(concurrent.every((row) => row.orderId === order.id)).toBe(true);
    expect(createCalls).toBe(1);

    const verification = {
      kind: "verify" as const, paymentId: payment.id, orderId: order.id,
      signature: sign(config.secret, order.id + "|" + payment.id),
    };
    await expect(refreshProjectBilling(config, beta.id, owner, verification)).rejects.toThrow("no checkout");
    await expect(refreshProjectBilling(config, alpha.id, owner, { ...verification, signature: "0".repeat(64) }))
      .rejects.toThrow("could not verify");
    expect((await refreshProjectBilling(config, alpha.id, owner, verification))?.paidAt).toBeNull();
    expect(await projectAgentEnabled(alpha.id)).toBe(false);

    const sendWebhook = (event: string, secret: string) => {
      const body = JSON.stringify({ event, payload: { payment: { entity: { id: payment.id, order_id: order.id } } } });
      return razorpayWebhook(new Request("http://localhost/api/webhooks/razorpay", {
        method: "POST", headers: { "x-razorpay-signature": sign(secret, body) }, body,
      }));
    };
    payment.status = "captured";
    payment.amount = 1;
    expect((await sendWebhook("payment.captured", webhookSecret)).status).toBe(503);
    expect(await projectAgentEnabled(alpha.id)).toBe(false);
    payment.amount = agentPricePaise;
    expect((await sendWebhook("payment.captured", "wrong-secret")).status).toBe(401);
    expect((await sendWebhook("payment.failed", webhookSecret)).status).toBe(204);
    expect(await projectAgentEnabled(alpha.id)).toBe(false);
    expect((await sendWebhook("payment.captured", webhookSecret)).status).toBe(204);
    expect((await sendWebhook("payment.captured", webhookSecret)).status).toBe(204);

    const [row] = await projectBilling(alpha.id);
    expect(row).toMatchObject({ orderId: order.id, paymentId: payment.id, paidAt: expect.any(Date) });
    expect(await projectAgentEnabled(alpha.id)).toBe(true);
    expect(await projectAgentEnabled(beta.id)).toBe(false);
    expect((await startProjectCheckout(config, alpha.id, owner)).paidAt).toEqual(row.paidAt);
    expect(createCalls).toBe(1);

    vi.stubEnv("RAZORPAY_KEY_ID", "rzp_live_fixture");
    expect(razorpayConfig()).toBeNull();
    expect((await sendWebhook("payment.captured", webhookSecret)).status).toBe(503);
  });
});
