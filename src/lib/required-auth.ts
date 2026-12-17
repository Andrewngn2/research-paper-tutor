import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { identityFromClaims, identityFromUser, type AuthIdentity } from "./auth-identity";
import { BETA_BLOCKED_BODY, betaAccessConfig, isBetaAllowed, resolveApiAccess } from "./beta-access";
import { authConfig } from "./supabase-auth";

/** "not_invited": signed in, but not on the invite-only beta allowlist (T0080). */
export type AuthStatus = "authenticated" | "not_invited" | "unauthenticated" | "unavailable";

/**
 * "claims" verifies the session JWT locally (no Auth request with asymmetric signing keys); "user" asks Supabase Auth,
 * so a revoked session is refused at once. Deletions use "user" (T0124).
 */
type Verification = "claims" | "user";

async function getAuthIdentity(verification: Verification): Promise<AuthIdentity> {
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
    return verification === "claims" ? identityFromClaims(await supabase.auth.getClaims()) : identityFromUser(await supabase.auth.getUser());
  } catch {
    return { status: "unavailable" };
  }
}

export async function getAuthStatus(): Promise<AuthStatus> {
  const identity = await getAuthIdentity("claims");
  if (identity.status === "authenticated" && !isBetaAllowed(identity.email, betaAccessConfig())) return "not_invited";
  return identity.status;
}

function apiUserFrom(identity: AuthIdentity): { userId: string } | { response: NextResponse } {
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

/** The signed-in, invited user for an API route, from verified JWT claims. */
export async function requireApiUser(): Promise<{ userId: string } | { response: NextResponse }> {
  return apiUserFrom(await getAuthIdentity("claims"));
}

/** As `requireApiUser`, but confirmed with Supabase Auth, so a revoked session cannot delete data. For DELETE handlers. */
export async function requireVerifiedApiUser(): Promise<{ userId: string } | { response: NextResponse }> {
  return apiUserFrom(await getAuthIdentity("user"));
}

export async function requireApiAuth(): Promise<NextResponse | null> {
  const identity = await requireApiUser();
  if ("userId" in identity) return null;
  return identity.response;
}
