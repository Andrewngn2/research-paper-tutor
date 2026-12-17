import { NextResponse } from "next/server";

import { usageErrorResponse } from "../../../../lib/ai-usage";
import { gradeSynthesisAnswer } from "../../../../lib/gemini";
import { toPublicGradingError } from "../../../../lib/gemini-errors";
import { WorkspaceError } from "../../../../lib/paper-workspaces-http";
import { loadOwnedLearningPaper } from "../../../../lib/paper-workspaces-store";
import { requireApiUser } from "../../../../lib/required-auth";
import { rubricMatchesSources, selectSynthesisSources } from "../../../../lib/synthesis";
import { RecheckGradeRequestSchema, recheckGradingTarget, type RecheckGradeResponse } from "../../../../lib/synthesis-recheck";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
const MAX_REQUEST_LENGTH = 24_576;
const NO_STORE = { "Cache-Control": "no-store" } as const;

function refuse(status: number, code: string, error: string): NextResponse {
  return NextResponse.json({ code, error }, { status, headers: NO_STORE });
}

/**
 * Grades a paper's delayed synthesis re-check (T0036) with the saved T0032 rubric: one reserved AI call.
 * Whether a re-check is due, which part it asks, and that it has not been answered or dismissed (at most one per
 * paper) are all read from the paper's saved progress, never from the request.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_LENGTH) return refuse(413, "INVALID_RECHECK_REQUEST", "The answer is too long. Shorten it and try again.");

  let body: unknown;
  try {
    const requestText = await request.text();
    if (new TextEncoder().encode(requestText).byteLength > MAX_REQUEST_LENGTH) return refuse(413, "INVALID_RECHECK_REQUEST", "The answer is too long. Shorten it and try again.");
    body = JSON.parse(requestText);
  } catch {
    return refuse(400, "INVALID_RECHECK_REQUEST", "Submit a valid answer and try again.");
  }
  const parsed = RecheckGradeRequestSchema.safeParse(body);
  if (!parsed.success) return refuse(400, "INVALID_RECHECK_REQUEST", "Write an answer of up to 4,000 characters and try again.");
  const { paperId, answer } = parsed.data;

  try {
    const paper = await loadOwnedLearningPaper(identity.userId, paperId);
    const target = recheckGradingTarget(paper.progress.synthesis, new Date());
    if (!target.ok) return refuse(409, target.code, target.message);
    const sources = selectSynthesisSources(paper.sections, paper.metadata?.abstract);
    if (sources.length === 0 || !rubricMatchesSources(target.rubric, sources)) {
      return refuse(409, "RECHECK_UNAVAILABLE", "This paper’s synthesis rubric no longer matches the paper, so the re-check can’t be graded the same way.");
    }
    const grade = await gradeSynthesisAnswer({ part: target.part, answer, rubric: target.rubric, sources }, identity.userId);
    const result: RecheckGradeResponse = { part: target.part, rubricId: target.rubric.id, grade, gradedAt: new Date().toISOString(), previous: target.previous };
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error: unknown) {
    if (error instanceof WorkspaceError) return refuse(error.status, error.code, error.message);
    const usageResponse = usageErrorResponse(error);
    if (usageResponse) return usageResponse;
    const publicError = toPublicGradingError(error);
    return refuse(publicError.status, publicError.code, publicError.message);
  }
}
