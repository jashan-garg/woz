import { decode } from "next-auth/jwt";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { required } from "../../../../../lib/config.ts";
import { projectUser } from "../../../../../lib/projects.ts";
import {
  exchangeSlackCode, projectSlackConfigured, SlackChannelUnavailable, slackCallbackPath, slackStateCookie,
} from "../../../../../lib/project-slack-api.ts";
import { saveSlackLink, SlackChannelConflict, SlackProjectUnavailable } from "../../../../../lib/project-slack-links.ts";

const callbackState = z.object({ sub: z.string().min(1), projectId: z.uuid(), state: z.string().length(43) });

export async function GET(request: Request) {
  if (!projectSlackConfigured()) return new Response(null, { status: 503 });

  const jar = await cookies();
  const token = jar.get(slackStateCookie)?.value;
  const claims = token ? await decode({
    secret: required("AUTH_SECRET"), salt: slackStateCookie, token,
  }).catch(() => null) : null;
  const pending = callbackState.safeParse(claims);
  const params = new URL(request.url).searchParams;
  const user = await projectUser();

  if (!user || !pending.success || pending.data.sub !== user.id || pending.data.state !== params.get("state")) {
    return new Response("This Slack connection request expired. Start again from your project.", { status: 403 });
  }

  const { projectId } = pending.data;
  const finish = (status?: string) => {
    const url = new URL(`/projects/${projectId}`, required("AUTH_URL"));
    if (status) url.searchParams.set("slack", status);
    const response = NextResponse.redirect(url, 303);
    response.cookies.set(slackStateCookie, "", { path: slackCallbackPath, maxAge: 0 });
    response.headers.set("cache-control", "no-store");
    return response;
  };
  const code = params.get("code");
  if (!code || code.length > 500 || params.has("error")) return finish("cancelled");
  try {
    const grant = await exchangeSlackCode(code);
    await saveSlackLink(projectId, user.id, grant);
    return finish();
  } catch (error) {
    if (error instanceof SlackChannelConflict) return finish("in-use");
    if (error instanceof SlackChannelUnavailable) return finish("channel");
    if (error instanceof SlackProjectUnavailable) return finish("project");
    return finish("failed");
  }
}
