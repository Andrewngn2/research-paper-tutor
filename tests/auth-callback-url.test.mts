import assert from "node:assert/strict";
import test from "node:test";
import { authCallbackOrigin, authCallbackPaths } from "../src/lib/auth-callback-url.ts";

test("local confirmation returns to the host that received its cookie", () => {
  const origin = authCallbackOrigin("http://localhost:3000/auth/confirm", "127.0.0.1:3000");
  assert.equal(new URL("/dashboard", origin).href, "http://127.0.0.1:3000/dashboard");
});

test("confirmation ignores unrelated host headers", () => {
  const local = authCallbackOrigin("http://localhost:3000/auth/confirm", "attacker.example");
  const deployed = authCallbackOrigin("https://research.example/auth/confirm", "attacker.example");
  assert.equal(local.origin, "http://localhost:3000");
  assert.equal(deployed.origin, "https://research.example");
});

test("only the recovery flow can open the reset-password callback", () => {
  assert.deepEqual(authCallbackPaths("recovery"), {
    destination: "/login?mode=reset&ready=1",
    failure: "/login?mode=reset&error=link",
  });
  assert.deepEqual(authCallbackPaths("/reset-password"), authCallbackPaths(null));
  assert.deepEqual(authCallbackPaths("../dashboard"), authCallbackPaths(null));
});
