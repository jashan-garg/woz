import { createHmac, timingSafeEqual } from "node:crypto";

export function sign(secret: string, value: string) {
  return createHmac("sha256", secret).update(value).digest("hex");
}

export function matchesSignature(signature: string | null, secret: string, value: string) {
  return !!signature && /^[a-f0-9]{64}$/i.test(signature)
    && timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(sign(secret, value), "hex"));
}

export function validTimestamp(value: string | null, now = Date.now()) {
  return !!value && /^\d{10}$/.test(value) && Math.abs(now - Number(value) * 1000) <= 300_000;
}
