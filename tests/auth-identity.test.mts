import assert from "node:assert/strict";
import test from "node:test";

import { AuthApiError, AuthInvalidJwtError, AuthRetryableFetchError, AuthSessionMissingError } from "@supabase/supabase-js";
import { identityFromClaims, identityFromUser } from "../src/lib/auth-identity.ts";

const userId = "7b0f0c4e-3c1a-4a77-9a55-0d3f3c4b5a61";

test("verified claims give the user id and email without an Auth request (T0124)", () => {
  assert.deepEqual(
    identityFromClaims({ data: { claims: { sub: userId, email: "learner@example.com", is_anonymous: false, role: "authenticated" } }, error: null }),
    { status: "authenticated", userId, email: "learner@example.com" },
  );
  assert.deepEqual(
    identityFromClaims({ data: { claims: { sub: userId } }, error: null }),
    { status: "authenticated", userId, email: null },
  );
  assert.deepEqual(
    identityFromClaims({ data: { claims: { sub: userId, email: "" } }, error: null }),
    { status: "authenticated", userId, email: null },
  );
});

test("anonymous, missing or malformed claims are unauthenticated", () => {
  assert.deepEqual(identityFromClaims({ data: { claims: { sub: userId, is_anonymous: true } }, error: null }), { status: "unauthenticated" });
  assert.deepEqual(identityFromClaims({ data: null, error: null }), { status: "unauthenticated" });
  assert.deepEqual(identityFromClaims({ data: { claims: { sub: "not-a-uuid" } }, error: null }), { status: "unauthenticated" });
  assert.deepEqual(identityFromClaims({ data: { claims: {} }, error: null }), { status: "unauthenticated" });
});

test("an invalid or expired token is unauthenticated, an unreachable Auth or key set is unavailable", () => {
  assert.deepEqual(identityFromClaims({ data: null, error: new AuthInvalidJwtError("Invalid JWT signature") }), { status: "unauthenticated" });
  assert.deepEqual(identityFromClaims({ data: null, error: new AuthSessionMissingError() }), { status: "unauthenticated" });
  assert.deepEqual(identityFromClaims({ data: null, error: new AuthApiError("Invalid token", 403, "bad_jwt") }), { status: "unauthenticated" });
  assert.deepEqual(identityFromClaims({ data: null, error: new AuthRetryableFetchError("fetch failed", 0) }), { status: "unavailable" });
  assert.deepEqual(identityFromClaims({ data: null, error: new AuthApiError("Too many requests", 429, "over_request_rate_limit") }), { status: "unavailable" });
  assert.deepEqual(identityFromClaims({ data: null, error: new AuthApiError("Server error", 503, "unexpected_failure") }), { status: "unavailable" });
});

test("the getUser path, kept for deletions, maps results as before", () => {
  assert.deepEqual(
    identityFromUser({ data: { user: { id: userId, email: "learner@example.com", is_anonymous: false } }, error: null }),
    { status: "authenticated", userId, email: "learner@example.com" },
  );
  assert.deepEqual(identityFromUser({ data: { user: { id: userId, is_anonymous: true } }, error: null }), { status: "unauthenticated" });
  assert.deepEqual(identityFromUser({ data: { user: null }, error: null }), { status: "unauthenticated" });
  assert.deepEqual(identityFromUser({ data: { user: null }, error: new AuthApiError("User not found", 404, "user_not_found") }), { status: "unauthenticated" });
  assert.deepEqual(identityFromUser({ data: { user: null }, error: new AuthRetryableFetchError("fetch failed", 0) }), { status: "unavailable" });
});

test("every API DELETE handler confirms the session with Supabase Auth (T0124)", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const routes = (await readdir("src/app/api", { recursive: true })).filter((path) => path.endsWith("route.ts"));
  const deleting: string[] = [];
  for (const route of routes) {
    const source = await readFile(`src/app/api/${route}`, "utf8");
    const start = source.indexOf("export async function DELETE");
    if (start === -1) continue;
    deleting.push(route);
    const next = source.indexOf("export async function", start + 1);
    const body = source.slice(start, next === -1 ? undefined : next);
    assert.match(body, /requireVerifiedApiUser\(\)/, `${route} DELETE must use requireVerifiedApiUser`);
    assert.doesNotMatch(body, /requireApiUser\(\)|requireApiAuth\(\)/, `${route} DELETE must not use the claims-only check`);
  }
  assert.equal(deleting.length, 5, `expected the five known DELETE routes, found ${deleting.join(", ")}`);
});
