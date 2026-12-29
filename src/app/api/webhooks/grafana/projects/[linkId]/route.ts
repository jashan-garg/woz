import { z } from "zod";
import { projectAlertSecret, projectSlackConfigured } from "../../../../../../lib/project-slack-api.ts";
import { projectAlertEnvelope, recordProjectAlerts } from "../../../../../../lib/project-slack-events.ts";
import { readGrafanaAlert } from "../../../../../../lib/alerts.ts";

export async function POST(request: Request, { params }: { params: Promise<{ linkId: string }> }) {
  if (!projectSlackConfigured()) return new Response(null, { status: 503 });
  const { linkId } = await params;
  if (!z.uuid().safeParse(linkId).success) return new Response(null, { status: 404 });
  const body = await readGrafanaAlert(request, projectAlertSecret(linkId), projectAlertEnvelope);
  if (body instanceof Response) return body;
  const accepted = await recordProjectAlerts(linkId, body.alerts);
  return new Response(null, { status: accepted ? 202 : 404 });
}
