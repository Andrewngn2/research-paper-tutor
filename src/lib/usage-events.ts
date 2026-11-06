export const AI_USAGE_EVENT = "ai-usage-changed";

/** Tells the usage meter that an AI request just settled, so it should re-read the daily allowance. */
export function notifyAiUsageChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(AI_USAGE_EVENT));
}
