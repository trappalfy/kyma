import { NextResponse, type NextRequest } from "next/server";
import { regionBlocked } from "@/lib/geo";

/**
 * Region check for the app only. The landing page, docs, learn, status, terms and privacy stay open everywhere.
 * Visitors from a restricted country see /restricted (HTTP 451) at the /app URL they asked for. See lib/geo.ts.
 */
export function proxy(request: NextRequest) {
  const { blocked } = regionBlocked(request.headers);
  if (!blocked) return NextResponse.next();
  const res = NextResponse.rewrite(new URL("/restricted", request.url), { status: 451 });
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

export const config = {
  matcher: ["/app", "/app/:path*"],
};
