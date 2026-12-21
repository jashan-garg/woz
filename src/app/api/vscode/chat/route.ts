import { RateLimited } from "../../../../lib/rate-limit.ts";
import { z } from "zod";
import { projectAgentEnabled } from "../../../../lib/agent-access.ts";
import { vscodeAnswer, VscodeGenerationFailed, vscodeHistory, vscodePrompt } from "../../../../lib/vscode-chat.ts";
import { vscodeAccess, vscodeJson, vscodeToken } from "../../../../lib/vscode-connections.ts";

export async function GET(request: Request) {
  const token = vscodeToken(request);
  const access = token && await vscodeAccess(token);
  if (!access) return vscodeJson({ error: "connection_unavailable" }, 401);
  const threadId = z.uuid().safeParse(new URL(request.url).searchParams.get("threadId"));
  if (!threadId.success) return vscodeJson({ error: "invalid_request" }, 400);
  return vscodeJson({ turns: await vscodeHistory(access.connectionId, threadId.data) });
}

export async function POST(request: Request) {
  const token = vscodeToken(request);
  if (!token) return vscodeJson({ error: "connection_unavailable" }, 401);
  const access = await vscodeAccess(token);
  if (!access) return vscodeJson({ error: "connection_unavailable" }, 401);
  if (!await projectAgentEnabled(access.project.id)) return vscodeJson({ error: "agent_subscription_required" }, 402);
  const raw = await request.text();
  if (raw.length > 240_000) return vscodeJson({ error: "context_too_large" }, 413);
  const input = vscodePrompt.safeParse(await new Response(raw).json().catch(() => null));
  if (!input.success) return vscodeJson({ error: "invalid_request" }, 400);

  try {
    const turn = await vscodeAnswer(token, access, input.data);
    return turn ? vscodeJson({ turn }) : vscodeJson({ error: "connection_unavailable" }, 401);
  } catch (error) {
    if (error instanceof RateLimited) {
      const response = vscodeJson({ error: "rate_limited" }, 429);
      response.headers.set("retry-after", "60");
      return response;
    }
    if (error instanceof VscodeGenerationFailed) return vscodeJson({ error: "generation_failed" }, 502);
    throw error;
  }
}
