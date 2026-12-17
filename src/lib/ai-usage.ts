import "server-only";

import { NextResponse } from "next/server";
import {
  AiUsageLimitedError,
  AiUsageUnavailableError,
  type DailyUsage,
  nextPacificMidnight,
  pacificDayStart,
  parseReservationResult,
  readAiUsageLimits,
} from "./ai-usage-policy";
import { getDb } from "./db";

export async function reserveAiCall(userId: string): Promise<void> {
  const limits = readAiUsageLimits(process.env);
  try {
    const { data, error } = await getDb().rpc("reserve_ai_usage", {
      p_user_id: userId,
      p_account_minute_limit: limits.accountMinute,
      p_account_day_limit: limits.accountDay,
      p_project_minute_limit: limits.projectMinute,
      p_project_day_limit: limits.projectDay,
    });
    if (error) throw new AiUsageUnavailableError();
    parseReservationResult(data);
  } catch (error: unknown) {
    if (error instanceof AiUsageLimitedError) throw error;
    throw new AiUsageUnavailableError();
  }
}

export async function readDailyUsage(userId: string): Promise<DailyUsage> {
  const limit = readAiUsageLimits(process.env).accountDay;
  const now = new Date();
  let rows: unknown[];
  try {
    const { data, error } = await getDb().rows(
      "select request_count from public.ai_usage_windows where owner_id = $1 and window_kind = 'account_day' and window_start = $2",
      [userId, pacificDayStart(now).toISOString()],
    );
    if (error) throw new AiUsageUnavailableError();
    rows = data;
  } catch {
    throw new AiUsageUnavailableError();
  }
  const count = (rows[0] as { request_count?: unknown } | undefined)?.request_count;
  const used = typeof count === "number" ? count : 0;
  return { used, limit, remaining: Math.max(0, limit - used), resetsAt: nextPacificMidnight(now).toISOString() };
}

export function usageErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof AiUsageLimitedError) {
    return NextResponse.json(
      { code: "AI_USAGE_LIMIT_REACHED", error: `AI use is temporarily limited. Try again in ${error.retryAfterSeconds} seconds.` },
      { status: 429, headers: { "Cache-Control": "private, no-store", "Retry-After": String(error.retryAfterSeconds) } },
    );
  }
  if (error instanceof AiUsageUnavailableError) {
    return NextResponse.json(
      { code: "AI_USAGE_UNAVAILABLE", error: "AI requests are temporarily unavailable. Try again later." },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  return null;
}
