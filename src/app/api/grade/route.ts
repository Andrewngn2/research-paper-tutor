import { NextResponse } from "next/server";

import { toPublicGradingError } from "../../../lib/gemini-errors";
import { gradeSubmittedAnswer } from "../../../lib/gemini";
import { AnswerGradingRequestSchema } from "../../../lib/grading";
import { requireApiAuth } from "../../../lib/required-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;
const MAX_REQUEST_LENGTH = 160_000;

export async function POST(request: Request): Promise<NextResponse> {
  const authResponse = await requireApiAuth();
  if (authResponse) return authResponse;
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_LENGTH) {
    return NextResponse.json({ code: "INVALID_GRADING_REQUEST", error: "The grading request is too large. Try a shorter answer or section." }, { status: 413, headers: { "Cache-Control": "no-store" } });
  }

  let body: unknown;
  try {
    const requestText = await request.text();
    if (requestText.length > MAX_REQUEST_LENGTH) {
      return NextResponse.json({ code: "INVALID_GRADING_REQUEST", error: "The grading request is too large. Try a shorter answer or section." }, { status: 413, headers: { "Cache-Control": "no-store" } });
    }
    body = JSON.parse(requestText);
  } catch {
    return NextResponse.json({ code: "INVALID_GRADING_REQUEST", error: "Submit a valid answer and try again." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const parsedRequest = AnswerGradingRequestSchema.safeParse(body);
  if (!parsedRequest.success) {
    return NextResponse.json({ code: "INVALID_GRADING_REQUEST", error: "The answer or grading context is incomplete. Review it and try again." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const grade = await gradeSubmittedAnswer(parsedRequest.data);
    return NextResponse.json(grade, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    const publicError = toPublicGradingError(error);
    return NextResponse.json({ code: publicError.code, error: publicError.message }, { status: publicError.status, headers: { "Cache-Control": "no-store" } });
  }
}
