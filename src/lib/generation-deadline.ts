/**
 * T0098: the client side of a lesson or question request can be stopped by the learner or end at a deadline.
 * This module builds that request's signal and decides what an aborted or failed request shows.
 */
import { QUESTIONS_MAX_DURATION_S } from "./question-call-budget.ts";

export type GenerationKind = "guide" | "questions";

/**
 * How long the browser waits for a lesson or question request before giving up. Each value is the route's
 * `maxDuration` (120 s for /api/guides, `QUESTIONS_MAX_DURATION_S` for /api/questions), the hard cap after which the
 * platform ends the function, plus 30 s for the network, a cold start and the save. That cap covers the server's worst
 * case inside `src/lib/gemini.ts`: a lesson makes at most two 45 s provider calls (90 s); questions make at most
 * three 45 s calls (`QUESTION_MAX_CALLS`) across the first try and the repair together, and none starts unless it can
 * finish before the route's cap (T0130, `question-call-budget.ts`).
 */
export const GENERATION_TIMEOUT_MS: Readonly<Record<GenerationKind, number>> = { guide: 150_000, questions: QUESTIONS_MAX_DURATION_S * 1000 + 30_000 };

const TIMED_OUT_MESSAGE: Readonly<Record<GenerationKind, string>> = {
  guide: "Preparing the lesson took too long, so it was stopped. Retry to try again; if it finished in the meantime, Retry opens it.",
  questions: "Writing the questions took too long, so it was stopped. Retry to try again; if they finished in the meantime, Retry opens them.",
};

/**
 * What a stopped request says (T0111, F153). Stop only ends the browser's wait: the server keeps going and the call
 * already counts. A first request keeps its pending request ID, so its button opens a finished result without another
 * call. A new version always gets a fresh request ID, so pressing that button again would make another call; the
 * finished version is saved and shows in the saved-version list when the unit is opened again.
 */
export function stoppedMessage(kind: GenerationKind, regenerate: boolean): string {
  const cost = "already counts toward today's AI allowance";
  if (regenerate) {
    const what = kind === "guide" ? "lesson" : "checkpoint";
    return `New ${what} version stopped. It may still finish in the background and ${cost}. Once it finishes, it appears in your saved versions when you reopen this unit.`;
  }
  return kind === "guide"
    ? `Lesson stopped. It may still finish in the background and ${cost}. Choose Prepare lesson again to open it without using another call.`
    : `Questions stopped. They may still finish in the background; the request ${cost}. Start them again to open them without using another call.`;
}

export type GenerationRequestSignal = {
  /** Pass this to `fetch`: it aborts when the learner stops or the deadline passes, whichever comes first. */
  signal: AbortSignal;
  /** Aborts with the deadline's `TimeoutError` once `timeoutMs` has passed. */
  deadline: AbortSignal;
};

/** Combines the learner's Stop signal with a deadline. `AbortSignal.any` and `AbortSignal.timeout` are Baseline. */
export function generationRequestSignal(stop: AbortSignal, timeoutMs: number): GenerationRequestSignal {
  const deadline = AbortSignal.timeout(timeoutMs);
  return { signal: AbortSignal.any([stop, deadline]), deadline };
}

export type GenerationFailure = { kind: "stopped" } | { kind: "error"; message: string };

/**
 * What a failed request shows. A Stop shows nothing (the caller announces "stopped"); a deadline shows the
 * "took too long" error with Retry; anything else shows its own message, or `fallback` for a non-Error.
 * The decision reads which signal aborted, not just the error's name, so a stop is never shown as an error.
 */
export function classifyGenerationFailure(
  error: unknown,
  signals: { stop: AbortSignal; deadline: AbortSignal },
  kind: GenerationKind,
  fallback: string,
): GenerationFailure {
  if (signals.stop.aborted) return { kind: "stopped" };
  if (signals.deadline.aborted || (error instanceof Error && error.name === "TimeoutError")) return { kind: "error", message: TIMED_OUT_MESSAGE[kind] };
  return { kind: "error", message: error instanceof Error ? error.message : fallback };
}
