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

export function readAiUsageLimits(environment: Record<string, string | undefined>): AiUsageLimits {
  if (environment.AI_USAGE_PAUSED === "true") throw new AiUsageUnavailableError();
  return {
    accountMinute: positiveInteger(environment.AI_ACCOUNT_MINUTE_LIMIT, 10_000),
    accountDay: positiveInteger(environment.AI_ACCOUNT_DAY_LIMIT, 1_000_000),
    projectMinute: positiveInteger(environment.AI_PROJECT_MINUTE_LIMIT, 10_000),
    projectDay: positiveInteger(environment.AI_PROJECT_DAY_LIMIT, 1_000_000),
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
