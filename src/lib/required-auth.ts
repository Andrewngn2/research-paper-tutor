import "server-only";

import { createServerClient } from "@supabase/ssr";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { authConfig } from "./supabase-auth";

export type AuthStatus = "authenticated" | "unauthenticated" | "unavailable";

export async function getAuthStatus(): Promise<AuthStatus> {
  const config = authConfig();
  if (!config) return "unavailable";

  try {
    const cookieStore = await cookies();
    const supabase = createServerClient(config.url, config.publishableKey, {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (cookiesToSet) => {
          try {
            for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
          } catch {
            // Server Components cannot set cookies; proxy.ts refreshes them first.
          }
        },
      },
    });
    const { data, error } = await supabase.auth.getUser();
    if (error) return isAuthRetryableFetchError(error) || error.status === 429 || (error.status ?? 0) >= 500 || error.status === undefined
      ? "unavailable" : "unauthenticated";
    return data.user && !data.user.is_anonymous ? "authenticated" : "unauthenticated";
  } catch {
    return "unavailable";
  }
}

export async function requireApiAuth(): Promise<NextResponse | null> {
  const status = await getAuthStatus();
  if (status === "authenticated") return null;
  const unavailable = status === "unavailable";
  return NextResponse.json(
    unavailable
      ? { code: "AUTH_UNAVAILABLE", error: "Account access is temporarily unavailable. Try again later." }
      : { code: "AUTH_REQUIRED", error: "Log in to continue." },
    { status: unavailable ? 503 : 401, headers: { "Cache-Control": "private, no-store" } },
  );
}
