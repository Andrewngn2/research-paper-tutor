/**
 * Status polling for the research workspace (T0053): the plan's cadence (§5.4: every 2 s, every 5 s after 30 s),
 * abortable, with an injectable clock so the loop is testable without real timers.
 */
import { pollDelayMs } from "./ingestion-view.ts";

export type PollClock = { now(): number; sleep(ms: number, signal: AbortSignal): Promise<void> };

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/** Waits `ms`, or rejects with an `AbortError` as soon as `signal` aborts. */
export function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(abortError());
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export const REAL_CLOCK: PollClock = { now: () => Date.now(), sleep: wait };

export type PollOptions<T> = {
  poll: (signal: AbortSignal) => Promise<T>;
  /** Stop with this value. */
  isDone: (value: T) => boolean;
  /** Every successful result, done or not. */
  onValue?: (value: T) => void;
  /** Whether a failed poll is retried (at the slow delay); false rethrows it. Abort errors always rethrow. */
  retryOnError?: (error: unknown) => boolean;
  onError?: (error: unknown) => void;
  signal: AbortSignal;
  /** Poll at once instead of waiting the first delay. */
  immediate?: boolean;
  /** Give up after this long; the result is then `null`. */
  limitMs?: number;
  clock?: PollClock;
};

/**
 * Polls until `isDone`, the time limit, or an abort (which rejects with an `AbortError`). Delays follow
 * {@link pollDelayMs} from the moment polling started; a failed poll waits the slow delay.
 */
export async function pollUntil<T>(options: PollOptions<T>): Promise<T | null> {
  const clock = options.clock ?? REAL_CLOCK;
  const started = clock.now();
  let lastFailed = false;
  let first = true;
  while (options.limitMs === undefined || clock.now() - started < options.limitMs) {
    if (!first || !options.immediate) await clock.sleep(pollDelayMs(clock.now() - started, lastFailed), options.signal);
    first = false;
    if (options.signal.aborted) throw abortError();
    let value: T;
    try {
      value = await options.poll(options.signal);
    } catch (error: unknown) {
      if (isAbortError(error) || !(options.retryOnError?.(error) ?? true)) throw error;
      lastFailed = true;
      options.onError?.(error);
      continue;
    }
    lastFailed = false;
    options.onValue?.(value);
    if (options.isDone(value)) return value;
  }
  return null;
}
