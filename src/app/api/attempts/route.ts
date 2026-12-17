import { NextResponse } from "next/server";
import { getLegacyAttemptOwnerId } from "../../../lib/attempt-owner";
import { deleteOwnedAttempts } from "../../../lib/attempt-deletion";
import { isSameOriginRequest } from "../../../lib/claim-origin";
import { MAX_LISTED_ATTEMPTS, SaveAttemptRequestSchema, savedAttemptFrom } from "../../../lib/attempts";
import { splitStoredAttemptGrade } from "../../../lib/grade-challenge";
import { z } from "zod";
import { asJson, getDb } from "../../../lib/db";
import { requireApiUser, requireVerifiedApiUser } from "../../../lib/required-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AttemptRowSchema = z.object({
  id: z.string(), paper_id: z.string(), paper_filename: z.string(), section_id: z.string(), section_title: z.string(),
  section_order: z.number(), question: z.string(), answer: z.string(), grade: z.unknown(), created_at: z.string(),
});
const CountRowSchema = z.object({ count: z.number() });
const InsertedRowSchema = z.object({ id: z.string(), created_at: z.string() });

export async function GET(): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  try {
    const db = getDb();
    const legacyOwnerId = await getLegacyAttemptOwnerId();
    // The list and the legacy count are independent, so they run together (T0127).
    const [{ data, error }, legacy] = await Promise.all([
      db.rows(
        `select id, paper_id, paper_filename, section_id, section_title, section_order, question, answer, grade, created_at
         from public.question_attempts where owner_user_id = $1 order by created_at desc limit $2`,
        [identity.userId, MAX_LISTED_ATTEMPTS],
      ),
      legacyOwnerId
        ? db.rows("select count(*)::int as count from public.question_attempts where owner_id = $1 and owner_user_id is null", [legacyOwnerId])
        : Promise.resolve({ data: [{ count: 0 }], error: null }),
    ]);
    if (error) throw error;
    if (legacy.error) throw legacy.error;
    const legacyCount = CountRowSchema.parse(legacy.data[0]).count;
    const attempts = z.array(AttemptRowSchema).parse(data).map((row) => {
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
    const { data: rows, error } = await getDb().rows(
      `insert into public.question_attempts (owner_user_id, paper_id, paper_filename, section_id, section_title, section_order, question, answer, grade)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) returning id, created_at`,
      [identity.userId, attempt.paper.id, attempt.paper.filename, attempt.section.id, attempt.section.title, attempt.section.order, attempt.question, attempt.answer, asJson(attempt.grade)],
    );
    if (error) throw error;
    const data = InsertedRowSchema.parse(rows[0]);
    // The listed attempt comes back too, so the client adds it without reloading every attempt (T0127).
    return NextResponse.json({ id: data.id, createdAt: data.created_at, attempt: savedAttemptFrom(attempt, data.id, data.created_at) }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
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
    const deletedCount = await deleteOwnedAttempts(getDb(), identity.userId);
    return NextResponse.json({ deletedCount }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ code: "ATTEMPT_DELETE_FAILED", error: "Saved attempts could not be deleted. Try again." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
