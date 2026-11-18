import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { authConfig } from "./lib/supabase-auth";

export async function proxy(request: NextRequest): Promise<NextResponse> {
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
    // The page and route handlers make the authorization decision with getUser().
  }
  return response;
}

export const config = {
  matcher: ["/dashboard/:path*", "/api/arxiv", "/api/papers/:path*", "/api/guides", "/api/questions", "/api/grade", "/api/attempts/:path*", "/api/folders/:path*", "/api/internal/:path*", "/api/research/:path*"],
};
