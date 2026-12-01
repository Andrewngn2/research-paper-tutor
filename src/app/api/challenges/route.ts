import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";

import { usageErrorResponse } from "../../../lib/ai-usage";
import { getGeminiModelId, regradeCheckpointChallenge, regradeSynthesisChallenge } from "../../../lib/gemini";
import { toPublicGradingError } from "../../../lib/gemini-errors";
import { CheckpointChallengeRequestSchema, completeChallenge, type CheckpointChallengeResponse, type PendingChallenge } from "../../../lib/grade-challenge";
import {
  ChallengeError, challengeError, claimCheckpointChallenge, finishCheckpointChallenge, loadCheckpointChallengeContext,
  mutateSavedProgress, releaseCheckpointChallenge,
} from "../../../lib/grade-challenge-store";
import { withChallengedGrade } from "../../../lib/course";
import { WorkspaceError } from "../../../lib/paper-workspaces-http";
import { requireApiUser } from "../../../lib/required-auth";
import {
  rubricMatchesSources, selectSynthesisSources, type SynthesisGrade, type SynthesisRubricCriterion, type SynthesisSource,
} from "../../../lib/synthesis";
import {
  SynthesisChallengeRequestSchema, claimSynthesisChallenge, finishSynthesisChallenge, releaseSynthesisChallenge,
  type SynthesisChallengeRequest, type SynthesisChallengeResponse,
} from "../../../lib/synthesis-challenge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;
const MAX_REQUEST_LENGTH = 4_096;
const NO_STORE = { "Cache-Control": "private, no-store" } as const;
const ChallengeRequestSchema = z.discriminatedUnion("kind", [CheckpointChallengeRequestSchema, SynthesisChallengeRequestSchema]);
type SynthesisClaim = { pending: PendingChallenge; answer: string; original: SynthesisGrade; sources: SynthesisSource[]; criteria: SynthesisRubricCriterion[] };

function invalid(status: number, error: string): NextResponse {
  return NextResponse.json({ code: "INVALID_CHALLENGE_REQUEST", error }, { status, headers: NO_STORE });
}

function failure(error: unknown): NextResponse {
  if (error instanceof ChallengeError || error instanceof WorkspaceError) {
    return NextResponse.json({ code: error.code, error: error.message }, { status: error.status, headers: NO_STORE });
  }
  const usageResponse = usageErrorResponse(error);
  if (usageResponse) return usageResponse;
  const publicError = toPublicGradingError(error);
  return NextResponse.json({ code: publicError.code, error: `${publicError.message} Your challenge was not used.` }, { status: publicError.status, headers: NO_STORE });
}

