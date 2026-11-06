export const SPLIT_MIN = 30;
export const SPLIT_MAX = 70;
export const SPLIT_DEFAULT = 50;
export const SPLIT_STORAGE_KEY = "rpt.splitWidth";

/** Keeps the passage pane's width percentage in range; anything that isn't a finite number resets to the default. */
export function clampSplit(value: number): number {
  if (!Number.isFinite(value)) return SPLIT_DEFAULT;
  return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, value));
}

/** Reads a width saved in browser storage; a missing or unreadable value becomes the default. */
export function parseSplitWidth(stored: string | null): number {
  return clampSplit(stored ? Number(stored) : Number.NaN);
}
