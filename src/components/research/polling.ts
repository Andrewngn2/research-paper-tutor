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

/** How long an import's status is polled before the page asks the learner to check again (T0131). */
export const INGESTION_POLL_LIMIT_MS = 15 * 60_000;

/** Whether the page is hidden, and a wait for it to be shown again (T0131): a hidden tab makes no polls. */
export type PollVisibility = { hidden(): boolean; whenVisible(signal: AbortSignal): Promise<void> };

/** The browser tab's visibility. */
export const DOCUMENT_VISIBILITY: PollVisibility = {
  hidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
  whenVisible: (signal) => new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    function onChange() {
      if (document.visibilityState === "hidden") return;
      cleanup();
      resolve();
    }
    function onAbort() {
      cleanup();
      reject(abortError());
    }
    function cleanup() {
      document.removeEventListener("visibilitychange", onChange);
      signal.removeEventListener("abort", onAbort);
    }
    document.addEventListener("visibilitychange", onChange);
    signal.addEventListener("abort", onAbort, { once: true });
  }),
};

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
  /** When given, no poll runs while the page is hidden; the next one runs as soon as it is shown again. */
  visibility?: PollVisibility;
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
    if (options.visibility?.hidden()) await options.visibility.whenVisible(options.signal);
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
