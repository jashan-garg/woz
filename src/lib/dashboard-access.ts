import { createHash, timingSafeEqual } from "node:crypto";
import { isLocal } from "./config.ts";

export function canReadDashboard(authorization: string | null) {
  if (isLocal()) return true;
  const token = process.env.WOZ_DASHBOARD_TOKEN;
  if (!token || !authorization) return false;

  const digest = (value: string) => createHash("sha256").update(value).digest();
  const expected = `Basic ${Buffer.from(`woz:${token}`).toString("base64")}`;
  return timingSafeEqual(digest(authorization), digest(expected));
}
