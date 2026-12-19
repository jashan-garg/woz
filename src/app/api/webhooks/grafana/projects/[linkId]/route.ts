import { z } from "zod";
import { projectAlertSecret, projectSlackConfigured } from "../../../../../../lib/project-slack-api.ts";
import { projectAlertEnvelope, recordProjectAlerts } from "../../../../../../lib/project-slack-events.ts";
import { matchesSignature, validTimestamp } from "../../../../../../lib/signatures.ts";

export async function POST(request: Request, { params }: { params: Promise<{ linkId: string }> }) {
  if (!projectSlackConfigured()) return new Response(null, { status: 503 });
  const { linkId } = await params;
  if (!z.uuid().safeParse(linkId).success) return new Response(null, { status: 404 });
  const timestamp = request.headers.get("x-grafana-alerting-timestamp");
  if (!validTimestamp(timestamp)) return new Response(null, { status: 401 });
  const raw = await request.text();
  if (raw.length > 200_000) return new Response(null, { status: 413 });
  if (!matchesSignature(request.headers.get("x-grafana-alerting-signature"), projectAlertSecret(linkId), `${timestamp}:${raw}`)) {
    return new Response(null, { status: 401 });
  }

  const body = projectAlertEnvelope.safeParse(await new Response(raw).json().catch(() => null));
  if (!body.success) return new Response(null, { status: 400 });
  const accepted = await recordProjectAlerts(linkId, body.data.alerts);
  return new Response(null, { status: accepted ? 202 : 404 });
}
