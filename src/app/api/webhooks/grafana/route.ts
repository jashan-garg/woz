import { alertEnvelope, isProjectAlert, recordAlerts } from "../../../../lib/alerts.ts";
import { matchesSignature, validTimestamp } from "../../../../lib/signatures.ts";

export async function POST(request: Request) {
  const secret = process.env.WOZ_GRAFANA_WEBHOOK_SECRET;
  if (!secret) return new Response(null, { status: 503 });

  const timestamp = request.headers.get("x-grafana-alerting-timestamp");
  const signature = request.headers.get("x-grafana-alerting-signature");
  if (!validTimestamp(timestamp)) return new Response(null, { status: 401 });
  const raw = await request.text();
  if (raw.length > 200_000) return new Response(null, { status: 413 });
  if (!matchesSignature(signature, secret, `${timestamp}:${raw}`)) return new Response(null, { status: 401 });

  const body = alertEnvelope.safeParse(await new Response(raw).json().catch(() => null));
  if (!body.success) return new Response(null, { status: 400 });
  if (!body.data.alerts.every(isProjectAlert)) return new Response(null, { status: 403 });
  const created = await recordAlerts(body.data.alerts);
  return Response.json({ incidents: created }, { status: 202 });
}
