import assert from "node:assert/strict";
import test from "node:test";
import { authErrorMessage, validateAuthInput } from "../src/lib/auth-feedback.ts";

test("account input rejects missing and malformed credentials before a request", () => {
  assert.match(validateAuthInput("", "password") ?? "", /email and password/);
  assert.match(validateAuthInput("reader@example.com", "") ?? "", /email and password/);
  assert.match(validateAuthInput("not-an-email", "password") ?? "", /valid email/);
  assert.equal(validateAuthInput(" reader@example.com ", "password"), null);
});

test("auth failures provide actionable, safe messages without raw provider details", () => {
  assert.match(authErrorMessage("login", { code: "invalid_credentials" }), /incorrect/);
  assert.match(authErrorMessage("login", { code: "email_not_confirmed" }), /Confirm your email/);
  assert.match(authErrorMessage("signup", { code: "weak_password" }), /stronger password/);
  assert.match(authErrorMessage("signup", { code: "over_email_send_rate_limit" }), /Wait a little/);
  const unknown = authErrorMessage("signup", { code: "secret-provider-detail" });
  assert.doesNotMatch(unknown, /secret-provider-detail/);
});
