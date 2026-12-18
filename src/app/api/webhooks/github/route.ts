import { ZodError } from "zod";
import { recordDeployment } from "../../../../lib/github.ts";
import { matchesSignature } from "../../../../lib/signatures.ts";

export async function POST(request: Request) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) return new Response(null, { status: 503 });

  const raw = await request.text();
  if (raw.length > 200_000) return new Response(null, { status: 413 });
  const signature = request.headers.get("x-hub-signature-256");
  if (!signature?.startsWith("sha256=") || !matchesSignature(signature.slice(7), secret, raw)) {
    return new Response(null, { status: 401 });
  }
  if (request.headers.get("x-github-event") !== "deployment_status") return new Response(null, { status: 204 });

  try {
    const allowed = await recordDeployment(await new Response(raw).json());
    return new Response(null, { status: allowed ? 204 : 403 });
  } catch (error) {
    if (error instanceof ZodError || error instanceof SyntaxError) return new Response(null, { status: 400 });
    throw error;
  }
}
