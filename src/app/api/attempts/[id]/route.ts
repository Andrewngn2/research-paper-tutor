import { NextResponse } from "next/server";
import { z } from "zod";
import { isSameOriginRequest } from "../../../../lib/claim-origin";
import { deleteOwnedAttempts } from "../../../../lib/attempt-deletion";
import { requireVerifiedApiUser } from "../../../../lib/required-auth";
import { createSupabaseAdminClient } from "../../../../lib/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const identity = await requireVerifiedApiUser();
  if ("response" in identity) return identity.response;
  if (!isSameOriginRequest(request.headers.get("origin"), request.url, request.headers.get("host"))) {
    return NextResponse.json({ code: "DELETE_ORIGIN_REQUIRED", error: "Open the dashboard and try deleting again." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
  }
  const { id } = await context.params;
  if (!z.uuid().safeParse(id).success) {
    return NextResponse.json({ code: "INVALID_ATTEMPT_ID", error: "That saved attempt could not be found." }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
  try {
    const deletedCount = await deleteOwnedAttempts(createSupabaseAdminClient(), identity.userId, id);
    if (!deletedCount) return NextResponse.json({ code: "ATTEMPT_NOT_FOUND", error: "That saved attempt could not be found." }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
    return NextResponse.json({ deletedCount }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ code: "ATTEMPT_DELETE_FAILED", error: "The saved attempt could not be deleted. Try again." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
