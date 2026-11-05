import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shouldRetainPendingGeneration } from "../src/lib/workspace-recovery.ts";

describe("pending generation retention after a failed response", () => {
  it("keeps the request when a saved result can still be recovered or the request may still finish", () => {
    assert.equal(shouldRetainPendingGeneration({ code: "GENERATION_SAVE_FAILED", hasRecoveryToken: true }), true);
    assert.equal(shouldRetainPendingGeneration({ code: "GENERATION_IN_PROGRESS", hasRecoveryToken: false }), true);
    assert.equal(shouldRetainPendingGeneration({ code: "GENERATION_INTERRUPTED", hasRecoveryToken: false }), true);
  });

  it("drops the request once the server has recorded it as failed, so a retry starts a new attempt", () => {
    for (const code of ["GENERATION_FAILED", "AI_USAGE_LIMIT_REACHED", "AI_USAGE_UNAVAILABLE", "PROVIDER_UNAVAILABLE", "INVALID_GENERATION_REQUEST", undefined]) {
      assert.equal(shouldRetainPendingGeneration({ code, hasRecoveryToken: false }), false, String(code));
    }
  });
});
