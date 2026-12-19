import { NextResponse, type NextRequest } from "next/server";
import { canReadDashboard } from "./lib/dashboard-access.ts";

export function proxy(request: NextRequest) {
  if (canReadDashboard(request.headers.get("authorization"))) return NextResponse.next();
  if (!process.env.WOZ_DASHBOARD_TOKEN) return new NextResponse("Dashboard access is unavailable.", { status: 503 });

  return new NextResponse("Woz operator access required.", {
    status: 401, headers: { "www-authenticate": 'Basic realm="Woz operator"', "cache-control": "no-store" },
  });
}

export const config = { matcher: ["/incidents"] };
