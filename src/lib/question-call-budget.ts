/**
 * T0130: one budget of reserved Gemini calls per checkpoint-question generation, shared by its first try and its
 * repair round. Before, each round retried a 5xx up to three times, so one generation could reserve six calls and run
 * past the route's `maxDuration`, spending a learner's allowance on a request that then timed out.
 */

/** `/api/questions` `maxDuration`, in seconds. The route file must state it literally; a test checks they match. */
export const QUESTIONS_MAX_DURATION_S = 180;
/** Each provider call's timeout. */
export const QUESTION_CALL_TIMEOUT_MS = 45_000;
/** Pauses before the second and third call after a 5xx. */
export const QUESTION_RETRY_DELAYS_MS: readonly number[] = [800, 1_600];
/** Reserved calls per generation, first try and repair together. */
export const QUESTION_MAX_CALLS = 3;
/** Time left at the end of the route for saving the result. */
const SAVE_MARGIN_MS = 15_000;
/** No call starts unless it can end within this many ms of the generation's start. */
export const QUESTION_SERVER_BUDGET_MS = QUESTIONS_MAX_DURATION_S * 1000 - SAVE_MARGIN_MS;

export type CallBudget = {
  /** Takes one call from the budget, or false when none is left or a full call would end after the deadline. */
  tryStart(): boolean;
  readonly used: number;
};

export function createCallBudget(options: { maxCalls: number; budgetMs: number; callMs: number; now?: () => number }): CallBudget {
  const now = options.now ?? Date.now;
  const deadline = now() + options.budgetMs;
  let used = 0;
  return {
    tryStart() {
      if (used >= options.maxCalls || now() + options.callMs > deadline) return false;
      used += 1;
      return true;
    },
    get used() { return used; },
  };
}

/**
 * Makes `call` (one reserved provider call) and retries a 5xx after each delay while the budget allows. Returns the
 * last response, or null when the budget allowed no call at all.
 */
export async function callWithRetries(
  call: () => Promise<Response>,
  budget: CallBudget,
  options: { delaysMs: readonly number[]; sleep?: (ms: number) => Promise<void> },
): Promise<Response | null> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let response: Response | null = null;
  for (let attempt = 0; attempt <= options.delaysMs.length; attempt += 1) {
    if (attempt > 0) await sleep(options.delaysMs[attempt - 1]);
    if (!budget.tryStart()) break;
    response = await call();
    if (response.status < 500) break;
  }
  return response;
}
