import assert from "node:assert/strict";
import test from "node:test";

import {
  AiUsageLimitedError,
  AiUsageUnavailableError,
  DailyUsageSchema,
  callWithReservation,
  nextPacificMidnight,
  pacificDayStart,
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

test("nextPacificMidnight handles standard time, the fall-back boundary and the 25-hour day", () => {
  assert.equal(nextPacificMidnight(new Date("2026-11-05T20:00:00Z")).toISOString(), "2026-11-06T08:00:00.000Z");
  assert.equal(nextPacificMidnight(new Date("2026-10-31T20:00:00Z")).toISOString(), "2026-11-01T07:00:00.000Z");
  assert.equal(nextPacificMidnight(new Date("2026-11-01T12:00:00Z")).toISOString(), "2026-11-02T08:00:00.000Z");
});

test("pacificDayStart returns the UTC instant of today's Pacific midnight, including the 25-hour day", () => {
  assert.equal(pacificDayStart(new Date("2026-11-01T12:00:00Z")).toISOString(), "2026-11-01T07:00:00.000Z");
  assert.equal(pacificDayStart(new Date("2026-11-05T20:00:00Z")).toISOString(), "2026-11-05T08:00:00.000Z");
});

test("DailyUsageSchema accepts a valid reading and rejects negative remaining", () => {
  const valid = { used: 8, limit: 40, remaining: 32, resetsAt: "2026-11-06T08:00:00.000Z" };
  assert.deepEqual(DailyUsageSchema.parse(valid), valid);
  assert.equal(DailyUsageSchema.safeParse({ ...valid, remaining: -1 }).success, false);
});
