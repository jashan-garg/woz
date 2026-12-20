import { z } from "zod";

export const agentPricePaise = 100_000;
export const orderId = z.string().regex(/^order_[A-Za-z0-9]+$/);
export const paymentId = z.string().regex(/^pay_[A-Za-z0-9]+$/);

const order = z.object({
  id: orderId,
  amount: z.literal(agentPricePaise),
  currency: z.literal("INR"),
  receipt: z.string(),
});

const payment = z.object({
  id: paymentId,
  order_id: orderId.nullable(),
  amount: z.number().int(),
  currency: z.string(),
  status: z.string(),
  amount_refunded: z.number().int(),
});

export function razorpayConfig() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !/^rzp_test_[A-Za-z0-9]+$/.test(keyId) || !secret) return null;
  return { keyId, secret };
}

export type RazorpayConfig = NonNullable<ReturnType<typeof razorpayConfig>>;
export type RazorpayPayment = z.infer<typeof payment>;

async function razorpayRequest<T>(
  config: RazorpayConfig, path: string, schema: z.ZodType<T>, body?: object,
): Promise<T> {
  const response = await fetch("https://api.razorpay.com/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Basic " + Buffer.from(config.keyId + ":" + config.secret).toString("base64"),
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error("Razorpay returned HTTP " + response.status);
  return schema.parse(await response.json());
}

export async function projectRazorpayOrder(config: RazorpayConfig, receipt: string) {
  const existing = await razorpayRequest(
    config, "orders?" + new URLSearchParams({ receipt }), z.object({ items: z.array(order) }),
  );
  const remote = existing.items.find((item) => item.receipt === receipt) ??
    await razorpayRequest(config, "orders", order, {
      amount: agentPricePaise, currency: "INR", receipt, partial_payment: false,
    });
  if (remote.receipt !== receipt) throw new Error("Razorpay order receipt mismatch.");
  return remote;
}

export function fetchRazorpayPayment(config: RazorpayConfig, id: string) {
  return razorpayRequest(config, "payments/" + paymentId.parse(id), payment);
}

export async function fetchRazorpayOrderPayments(config: RazorpayConfig, id: string) {
  const result = await razorpayRequest(
    config, "orders/" + orderId.parse(id) + "/payments", z.object({ items: z.array(payment) }),
  );
  return result.items;
}
