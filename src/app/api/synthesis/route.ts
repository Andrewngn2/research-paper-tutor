import { NextResponse } from "next/server";

import { usageErrorResponse } from "../../../lib/ai-usage";
import { generateSynthesisRubric, gradeSynthesisAnswer } from "../../../lib/gemini";
import { toPublicGradingError } from "../../../lib/gemini-errors";
import { WorkspaceError } from "../../../lib/paper-workspaces-http";
import { loadOwnedLearningPaper } from "../../../lib/paper-workspaces-store";
import { requireApiUser } from "../../../lib/required-auth";
import {
  SynthesisGradeRequestSchema, rubricMatchesSources, selectSynthesisSources,
  type SynthesisGradeResponse, type SynthesisRubric,
} from "../../../lib/synthesis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
const MAX_REQUEST_LENGTH = 24_576;
const NO_STORE = { "Cache-Control": "no-store" } as const;

function invalid(status: number, error: string): NextResponse {
  return NextResponse.json({ code: "INVALID_SYNTHESIS_REQUEST", error }, { status, headers: NO_STORE });
}

/** Maps a failure to its public response. A rubric generated before the failure is returned so the client can save it. */
async function failure(error: unknown, rubric: SynthesisRubric | null): Promise<NextResponse> {
  if (error instanceof WorkspaceError) return NextResponse.json({ code: error.code, error: error.message }, { status: error.status, headers: NO_STORE });
  const extra = rubric ? { rubric } : {};
  const usageResponse = usageErrorResponse(error);
  if (usageResponse) {
    if (!rubric) return usageResponse;
    const usageBody: unknown = await usageResponse.json();
    return NextResponse.json({ ...(typeof usageBody === "object" && usageBody !== null ? usageBody : {}), ...extra }, { status: usageResponse.status, headers: usageResponse.headers });
  }
  const publicError = toPublicGradingError(error);
  return NextResponse.json({ code: publicError.code, error: publicError.message, ...extra }, { status: publicError.status, headers: NO_STORE });
}

/**
 * Grades one synthesis part. The rubric is read from the paper's saved progress and generated (one reserved AI call)
 * only when none is saved or it no longer matches the paper's sources. Grading reserves one more call.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_LENGTH) return invalid(413, "The answer is too long. Shorten it and try again.");

  let body: unknown;
  try {
    const requestText = await request.text();
    if (new TextEncoder().encode(requestText).byteLength > MAX_REQUEST_LENGTH) return invalid(413, "The answer is too long. Shorten it and try again.");
    body = JSON.parse(requestText);
  } catch {
    return invalid(400, "Submit a valid answer and try again.");
  }
  const parsed = SynthesisGradeRequestSchema.safeParse(body);
  if (!parsed.success) return invalid(400, "Write an answer of up to 4,000 characters and try again.");
  const { paperId, part, answer } = parsed.data;

  let generated: SynthesisRubric | null = null;
  try {
    const paper = await loadOwnedLearningPaper(identity.userId, paperId);
    const sources = selectSynthesisSources(paper.sections, paper.metadata?.abstract);
    if (sources.length === 0) return NextResponse.json({ code: "SYNTHESIS_UNAVAILABLE", error: "This paper has no text to build a synthesis from." }, { status: 400, headers: NO_STORE });
    const saved = paper.progress.synthesis?.rubric ?? null;
    let rubric: SynthesisRubric;
    if (saved && rubricMatchesSources(saved, sources)) rubric = saved;
    else {
      generated = await generateSynthesisRubric(sources, identity.userId);
      rubric = generated;
    }
    const grade = await gradeSynthesisAnswer({ part, answer, rubric, sources }, identity.userId);
    const result: SynthesisGradeResponse = { rubric, grade, gradedAt: new Date().toISOString() };
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error: unknown) {
    return await failure(error, generated);
  }
}
