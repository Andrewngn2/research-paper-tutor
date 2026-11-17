import assert from "node:assert/strict";
import test, { describe, it } from "node:test";
import { generationRecoveryKey, generationRecoveryPrefix, shouldRetainPendingGeneration } from "../src/lib/workspace-recovery.ts";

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

test("a paper's generation-recovery prefix matches only that account's keys for that paper (T0079)", () => {
  const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const paper = "a".repeat(64);
  const prefix = generationRecoveryPrefix(owner, paper);
  assert.ok(generationRecoveryKey(owner, paper, "section-1-intro", "guide").startsWith(prefix));
  assert.ok(generationRecoveryKey(owner, paper, "section-2-methods", "questions").startsWith(prefix));
  assert.equal(generationRecoveryKey(owner, "b".repeat(64), "section-1-intro", "guide").startsWith(prefix), false);
  assert.equal(generationRecoveryKey(other, paper, "section-1-intro", "guide").startsWith(prefix), false);
});
