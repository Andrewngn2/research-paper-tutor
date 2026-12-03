import { isAuthRetryableFetchError, type AuthError } from "@supabase/supabase-js";
import { z } from "zod";

/** Who is calling, decided from a Supabase Auth result. Shared by the claims path and the getUser path (T0124). */
export type AuthIdentity = { status: "authenticated"; userId: string; email: string | null } | { status: "unauthenticated" | "unavailable" };

/** The part of `auth.getClaims()`'s result this module reads. */
export type ClaimsResult = { data: { claims: unknown } | null; error: AuthError | null };
/** The part of `auth.getUser()`'s result this module reads. */
export type UserResult = { data: { user: { id: string; email?: string; is_anonymous?: boolean } | null }; error: AuthError | null };

const ClaimsSchema = z.object({
  sub: z.string().uuid(),
  email: z.string().optional(),
  is_anonymous: z.boolean().optional(),
});

/** An Auth service that cannot answer (network, rate limit, 5xx) is "unavailable"; a rejected token is "unauthenticated". */
function identityFromError(error: AuthError): AuthIdentity {
  const unavailable = isAuthRetryableFetchError(error) || error.status === 429 || (error.status ?? 0) >= 500 || error.status === undefined;
  return { status: unavailable ? "unavailable" : "unauthenticated" };
}

function authenticated(userId: string, email: string | undefined, anonymous: boolean | undefined): AuthIdentity {
  return anonymous ? { status: "unauthenticated" } : { status: "authenticated", userId, email: email || null };
}

/**
 * The identity from verified JWT claims. With asymmetric signing keys, `getClaims()` checks the signature locally against
 * the project's cached key set, so no Auth request is made. A revoked session stays valid until its JWT expires.
 */
export function identityFromClaims(result: ClaimsResult): AuthIdentity {
  if (result.error) return identityFromError(result.error);
  const claims = ClaimsSchema.safeParse(result.data?.claims);
  if (!claims.success) return { status: "unauthenticated" };
  return authenticated(claims.data.sub, claims.data.email, claims.data.is_anonymous);
}

/** The identity from `getUser()`, which asks Supabase Auth on every call, so a revoked session is refused at once. */
export function identityFromUser(result: UserResult): AuthIdentity {
  if (result.error) return identityFromError(result.error);
  const user = result.data.user;
  return user ? authenticated(user.id, user.email, user.is_anonymous) : { status: "unauthenticated" };
}
