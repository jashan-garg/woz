import { z } from "zod";
import { syncRazorpayWebhook } from "../../../../lib/project-billing.ts";
import { orderId, paymentId, razorpayConfig } from "../../../../lib/razorpay.ts";
import { matchesSignature } from "../../../../lib/signatures.ts";

const envelope = z.object({ event: z.string(), payload: z.unknown() });
const capturedPayment = z.object({
  payment: z.object({ entity: z.object({ id: paymentId, order_id: orderId.nullable() }) }),
});

export async function POST(request: Request) {
  const config = razorpayConfig();
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!config || !secret) return new Response(null, { status: 503 });
  const raw = await request.text();
  if (raw.length > 200_000) return new Response(null, { status: 413 });
  if (!matchesSignature(request.headers.get("x-razorpay-signature"), secret, raw)) {
    return new Response(null, { status: 401 });
  }
  const parsed = envelope.safeParse(await new Response(raw).json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  if (parsed.data.event === "payment.captured") {
    const payment = capturedPayment.safeParse(parsed.data.payload);
    if (!payment.success) return new Response(null, { status: 400 });
    const { id, order_id } = payment.data.payment.entity;
    if (order_id) {
      try {
        await syncRazorpayWebhook(config, order_id, id);
      } catch {
        return new Response(null, { status: 503 });
      }
    }
  }
  return new Response(null, { status: 204 });
}
