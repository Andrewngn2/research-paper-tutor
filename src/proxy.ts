import { type NextRequest, NextResponse } from "next/server";
import { isCrossSiteWrite } from "./lib/cross-site-write";
import { isAllowedHost } from "./lib/local-host";

/**
 * The app has no sign-in (T0140), so these checks are what keep other websites open in the same browser away from the
 * local server's data: the request must name this machine (no DNS rebinding), and a write must come from HUGRPT's own
 * pages.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  if (!isAllowedHost(request.headers.get("host"))) {
    return NextResponse.json(
      { code: "HOST_NOT_ALLOWED", error: "HUGRPT only answers requests to localhost. Open it at http://localhost:3000." },
      { status: 421, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  if (isCrossSiteWrite(request)) {
    return NextResponse.json(
      { code: "CROSS_SITE_REQUEST", error: "This request must come from HUGRPT itself. Reload the page and try again." },
      { status: 403, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const response = NextResponse.next({ request });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  // Every API route gets the cross-site check (T0093); workspace pages are private and never cached.
  matcher: ["/dashboard/:path*", "/api/:path*"],
};
