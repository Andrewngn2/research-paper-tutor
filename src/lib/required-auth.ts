import "server-only";

import { createServerClient } from "@supabase/ssr";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { BETA_BLOCKED_BODY, betaAccessConfig, isBetaAllowed, resolveApiAccess } from "./beta-access";
import { authConfig } from "./supabase-auth";

/** "not_invited": signed in, but not on the invite-only beta allowlist (T0080). */
export type AuthStatus = "authenticated" | "not_invited" | "unauthenticated" | "unavailable";

type AuthIdentity = { status: "authenticated"; userId: string; email: string | null } | { status: "unauthenticated" | "unavailable" };

async function getAuthIdentity(): Promise<AuthIdentity> {
  const config = authConfig();
  if (!config) return { status: "unavailable" };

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
    if (error) return { status: isAuthRetryableFetchError(error) || error.status === 429 || (error.status ?? 0) >= 500 || error.status === undefined
      ? "unavailable" : "unauthenticated" };
    return data.user && !data.user.is_anonymous
      ? { status: "authenticated", userId: data.user.id, email: data.user.email ?? null }
      : { status: "unauthenticated" };
  } catch {
    return { status: "unavailable" };
  }
}

export async function getAuthStatus(): Promise<AuthStatus> {
  const identity = await getAuthIdentity();
  if (identity.status === "authenticated" && !isBetaAllowed(identity.email, betaAccessConfig())) return "not_invited";
  return identity.status;
}

export async function requireApiUser(): Promise<{ userId: string } | { response: NextResponse }> {
  const identity = await getAuthIdentity();
  if (identity.status === "authenticated") {
    const access = resolveApiAccess(identity, betaAccessConfig());
    if ("userId" in access) return { userId: access.userId };
    return { response: NextResponse.json(BETA_BLOCKED_BODY, { status: access.status, headers: { "Cache-Control": "private, no-store" } }) };
  }
  const unavailable = identity.status === "unavailable";
  return { response: NextResponse.json(
    unavailable
      ? { code: "AUTH_UNAVAILABLE", error: "Account access is temporarily unavailable. Try again later." }
      : { code: "AUTH_REQUIRED", error: "Log in to continue." },
    { status: unavailable ? 503 : 401, headers: { "Cache-Control": "private, no-store" } },
  ) };
}

export async function requireApiAuth(): Promise<NextResponse | null> {
  const identity = await requireApiUser();
  if ("userId" in identity) return null;
  return identity.response;
}
