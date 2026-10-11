import assert from "node:assert/strict";
import test from "node:test";
import { safeDashboardReturnTo } from "../src/lib/auth-return.ts";

test("post-login navigation permits only the local learning dashboard", () => {
  assert.equal(safeDashboardReturnTo("/dashboard"), "/dashboard");
  for (const destination of [undefined, "//outside.example", "https://outside.example/dashboard", "/dashboard/../login", "/dashboard?next=//outside.example", "/%2Foutside.example"]) {
    assert.equal(safeDashboardReturnTo(destination), null);
  }
});
