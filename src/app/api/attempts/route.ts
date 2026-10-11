import { NextResponse } from "next/server";
import { getAttemptOwnerId } from "../../../lib/attempt-owner";
import { SaveAttemptRequestSchema } from "../../../lib/attempts";
import { createSupabaseAdminClient } from "../../../lib/supabase-admin";
import { requireApiAuth } from "../../../lib/required-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const authResponse = await requireApiAuth();
  if (authResponse) return authResponse;
  try {
    const ownerId = await getAttemptOwnerId();
    const { data, error } = await createSupabaseAdminClient()
      .from("question_attempts")
      .select("id, paper_id, paper_filename, section_id, section_title, section_order, question, answer, grade, created_at")
      .eq("owner_id", ownerId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw error;
    const attempts = (data ?? []).map((row) => ({
      id: row.id,
      paper: { id: row.paper_id, filename: row.paper_filename },
      section: { id: row.section_id, title: row.section_title, order: row.section_order },
      question: row.question,
      answer: row.answer,
      grade: row.grade,
      createdAt: row.created_at,
    }));
    return NextResponse.json({ attempts }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ code: "ATTEMPTS_UNAVAILABLE", error: "Saved attempts could not be loaded. Check database setup and try again." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const authResponse = await requireApiAuth();
  if (authResponse) return authResponse;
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
    const ownerId = await getAttemptOwnerId();
    const attempt = parsed.data;
    const { data, error } = await createSupabaseAdminClient().from("question_attempts").insert({
      owner_id: ownerId,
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
    return NextResponse.json({ id: data.id, createdAt: data.created_at }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ code: "ATTEMPT_SAVE_FAILED", error: "Your answer was graded, but the attempt was not saved. Check database setup and retry saving." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
