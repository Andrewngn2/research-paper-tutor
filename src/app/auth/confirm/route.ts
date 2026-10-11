import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { authCallbackOrigin, authCallbackPaths } from "../../../lib/auth-callback-url";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const code = request.nextUrl.searchParams.get("code");
  const type = request.nextUrl.searchParams.get("type");
  const origin = authCallbackOrigin(request.url, request.headers.get("host"));
  const paths = authCallbackPaths(request.nextUrl.searchParams.get("flow"));
  const destination = new URL(paths.destination, origin);
  const failure = new URL(paths.failure, origin);
  const response = NextResponse.redirect(destination);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");

  if (!url?.trim() || !key?.trim() || (!code && !(tokenHash && type === "email"))) {
    return NextResponse.redirect(failure, { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  }

  try {
    const supabase = createServerClient(url, key, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          for (const { name, value, options } of cookiesToSet) {
            request.cookies.set(name, value);
            response.cookies.set(name, value, options);
          }
        },
      },
    });
    const { error } = code
      ? await supabase.auth.exchangeCodeForSession(code)
      : await supabase.auth.verifyOtp({ type: "email", token_hash: tokenHash ?? "" });
    if (error) return NextResponse.redirect(failure, { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    return response;
  } catch {
    return NextResponse.redirect(failure, { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  }
}
