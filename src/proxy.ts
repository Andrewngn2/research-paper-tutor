import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { isCrossSiteWrite } from "./lib/cross-site-write";
import { authConfig } from "./lib/supabase-auth";

export async function proxy(request: NextRequest): Promise<NextResponse> {
  if (isCrossSiteWrite(request)) {
    return NextResponse.json(
      { code: "CROSS_SITE_REQUEST", error: "This request must come from HUGRPT itself. Reload the page and try again." },
      { status: 403, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const response = NextResponse.next({ request });
  response.headers.set("Cache-Control", "private, no-store");
  const config = authConfig();
  if (!config) return response;

  const supabase = createServerClient(config.url, config.publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet, headers) => {
        for (const { name, value, options } of cookiesToSet) {
          request.cookies.set(name, value);
          response.cookies.set(name, value, options);
        }
        for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
      },
    },
  });
  try {
    await supabase.auth.getClaims();
  } catch {
    // The page and route handlers make the authorization decision (required-auth.ts: claims, or getUser() for deletions).
  }
  return response;
}

export const config = {
  // Every API route (T0093): authenticated routes get their session refreshed and every write gets the cross-site check.
  matcher: ["/dashboard/:path*", "/api/:path*"],
};
