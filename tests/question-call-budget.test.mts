import assert from "node:assert/strict";
import test from "node:test";

import {
  QUESTION_CALL_TIMEOUT_MS, QUESTION_MAX_CALLS, QUESTION_RETRY_DELAYS_MS, QUESTION_SERVER_BUDGET_MS, QUESTIONS_MAX_DURATION_S,
  callWithRetries, createCallBudget,
} from "../src/lib/question-call-budget.ts";
import { GENERATION_TIMEOUT_MS } from "../src/lib/generation-deadline.ts";

function fakeClock() {
  let now = 0;
  return { now: () => now, sleep: async (ms: number) => { now += ms; }, advance: (ms: number) => { now += ms; } };
}

test("a generation makes at most 3 reserved calls across its first try and its repair (T0130)", async () => {
  const clock = fakeClock();
  const budget = createCallBudget({ maxCalls: QUESTION_MAX_CALLS, budgetMs: QUESTION_SERVER_BUDGET_MS, callMs: QUESTION_CALL_TIMEOUT_MS, now: clock.now });
  let calls = 0;
  const failing = async () => { calls += 1; clock.advance(1_000); return new Response(null, { status: 503 }); };

  const first = await callWithRetries(failing, budget, { delaysMs: QUESTION_RETRY_DELAYS_MS, sleep: clock.sleep });
  assert.equal(first?.status, 503);
  assert.equal(calls, 3, "the first try retries a 5xx twice");
  assert.equal(await callWithRetries(failing, budget, { delaysMs: QUESTION_RETRY_DELAYS_MS, sleep: clock.sleep }), null, "the repair has no calls left");
  assert.equal(calls, 3);
});

test("a repair uses what the first try left, and a success stops retrying", async () => {
  const clock = fakeClock();
  const budget = createCallBudget({ maxCalls: QUESTION_MAX_CALLS, budgetMs: QUESTION_SERVER_BUDGET_MS, callMs: QUESTION_CALL_TIMEOUT_MS, now: clock.now });
  const statuses = [200, 200];
  let calls = 0;
  const call = async () => { calls += 1; return new Response("{}", { status: statuses.shift() ?? 500 }); };
  assert.equal((await callWithRetries(call, budget, { delaysMs: QUESTION_RETRY_DELAYS_MS, sleep: clock.sleep }))?.status, 200);
  assert.equal((await callWithRetries(call, budget, { delaysMs: QUESTION_RETRY_DELAYS_MS, sleep: clock.sleep }))?.status, 200);
  assert.equal(calls, 2);
  assert.equal(budget.used, 2);
});

test("no retry starts unless a full call can finish before the deadline", async () => {
  const clock = fakeClock();
  const budget = createCallBudget({ maxCalls: QUESTION_MAX_CALLS, budgetMs: QUESTION_SERVER_BUDGET_MS, callMs: QUESTION_CALL_TIMEOUT_MS, now: clock.now });
  let calls = 0;
  // Each call hangs until its 45 s timeout and then fails.
  const slow = async () => { calls += 1; clock.advance(QUESTION_CALL_TIMEOUT_MS + 30_000); return new Response(null, { status: 504 }); };
  await callWithRetries(slow, budget, { delaysMs: QUESTION_RETRY_DELAYS_MS, sleep: clock.sleep });
  assert.equal(calls, 2, "a third 45 s call would end after the deadline, so it is not started");
  assert.ok(clock.now() <= QUESTION_SERVER_BUDGET_MS);
});

test("the server budget fits inside the route's maxDuration, and the client waits longer than the route", async () => {
  assert.ok(QUESTION_SERVER_BUDGET_MS < QUESTIONS_MAX_DURATION_S * 1000);
  const worstCase = QUESTION_MAX_CALLS * QUESTION_CALL_TIMEOUT_MS + QUESTION_RETRY_DELAYS_MS.reduce((sum, ms) => sum + ms, 0);
  assert.ok(worstCase <= QUESTION_SERVER_BUDGET_MS, `${worstCase} ms worst case`);
  assert.equal(GENERATION_TIMEOUT_MS.questions, QUESTIONS_MAX_DURATION_S * 1000 + 30_000);
  const { readFile } = await import("node:fs/promises");
  const route = await readFile("src/app/api/questions/route.ts", "utf8");
  assert.match(route, new RegExp(`export const maxDuration = ${QUESTIONS_MAX_DURATION_S};`), "the route's maxDuration matches the shared constant");
});
