import { isIP } from "node:net";
import { NextResponse, type NextRequest } from "next/server";
import { canReadDashboard } from "./lib/dashboard-access.ts";

// A bounded burst filter before authentication. Paid work also has shared Postgres quotas.
let minute = 0;
const requests = new Map<string, number>();

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (request.method === "GET" && (path === "/" || path.startsWith("/projects"))) return NextResponse.next();
  const now = Date.now();
  const bucket = Math.floor(now / 60_000);
  if (bucket !== minute) {
    requests.clear();
    minute = bucket;
  }
  const ip = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "";
  const [group, max] = path === "/incidents" ? ["operator", 30] as const
    : path.startsWith("/api/webhooks/") ? ["webhook", 240] as const
    : path === "/api/vscode/connect" && request.method === "POST" ? ["pair", 12] as const
    : path.startsWith("/api/vscode/") ? ["editor", 90] as const
    : path.startsWith("/projects") ? ["actions", 40] as const : ["auth", 30] as const;
  const key = group + ":" + (isIP(ip) ? ip : "local");
  const count = requests.get(key) ?? 0;
  if (count >= max || (!count && requests.size >= 10_000)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: {
      "retry-after": String(60 - Math.floor(now / 1000) % 60), "cache-control": "no-store",
    } });
  }
  requests.set(key, count + 1);
  if (path !== "/incidents" || canReadDashboard(request.headers.get("authorization"))) return NextResponse.next();
  if (!process.env.WOZ_DASHBOARD_TOKEN) return new NextResponse("Dashboard access is unavailable.", { status: 503 });
  return new NextResponse("Woz operator access required.", {
    status: 401, headers: { "www-authenticate": 'Basic realm="Woz operator"', "cache-control": "no-store" },
  });
}

export const config = { matcher: ["/", "/incidents", "/projects/:path*", "/api/auth/:path*", "/api/slack/:path*", "/api/vscode/:path*", "/api/webhooks/:path*"] };
