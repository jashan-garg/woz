import { alertEnvelope, isProjectAlert, readGrafanaAlert, recordAlerts } from "../../../../lib/alerts.ts";

export async function POST(request: Request) {
  const secret = process.env.WOZ_GRAFANA_WEBHOOK_SECRET;
  if (!secret) return new Response(null, { status: 503 });

  const body = await readGrafanaAlert(request, secret, alertEnvelope);
  if (body instanceof Response) return body;
  if (!body.alerts.every(isProjectAlert)) return new Response(null, { status: 403 });
  const created = await recordAlerts(body.alerts);
  return Response.json({ incidents: created }, { status: 202 });
}
