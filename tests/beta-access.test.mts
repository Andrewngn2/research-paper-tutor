import assert from "node:assert/strict";
import test from "node:test";
import { BETA_BLOCKED_BODY, betaAccessConfig, betaFeedbackUrl, isBetaAllowed, parseBetaAllowlist, resolveApiAccess } from "../src/lib/beta-access.ts";

const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const deployed = (allowlist: string | undefined) => ({ allowlist, deployed: true });
const local = (allowlist: string | undefined) => ({ allowlist, deployed: false });

test("parses a comma-separated allowlist case-insensitively, ignoring spaces and empty entries", () => {
  assert.deepEqual([...(parseBetaAllowlist(" Ada@Example.com, ,bob@example.org ,") ?? [])].sort(), ["ada@example.com", "bob@example.org"]);
  assert.equal(parseBetaAllowlist(undefined), null);
  assert.equal(parseBetaAllowlist("  , "), null);
});

test("a listed email is allowed, in any letter case", () => {
  assert.equal(isBetaAllowed("ADA@example.com", deployed("ada@example.com,bob@example.org")), true);
});

test("an unlisted or missing email is blocked", () => {
  assert.equal(isBetaAllowed("eve@example.com", deployed("ada@example.com")), false);
  assert.equal(isBetaAllowed(null, deployed("ada@example.com")), false);
  assert.equal(isBetaAllowed("", local("ada@example.com")), false);
});

test("an unset allowlist fails closed on a deployment and stays open locally", () => {
  assert.equal(isBetaAllowed("ada@example.com", deployed(undefined)), false);
  assert.equal(isBetaAllowed("ada@example.com", deployed(" ")), false);
  assert.equal(isBetaAllowed("ada@example.com", local(undefined)), true);
});

test("any Vercel production or preview deployment counts as deployed; local and Vercel development do not", () => {
  assert.equal(betaAccessConfig({ VERCEL_ENV: "production", BETA_ALLOWED_EMAILS: "a@b.co" }).deployed, true);
  assert.equal(betaAccessConfig({ VERCEL_ENV: "preview" }).deployed, true);
  assert.equal(betaAccessConfig({ VERCEL_ENV: "development" }).deployed, false);
  assert.equal(betaAccessConfig({ NODE_ENV: "production" }).deployed, false);
  assert.equal(betaAccessConfig({ BETA_ALLOWED_EMAILS: "a@b.co" }).allowlist, "a@b.co");
});

test("route gate: an allowed account passes with its user ID", () => {
  assert.deepEqual(resolveApiAccess({ userId, email: "ada@example.com" }, deployed("ada@example.com")), { userId });
});

test("route gate: a blocked account gets 403 with the invite-only body", () => {
  assert.deepEqual(resolveApiAccess({ userId, email: "eve@example.com" }, deployed("ada@example.com")), { status: 403, body: BETA_BLOCKED_BODY });
  assert.equal(BETA_BLOCKED_BODY.code, "BETA_INVITE_REQUIRED");
});

test("route gate: an unset allowlist in production blocks every account", () => {
  assert.deepEqual(resolveApiAccess({ userId, email: "ada@example.com" }, deployed(undefined)), { status: 403, body: BETA_BLOCKED_BODY });
});

test("the feedback link accepts only an absolute https URL", () => {
  assert.equal(betaFeedbackUrl("https://forms.example.com/beta"), "https://forms.example.com/beta");
  assert.equal(betaFeedbackUrl("  https://forms.example.com/beta?x=1  "), "https://forms.example.com/beta?x=1");
  assert.equal(betaFeedbackUrl("http://forms.example.com/beta"), null);
  assert.equal(betaFeedbackUrl("javascript:alert(1)"), null);
  assert.equal(betaFeedbackUrl("mailto:someone@example.com"), null);
  assert.equal(betaFeedbackUrl(""), null);
  assert.equal(betaFeedbackUrl(undefined), null);
});
