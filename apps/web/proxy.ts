import { NextResponse, type NextRequest } from "next/server";
import { regionBlocked } from "@/lib/geo";
import { ACCESS_COOKIE, ACCESS_MAX_AGE_SEC, accessKey, accessToken, candidateFrom, keyMatches, tokenValid } from "@/lib/access";

/**
 * 1. Pre-launch gate (lib/access.ts). While SITE_ACCESS_KEY is set, every page shows /soon unless the browser holds
 *    the access cookie from /access/<key>.
 * 2. Region check for the app only. The landing page, docs, learn, status, terms and privacy stay open everywhere.
 *    Visitors from a restricted country see /restricted (HTTP 451) at the /app URL they asked for. See lib/geo.ts.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const key = accessKey();
  const candidate = candidateFrom(pathname);

  if (candidate !== null) {
    const home = new URL("/", request.url);
    if (!key) return NextResponse.redirect(home);
    if (!keyMatches(candidate, key)) return soon(request);
    const res = NextResponse.redirect(home);
    res.headers.set("Cache-Control", "private, no-store");
    res.cookies.set(ACCESS_COOKIE, accessToken(key), {
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
      sameSite: "lax",
      path: "/",
      maxAge: ACCESS_MAX_AGE_SEC,
    });
    return res;
  }

  if (key && !tokenValid(request.cookies.get(ACCESS_COOKIE)?.value, key)) {
    if (pathname === "/robots.txt") {
      return new NextResponse("User-agent: *\nDisallow: /\n", {
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
      });
    }
    return soon(request);
  }

  if (pathname === "/app" || pathname.startsWith("/app/")) {
    const { blocked } = regionBlocked(request.headers);
    if (blocked) {
      const res = NextResponse.rewrite(new URL("/restricted", request.url), { status: 451 });
      res.headers.set("Cache-Control", "private, no-store");
      return res;
    }
  }
  return NextResponse.next();
}

/** The "in development" page at the URL the visitor asked for. */
function soon(request: NextRequest) {
  const res = NextResponse.rewrite(new URL("/soon", request.url));
  res.headers.set("Cache-Control", "private, no-store");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

export const config = {
  // Everything except build assets, the brand files and the icons and link-preview images (so shared links still show
  // the Kyma card while the site is closed).
  matcher: ["/((?!_next/static|_next/image|brand/|favicon.ico|icon.png|apple-icon.png|opengraph-image|twitter-image).*)"],
};
