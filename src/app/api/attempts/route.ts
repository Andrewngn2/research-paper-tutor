import { NextResponse } from "next/server";
import { getLegacyAttemptOwnerId } from "../../../lib/attempt-owner";
import { deleteOwnedAttempts } from "../../../lib/attempt-deletion";
import { isSameOriginRequest } from "../../../lib/claim-origin";
import { SaveAttemptRequestSchema } from "../../../lib/attempts";
import { splitStoredAttemptGrade } from "../../../lib/grade-challenge";
import { createSupabaseAdminClient } from "../../../lib/supabase-admin";
import { requireApiUser, requireVerifiedApiUser } from "../../../lib/required-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  try {
    const client = createSupabaseAdminClient();
    const { data, error } = await client
      .from("question_attempts")
      .select("id, paper_id, paper_filename, section_id, section_title, section_order, question, answer, grade, created_at")
      .eq("owner_user_id", identity.userId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw error;
    const legacyOwnerId = await getLegacyAttemptOwnerId();
    let legacyCount = 0;
    if (legacyOwnerId) {
      const { count, error: countError } = await client.from("question_attempts")
        .select("id", { count: "exact", head: true })
        .eq("owner_id", legacyOwnerId)
        .is("owner_user_id", null);
      if (countError) throw countError;
      legacyCount = count ?? 0;
    }
    const attempts = (data ?? []).map((row) => {
      // T0033 keeps a challenge beside the original grade in the same JSON column; the API returns them separately.
      const { grade, challenge } = splitStoredAttemptGrade(row.grade);
      return {
        id: row.id,
        paper: { id: row.paper_id, filename: row.paper_filename },
        section: { id: row.section_id, title: row.section_title, order: row.section_order },
        question: row.question,
        answer: row.answer,
        grade,
        ...(challenge === undefined ? {} : { challenge }),
        createdAt: row.created_at,
      };
    });
    return NextResponse.json({ attempts, legacyCount }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ code: "ATTEMPTS_UNAVAILABLE", error: "Saved attempts could not be loaded. Check database setup and try again." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 30_000) throw new Error("too large");
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ code: "INVALID_ATTEMPT", error: "The completed attempt could not be read." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  const parsed = SaveAttemptRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_ATTEMPT", error: "The completed attempt is missing required information." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const attempt = parsed.data;
    const { data, error } = await createSupabaseAdminClient().from("question_attempts").insert({
      owner_user_id: identity.userId,
      paper_id: attempt.paper.id,
      paper_filename: attempt.paper.filename,
      section_id: attempt.section.id,
      section_title: attempt.section.title,
      section_order: attempt.section.order,
      question: attempt.question,
      answer: attempt.answer,
      grade: attempt.grade,
    }).select("id, created_at").single();
    if (error) throw error;
    return NextResponse.json({ id: data.id, createdAt: data.created_at }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ code: "ATTEMPT_SAVE_FAILED", error: "Your answer was graded, but the attempt was not saved. Check database setup and retry saving." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const identity = await requireVerifiedApiUser();
  if ("response" in identity) return identity.response;
  if (!isSameOriginRequest(request.headers.get("origin"), request.url, request.headers.get("host"))) {
    return NextResponse.json({ code: "DELETE_ORIGIN_REQUIRED", error: "Open the dashboard and try deleting again." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
  }
  try {
    const deletedCount = await deleteOwnedAttempts(createSupabaseAdminClient(), identity.userId);
    return NextResponse.json({ deletedCount }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ code: "ATTEMPT_DELETE_FAILED", error: "Saved attempts could not be deleted. Try again." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
