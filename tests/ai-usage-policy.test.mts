import assert from "node:assert/strict";
import test from "node:test";

import {
  AiUsageLimitedError,
  AiUsageUnavailableError,
  callWithReservation,
  parseReservationResult,
  readAiUsageLimits,
} from "../src/lib/ai-usage-policy.ts";

const configured = {
  AI_ACCOUNT_MINUTE_LIMIT: "6",
  AI_ACCOUNT_DAY_LIMIT: "100",
  AI_PROJECT_MINUTE_LIMIT: "30",
  AI_PROJECT_DAY_LIMIT: "1000",
};

test("AI limits require explicit positive server-side values and support an emergency pause", () => {
  assert.deepEqual(readAiUsageLimits(configured), {
    accountMinute: 6, accountDay: 100, projectMinute: 30, projectDay: 1000,
  });
  assert.throws(() => readAiUsageLimits({ ...configured, AI_ACCOUNT_DAY_LIMIT: "0" }), AiUsageUnavailableError);
  assert.throws(() => readAiUsageLimits({ ...configured, AI_PROJECT_MINUTE_LIMIT: "1.5" }), AiUsageUnavailableError);
  assert.throws(() => readAiUsageLimits({ ...configured, AI_PROJECT_DAY_LIMIT: undefined }), AiUsageUnavailableError);
  assert.throws(() => readAiUsageLimits({ ...configured, AI_USAGE_PAUSED: "true" }), AiUsageUnavailableError);
});

test("reservation response accepts zero and rejects malformed database values", () => {
  assert.doesNotThrow(() => parseReservationResult(0));
  assert.throws(() => parseReservationResult(60), (error: unknown) =>
    error instanceof AiUsageLimitedError && error.retryAfterSeconds === 60);
  for (const value of [null, "0", -1, 1.2, 90_001, { retry: 60 }]) {
    assert.throws(() => parseReservationResult(value), AiUsageUnavailableError);
  }
});

test("a rejected or failed reservation never calls the provider", async () => {
  let providerCalls = 0;
  const provider = async () => { providerCalls += 1; return "ok"; };
  await assert.rejects(callWithReservation(async () => { throw new AiUsageLimitedError(30); }, provider), AiUsageLimitedError);
  await assert.rejects(callWithReservation(async () => { throw new AiUsageUnavailableError(); }, provider), AiUsageUnavailableError);
  assert.equal(providerCalls, 0);
  assert.equal(await callWithReservation(async () => {}, provider), "ok");
  assert.equal(providerCalls, 1);
});
