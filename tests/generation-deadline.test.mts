import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classifyGenerationFailure, generationRequestSignal, GENERATION_TIMEOUT_MS } from "../src/lib/generation-deadline.ts";

/** A request that never answers but rejects with the signal's reason when it aborts, like `fetch`. */
function hungRequest(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
}

async function failureOf(request: Promise<unknown>): Promise<unknown> {
  try {
    await request;
  } catch (error: unknown) {
    return error;
  }
  assert.fail("the request should have failed");
}

test("Stop aborts the request and is classified as stopped, with no error message", async () => {
  const stop = new AbortController();
  const signals = generationRequestSignal(stop.signal, 60_000);
  const pending = hungRequest(signals.signal);
  stop.abort();
  const error = await failureOf(pending);
  assert.equal(error instanceof Error && error.name, "AbortError");
  assert.equal(signals.deadline.aborted, false);
  assert.deepEqual(classifyGenerationFailure(error, { stop: stop.signal, deadline: signals.deadline }, "guide", "fallback"), { kind: "stopped" });
});

test("the deadline aborts a hung request with a TimeoutError and shows the took-too-long error", async () => {
  const stop = new AbortController();
  const signals = generationRequestSignal(stop.signal, 20);
  const error = await failureOf(hungRequest(signals.signal));
  assert.equal(error instanceof Error && error.name, "TimeoutError");
  assert.equal(stop.signal.aborted, false);
  const failure = classifyGenerationFailure(error, { stop: stop.signal, deadline: signals.deadline }, "questions", "fallback");
  assert.equal(failure.kind, "error");
  assert.match(failure.kind === "error" ? failure.message : "", /took too long.*Retry/);
});

test("a lesson timeout names the lesson", () => {
  const timeout = new DOMException("The operation timed out.", "TimeoutError");
  const failure = classifyGenerationFailure(timeout, { stop: new AbortController().signal, deadline: AbortSignal.abort(timeout) }, "guide", "fallback");
  assert.match(failure.kind === "error" ? failure.message : "", /^Preparing the lesson took too long/);
});

test("a Stop pressed after the deadline still counts as stopped", () => {
  const stop = new AbortController();
  stop.abort();
  const deadline = AbortSignal.abort(new DOMException("The operation timed out.", "TimeoutError"));
  assert.deepEqual(classifyGenerationFailure(deadline.reason, { stop: stop.signal, deadline }, "guide", "fallback"), { kind: "stopped" });
});

test("a normal error keeps its own message, and a non-Error uses the fallback", () => {
  const signals = { stop: new AbortController().signal, deadline: new AbortController().signal };
  assert.deepEqual(classifyGenerationFailure(new Error("Daily AI limit reached."), signals, "guide", "fallback"), { kind: "error", message: "Daily AI limit reached." });
  assert.deepEqual(classifyGenerationFailure("nope", signals, "questions", "Generation could not finish."), { kind: "error", message: "Generation could not finish." });
});

function routeMaxDurationMs(route: string): number {
  const source = readFileSync(new URL(`../src/app/api/${route}/route.ts`, import.meta.url), "utf8");
  const seconds = /export const maxDuration = (\d+);/.exec(source)?.[1];
  assert.ok(seconds, `${route} declares maxDuration`);
  return Number(seconds) * 1000;
}

test("each client deadline outlasts its route's maxDuration by at least 20 s", () => {
  assert.ok(GENERATION_TIMEOUT_MS.guide >= routeMaxDurationMs("guides") + 20_000);
  assert.ok(GENERATION_TIMEOUT_MS.questions >= routeMaxDurationMs("questions") + 20_000);
});

test("a stopped request says what happens to the call and how to get the result (T0111, F153)", async () => {
  const { stoppedMessage } = await import("../src/lib/generation-deadline.ts");
  for (const kind of ["guide", "questions"] as const) {
    for (const regenerate of [false, true]) {
      const message = stoppedMessage(kind, regenerate);
      assert.match(message, /may still finish/);
      assert.match(message, /already counts? toward today's AI allowance/);
    }
    // A first request keeps its request ID, so the same button opens the finished result for free.
    assert.match(stoppedMessage(kind, false), /without using another/);
    // A new version always gets a new request ID: pressing the button again would make another call.
    assert.doesNotMatch(stoppedMessage(kind, true), /without using another/);
    assert.match(stoppedMessage(kind, true), /saved versions/);
  }
  assert.match(stoppedMessage("guide", false), /^Lesson stopped\. .*Prepare lesson/);
  assert.match(stoppedMessage("questions", false), /^Questions stopped\./);
  assert.match(stoppedMessage("guide", true), /^New lesson version stopped\./);
  assert.match(stoppedMessage("questions", true), /^New checkpoint version stopped\./);
});