/**
 * Challenges one graded answer (T0033). Everything the re-grade uses (answer, original grade, rubric, paper text) is
 * read from server storage; the request names the answer and carries the learner's reason only. One challenge per
 * graded answer is enforced by a stored lease claimed before the single reserved AI call.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_LENGTH) return invalid(413, "The reason is too long. Keep it under 500 characters.");
  let body: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > MAX_REQUEST_LENGTH) return invalid(413, "The reason is too long. Keep it under 500 characters.");
    body = JSON.parse(text);
  } catch {
    return invalid(400, "Write a reason and try again.");
  }
  const parsed = ChallengeRequestSchema.safeParse(body);
  if (!parsed.success) return invalid(400, "Write a reason of up to 500 characters and try again.");

  try {
    return parsed.data.kind === "checkpoint"
      ? await challengeCheckpoint(identity.userId, parsed.data.attemptId, parsed.data.questionId, parsed.data.reason)
      : await challengeSynthesis(identity.userId, parsed.data);
  } catch (error: unknown) {
    return failure(error);
  }
}

async function challengeCheckpoint(userId: string, attemptId: string, questionId: string, reason: string): Promise<NextResponse> {
  const context = await loadCheckpointChallengeContext(userId, attemptId, questionId);
  const pending = await claimCheckpointChallenge(context, userId, reason, new Date(), randomUUID());
  let verdict;
  try {
    verdict = await regradeCheckpointChallenge({
      question: context.question, rubric: context.rubric, section: context.section,
      answer: context.answer, original: context.original, reason: pending.reason,
    }, userId);
  } catch (error: unknown) {
    await releaseCheckpointChallenge(context, userId, pending);
    throw error;
  }
  const challenge = completeChallenge(pending, verdict, getGeminiModelId(), new Date());
  await finishCheckpointChallenge(context, userId, pending, challenge);
  // F128: also put the re-grade on the saved answer, which refreshes the paper's course summary, so the Library and
  // Results reflect it even if this tab closes first. The challenge itself is already stored, so a failure here only
  // leaves the summary to catch up on the next save; it never fails the challenge.
  if (challenge.status === "complete") {
    try {
      await mutateSavedProgress(userId, context.paperId, (paper) => withChallengedGrade(paper.progress, attemptId, challenge.regrade));
    } catch (error: unknown) {
      console.error("Challenge re-grade could not be written to saved progress", error instanceof Error ? error.message : error);
    }
  }
  const result: CheckpointChallengeResponse = { kind: "checkpoint", attemptId, challenge };
  return NextResponse.json(result, { headers: NO_STORE });
}

async function challengeSynthesis(userId: string, request: SynthesisChallengeRequest): Promise<NextResponse> {
  const { paperId, part, gradedAt, reason } = request;
  const leaseToken = randomUUID();
  const claim: { value: SynthesisClaim | null } = { value: null };

  // The claim reads the saved progress, never the request: the answer, its grade and the rubric must all be saved.
  await mutateSavedProgress(userId, paperId, (paper) => {
    const synthesis = paper.progress.synthesis;
    const sources = selectSynthesisSources(paper.sections, paper.metadata?.abstract);
    const rubric = synthesis?.rubric ?? null;
    if (!rubric || sources.length === 0 || !rubricMatchesSources(rubric, sources)) throw challengeError("CHALLENGE_SOURCE_UNAVAILABLE");
    const result = claimSynthesisChallenge(synthesis, part, { gradedAt, reason, now: new Date(), leaseToken });
    if (!result.ok) throw challengeError(result.code);
    const answer = result.synthesis.answers[part];
    if (!answer?.grade || answer.gradedAnswer === null) throw challengeError("CHALLENGE_NOT_AVAILABLE");
    claim.value = { pending: result.pending, answer: answer.gradedAnswer, original: answer.grade, sources, criteria: rubric.parts[part] };
    return { ...paper.progress, synthesis: result.synthesis };
  });
  if (!claim.value) throw challengeError("CHALLENGE_NOT_AVAILABLE");
  const { pending, answer, original, sources, criteria } = claim.value;

  let verdict;
  try {
    verdict = await regradeSynthesisChallenge({ part, answer, criteria, sources, original, reason: pending.reason }, userId);
  } catch (error: unknown) {
    try {
      await mutateSavedProgress(userId, paperId, (paper) => {
        const released = releaseSynthesisChallenge(paper.progress.synthesis, part, leaseToken);
        return released ? { ...paper.progress, synthesis: released } : null;
      });
    } catch { /* The lease expires on its own. */ }
    throw error;
  }
  const challenge = completeChallenge(pending, verdict, getGeminiModelId(), new Date());
  const saved = await mutateSavedProgress(userId, paperId, (paper) => {
    const finished = finishSynthesisChallenge(paper.progress.synthesis, part, leaseToken, challenge);
    return finished ? { ...paper.progress, synthesis: finished } : null;
  });
  // The grade was replaced (or the lease reclaimed) while the re-grade ran, so the result applies to nothing.
  if (!saved) throw challengeError("GRADE_CHANGED");
  const result: SynthesisChallengeResponse = { kind: "synthesis", part, gradedAt, challenge };
  return NextResponse.json(result, { headers: NO_STORE });
}
