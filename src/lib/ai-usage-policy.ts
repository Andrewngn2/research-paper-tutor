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
