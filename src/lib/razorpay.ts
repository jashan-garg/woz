import { z } from "zod";

export const subscriptionId = z.string().regex(/^sub_[A-Za-z0-9]+$/);
const planId = z.string().regex(/^plan_[A-Za-z0-9]+$/);
const subscription = z.object({
  id: subscriptionId,
  plan_id: planId,
  quantity: z.literal(1),
  status: z.enum(["created", "authenticated", "active", "pending", "halted", "cancelled", "completed", "expired", "paused"]),
  current_end: z.number().int().positive().nullish(),
  paid_count: z.number().int().nonnegative(),
});
const plan = z.object({
  id: planId,
  period: z.literal("monthly"),
  interval: z.literal(1),
  item: z.object({ amount: z.literal(100_000), currency: z.literal("INR") }),
});

export function razorpayConfig() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  const monthlyPlan = planId.safeParse(process.env.RAZORPAY_PLAN_ID).data;
  if (!keyId || !/^rzp_test_[A-Za-z0-9]+$/.test(keyId) || !secret || !monthlyPlan) return null;
  return { keyId, secret, planId: monthlyPlan };
}

export type RazorpayConfig = NonNullable<ReturnType<typeof razorpayConfig>>;
export type RazorpaySubscription = z.infer<typeof subscription>;

export class RazorpayError extends Error {
  constructor(public status: number) {
    super("Razorpay could not complete the request.");
  }
}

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
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new RazorpayError(response.status);
  const parsed = schema.safeParse(await response.json());
  if (!parsed.success) throw new RazorpayError(502);
  return parsed.data;
}

export async function checkRazorpayPlan(config: RazorpayConfig) {
  const monthlyPlan = await razorpayRequest(config, "plans/" + config.planId, plan);
  if (monthlyPlan.id !== config.planId) throw new RazorpayError(502);
}

export function createRazorpaySubscription(config: RazorpayConfig, checkoutId: string, expiresAt: Date) {
  return razorpayRequest(config, "subscriptions", subscription, {
    plan_id: config.planId,
    quantity: 1,
    total_count: 12,
    expire_by: Math.floor(expiresAt.getTime() / 1000),
    customer_notify: false,
    notes: { woz_checkout_id: checkoutId },
  });
}

export function fetchRazorpaySubscription(config: RazorpayConfig, id: string) {
  return razorpayRequest(config, "subscriptions/" + subscriptionId.parse(id), subscription);
}

export function cancelRazorpaySubscription(config: RazorpayConfig, id: string) {
  return razorpayRequest(config, "subscriptions/" + subscriptionId.parse(id) + "/cancel", subscription, {
    cancel_at_cycle_end: false,
  });
}
