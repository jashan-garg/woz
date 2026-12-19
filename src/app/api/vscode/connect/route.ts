import { z } from "zod";
import { claimVscodeCode, connectionToken, disconnectVscodeToken, pairingCode, vscodeAccess, vscodeJson, vscodeToken } from "../../../../lib/vscode-connections.ts";

const claim = z.object({
  code: pairingCode,
  token: connectionToken,
  workspaceName: z.string().trim().min(1).max(80),
}).strict();

export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > 2048) return vscodeJson({ error: "invalid_request" }, 413);
  const parsed = claim.safeParse(await new Response(raw).json().catch(() => null));
  if (!parsed.success) return vscodeJson({ error: "invalid_request" }, 400);
  const { code, token, workspaceName } = parsed.data;
  const project = await claimVscodeCode(code, token, workspaceName);
  return project ? vscodeJson({ project }) : vscodeJson({ error: "invalid_code" }, 401);
}

export async function GET(request: Request) {
  const token = vscodeToken(request);
  const access = token && await vscodeAccess(token);
  if (!access) return vscodeJson({ error: "connection_unavailable" }, 401);
  const { id, name, environment } = access.project;
  return vscodeJson({ project: { id, name, environment } });
}

export async function DELETE(request: Request) {
  const token = vscodeToken(request);
  if (!token) return vscodeJson({ error: "connection_unavailable" }, 401);
  await disconnectVscodeToken(token);
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}
