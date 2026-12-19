import { slackEvent, verifySlackRequest } from "../../../../lib/project-slack-api.ts";
import { recordSlackMention } from "../../../../lib/project-slack-events.ts";

export async function POST(request: Request) {
  const secret = process.env.WOZ_SLACK_SIGNING_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  const raw = await request.text();
  if (raw.length > 200_000) return new Response(null, { status: 413 });
  if (!verifySlackRequest(request.headers, raw, secret)) return new Response(null, { status: 401 });

  const body = slackEvent.safeParse(await new Response(raw).json().catch(() => null));
  if (!body.success) return new Response(null, { status: 200 });
  if (body.data.type === "url_verification") return Response.json({ challenge: body.data.challenge });
  await recordSlackMention(body.data);
  return new Response(null, { status: 200 });
}
