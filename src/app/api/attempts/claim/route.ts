import { NextResponse } from "next/server";
import { getLegacyAttemptOwnerId } from "../../../../lib/attempt-owner";
import { requireApiUser } from "../../../../lib/required-auth";
import { createSupabaseAdminClient } from "../../../../lib/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;

  const legacyOwnerId = await getLegacyAttemptOwnerId();
  if (!legacyOwnerId) {
    return NextResponse.json(
      { code: "LEGACY_CAPABILITY_REQUIRED", error: "No older browser-profile attempts can be claimed from this browser." },
      { status: 409, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  try {
    const { count, error } = await createSupabaseAdminClient().from("question_attempts")
      .update({ owner_user_id: identity.userId, owner_id: null }, { count: "exact" })
      .eq("owner_id", legacyOwnerId)
      .is("owner_user_id", null);
    if (error) throw error;
    return NextResponse.json({ claimedCount: count ?? 0 }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json(
      { code: "CLAIM_UNAVAILABLE", error: "Older attempts could not be claimed. Try again later." },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
