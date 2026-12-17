import { z } from "zod";

export type AiUsageLimits = {
  accountMinute: number;
  accountDay: number;
  projectMinute: number;
  projectDay: number;
};

export class AiUsageUnavailableError extends Error {
  constructor() {
    super("AI usage controls are unavailable.");
    this.name = "AiUsageUnavailableError";
  }
}

export class AiUsageLimitedError extends Error {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super("AI usage limit reached.");
    this.name = "AiUsageLimitedError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function positiveInteger(value: string | undefined, maximum: number): number {
  const parsed = Number(value);
  if (!value || !Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new AiUsageUnavailableError();
  }
  return parsed;
}

/**
 * Built-in limits for a local install on the Gemini free tier (T0142). Each `AI_*_LIMIT` variable overrides one value.
 */
export const DEFAULT_AI_USAGE_LIMITS: Readonly<AiUsageLimits> = Object.freeze({
  accountMinute: 5,
  accountDay: 60,
  projectMinute: 10,
  projectDay: 450,
});

function limitOrDefault(value: string | undefined, fallback: number, maximum: number): number {
  return value === undefined || value.trim() === "" ? fallback : positiveInteger(value.trim(), maximum);
}

/**
 * The generation limits, from `AI_*_LIMIT` or {@link DEFAULT_AI_USAGE_LIMITS} when unset. A set value that is not a
 * positive integer in range, or `AI_USAGE_PAUSED=true`, throws {@link AiUsageUnavailableError}.
 */
export function readAiUsageLimits(environment: Record<string, string | undefined>): AiUsageLimits {
  if (environment.AI_USAGE_PAUSED === "true") throw new AiUsageUnavailableError();
  return {
    accountMinute: limitOrDefault(environment.AI_ACCOUNT_MINUTE_LIMIT, DEFAULT_AI_USAGE_LIMITS.accountMinute, 10_000),
    accountDay: limitOrDefault(environment.AI_ACCOUNT_DAY_LIMIT, DEFAULT_AI_USAGE_LIMITS.accountDay, 1_000_000),
    projectMinute: limitOrDefault(environment.AI_PROJECT_MINUTE_LIMIT, DEFAULT_AI_USAGE_LIMITS.projectMinute, 10_000),
    projectDay: limitOrDefault(environment.AI_PROJECT_DAY_LIMIT, DEFAULT_AI_USAGE_LIMITS.projectDay, 1_000_000),
  };
}

/**
 * Embedding limits (T0048): their own budget, separate from generation calls, counted in embedded items (each batch
 * item is one request against Gemini's quota, T0039 §8) in project-wide windows. No account is charged: embedding
 * work is shared per paper version, and accounts are already bounded by the ingestion limit (10 new papers per day).
 */
export type EmbeddingUsageLimits = {
  /** Items per clock minute. Any rolling 60 s spans at most two clock minutes, so 50 keeps the project at ≤ 100/min. */
  minute: number;
  /** Items per Pacific day. The free tier's daily embedding limit is unpublished; read it in AI Studio. */
  day: number;
};

export const DEFAULT_EMBEDDING_USAGE_LIMITS: Readonly<EmbeddingUsageLimits> = Object.freeze({ minute: 50, day: 1_000 });

/**
 * `AI_EMBED_MINUTE_LIMIT` and `AI_EMBED_DAY_LIMIT`, or the defaults when unset. A set value that is not a positive
 * integer in range, or `AI_USAGE_PAUSED=true`, throws {@link AiUsageUnavailableError}.
 */
export function readEmbeddingUsageLimits(environment: Record<string, string | undefined>): EmbeddingUsageLimits {
  if (environment.AI_USAGE_PAUSED === "true") throw new AiUsageUnavailableError();
  return {
    minute: limitOrDefault(environment.AI_EMBED_MINUTE_LIMIT, DEFAULT_EMBEDDING_USAGE_LIMITS.minute, 10_000),
    day: limitOrDefault(environment.AI_EMBED_DAY_LIMIT, DEFAULT_EMBEDDING_USAGE_LIMITS.day, 1_000_000),
  };
}

export function parseReservationResult(value: unknown): void {
  if (value === 0) return;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 90_000) {
    throw new AiUsageLimitedError(value);
  }
  throw new AiUsageUnavailableError();
}

export async function callWithReservation<T>(reserve: () => Promise<void>, invoke: () => Promise<T>): Promise<T> {
  await reserve();
  return invoke();
}

export const DailyUsageSchema = z.object({
  used: z.number().int().min(0),
  limit: z.number().int().min(1),
  remaining: z.number().int().min(0),
  resetsAt: z.string(),
});

export type DailyUsage = z.infer<typeof DailyUsageSchema>;

const PACIFIC_TIME_ZONE = "America/Los_Angeles";
const HOUR_MS = 60 * 60 * 1000;

const pacificFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: PACIFIC_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

function pacificParts(instant: Date): { year: number; month: number; day: number; hour: number } {
  const parts = pacificFormatter.formatToParts(instant);
  const read = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  return { year: read("year"), month: read("month"), day: read("day"), hour: read("hour") };
}

// The UTC instant of 00:00 Pacific on the given calendar date (month is 1-based; day may overflow).
function pacificMidnightUtc(year: number, month: number, day: number): Date {
  const utcMidnight = Date.UTC(year, month - 1, day);
  for (const offsetHours of [7, 8]) {
    const candidate = new Date(utcMidnight + offsetHours * HOUR_MS);
    if (pacificParts(candidate).hour === 0) return candidate;
  }
  throw new AiUsageUnavailableError();
}

export function pacificDayStart(now: Date): Date {
  const { year, month, day } = pacificParts(now);
  return pacificMidnightUtc(year, month, day);
}

export function nextPacificMidnight(now: Date): Date {
  const { year, month, day } = pacificParts(now);
  return pacificMidnightUtc(year, month, day + 1);
}
