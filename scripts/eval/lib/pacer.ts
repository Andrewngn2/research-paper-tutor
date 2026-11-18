/**
 * Provider pacing and call budgets for live evaluation runs (T0048 measurements: on the free tier every embedding
 * batch item counts as one request against 100 requests per minute per project and model; generation is ~15 RPM).
 *
 * A {@link Pacer} admits units (embedding items or generation calls) through a sliding 60-second window and refuses
 * to exceed a run's budget: the caller stops cleanly, and the on-disk caches make the next run resume where it
 * stopped. The clock is injectable so tests never sleep.
 */

export type Clock = { now: () => number; sleep: (ms: number) => Promise<void> };

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export const WINDOW_MS = 60_000;

/** The run's budget would be exceeded; nothing was sent for the refused units. */
export class BudgetExhaustedError extends Error {
  readonly label: string;
  readonly used: number;
  readonly budget: number;

  constructor(label: string, used: number, budget: number) {
    super(`${label} budget reached: ${used} of ${budget} used. Re-run (cached results are reused) or raise the budget.`);
    this.name = "BudgetExhaustedError";
    this.label = label;
    this.used = used;
    this.budget = budget;
  }
}

/** The provider rate-limited the run after one wait; stop and resume later. */
export class RateLimitStopError extends Error {
  constructor(label: string, retryAfterMs: number) {
    super(`${label}: the provider rate-limited the run twice (asked to wait ${Math.round(retryAfterMs / 1000)} s). Stop; re-run later, cached results are reused.`);
    this.name = "RateLimitStopError";
  }
}

export type PacerOptions = { label: string; perMinute: number; budget: number; clock?: Clock };

export class Pacer {
  readonly label: string;
  readonly perMinute: number;
  readonly budget: number;
  #used = 0;
  #waitedMs = 0;
  readonly #clock: Clock;
  readonly #window: Array<{ at: number; units: number }> = [];

  constructor(options: PacerOptions) {
    if (!Number.isInteger(options.perMinute) || options.perMinute < 1) throw new RangeError("perMinute must be a positive integer.");
    if (!Number.isInteger(options.budget) || options.budget < 0) throw new RangeError("budget must be a non-negative integer.");
    this.label = options.label;
    this.perMinute = options.perMinute;
    this.budget = options.budget;
    this.#clock = options.clock ?? systemClock;
  }

  get used(): number {
    return this.#used;
  }

  /** Milliseconds spent waiting for the window. */
  get waitedMs(): number {
    return this.#waitedMs;
  }

  /** Whether `units` more fit in the budget. */
  fits(units: number): boolean {
    return this.#used + units <= this.budget;
  }

  /**
   * Waits until `units` fit in the current 60-second window, then records them. Throws {@link BudgetExhaustedError}
   * first, without waiting, when they would exceed the budget.
   */
  async acquire(units: number): Promise<void> {
    if (!Number.isInteger(units) || units < 1) throw new RangeError("units must be a positive integer.");
    if (units > this.perMinute) throw new RangeError(`${units} units exceed the ${this.perMinute}/min pace; send smaller batches.`);
    if (!this.fits(units)) throw new BudgetExhaustedError(this.label, this.#used, this.budget);
    for (;;) {
      const now = this.#clock.now();
      while (this.#window.length > 0 && this.#window[0].at <= now - WINDOW_MS) this.#window.shift();
      const inWindow = this.#window.reduce((sum, entry) => sum + entry.units, 0);
      if (inWindow + units <= this.perMinute) {
        this.#window.push({ at: now, units });
        this.#used += units;
        return;
      }
      const wait = this.#window[0].at + WINDOW_MS - now;
      this.#waitedMs += wait;
      await this.#clock.sleep(wait);
    }
  }

  /** Waits after a provider 429 (counted as waiting, not as usage). */
  async pause(ms: number): Promise<void> {
    this.#waitedMs += ms;
    await this.#clock.sleep(ms);
  }
}

export type PaceEstimate = { units: number; calls: number; minutes: number };

/**
 * Calls and wall time for `units` at `perMinute` in batches of `batchSize`: the first window's units go at once, so
 * the time is the number of full windows after it.
 */
export function estimatePace(units: number, perMinute: number, batchSize: number): PaceEstimate {
  if (units === 0) return { units, calls: 0, minutes: 0 };
  return { units, calls: Math.ceil(units / Math.min(batchSize, perMinute)), minutes: Math.ceil(units / perMinute) - 1 };
}
