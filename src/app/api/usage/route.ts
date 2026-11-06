import { NextResponse } from "next/server";

import { readDailyUsage, usageErrorResponse } from "../../../lib/ai-usage";
import { requireApiUser } from "../../../lib/required-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  try {
    const usage = await readDailyUsage(identity.userId);
    return NextResponse.json(usage, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error: unknown) {
    return (
      usageErrorResponse(error) ??
      NextResponse.json({ code: "AI_USAGE_UNAVAILABLE", error: "AI usage is temporarily unavailable." }, { status: 503, headers: { "Cache-Control": "private, no-store" } })
    );
  }
}
