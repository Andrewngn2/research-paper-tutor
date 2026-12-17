import "server-only";
import { z } from "zod";
import { asJson, getDb } from "./db";
import { withCourseSummary } from "./course";
import { getSavedGenerationHistory } from "./generation-cache-store";
import { loadOwnedLearningPaper, loadOwnedPaperSection } from "./paper-workspaces-store";
import { AnswerGradeSchema, type AnswerGrade } from "./grading";
import {
  CheckpointChallengeSchema, evaluateChallengeClaim, pendingChallenge, splitStoredAttemptGrade, storedAttemptGrade,
  type CheckpointChallenge, type PendingChallenge,
} from "./grade-challenge";
import type { WorkspaceProgress } from "./paper-workspaces";
import type { LearningPaper } from "./paper-workspace-rows";
import type { SelectedSection } from "./questions";

/**
 * Server-side storage for T0033 grade challenges, with no schema migration:
 * - checkpoint challenges live in `question_attempts.grade` under a `challenge` key, beside the untouched original
 *   grade. Each write is a conditional UPDATE on that key (`is null` to claim, the lease token to finish or release),
 *   so two requests can never both claim one attempt. Clients cannot write the key: saves accept only a strict grade.
 * - synthesis challenges live on the answer in `paper_workspaces.progress`. They are written here with a
 *   compare-and-set on `revision` and `updated_at` (the revision is not bumped, so open tabs keep saving), and
 *   progress saves preserve them (`preserveServerChallenges`).
 */

export class ChallengeError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "ChallengeError";
    this.code = code;
    this.status = status;
  }
}

export const CHALLENGE_MESSAGES = {
  CHALLENGE_ALREADY_USED: "This grade has already been challenged. Each graded answer can be challenged once.",
  CHALLENGE_IN_PROGRESS: "A challenge of this grade is already being re-graded. Wait a moment, then reload.",
  CHALLENGE_NOT_AVAILABLE: "This answer has no saved grade to challenge yet. Wait until it says Saved, then try again.",
  GRADE_CHANGED: "This answer was graded again since you opened it. Reload to challenge the latest grade.",
  CHALLENGE_SOURCE_UNAVAILABLE: "The rubric or paper text behind this grade is no longer available, so it cannot be re-graded fairly.",
  CHALLENGE_STORAGE_BUSY: "Your challenge could not be recorded because this paper is being saved. Try again.",
} as const;
export type ChallengeErrorCode = keyof typeof CHALLENGE_MESSAGES;

export function challengeError(code: ChallengeErrorCode): ChallengeError {
  const status = code === "CHALLENGE_STORAGE_BUSY" ? 503 : code === "CHALLENGE_NOT_AVAILABLE" ? 400 : 409;
  return new ChallengeError(code, CHALLENGE_MESSAGES[code], status);
}

// ---------------------------------------------------------------------------------------------------------------
// Checkpoint attempts

const attemptRow = z.object({ id: z.string().uuid(), paper_id: z.string(), section_id: z.string(), question: z.string(), answer: z.string(), grade: z.unknown() });

export type CheckpointChallengeContext = {
  attemptId: string;
  /** The saved paper the attempt belongs to, so a finished challenge can update that paper's progress (F128). */
  paperId: string;
  original: AnswerGrade;
  existing: CheckpointChallenge | null;
  question: string;
  answer: string;
  rubric: string[];
  section: SelectedSection;
};

/**
 * Loads everything a checkpoint re-grade needs from server storage only: the owner's attempt (answer and original
 * grade), the rubric of the generated question it answered, and the saved section text.
 */
export async function loadCheckpointChallengeContext(userId: string, attemptId: string, questionId: string): Promise<CheckpointChallengeContext> {
  const { data, error } = await getDb().rows(
    "select id, paper_id, section_id, question, answer, grade from public.question_attempts where id = $1::uuid and owner_user_id = $2",
    [attemptId, userId],
  );
  if (error) throw error;
  if (!data[0]) throw new ChallengeError("ATTEMPT_NOT_FOUND", "That saved answer could not be found.", 404);
  const row = attemptRow.parse(data[0]);
  const stored = splitStoredAttemptGrade(row.grade);
  const original = AnswerGradeSchema.safeParse(stored.grade);
  const existing = stored.challenge === undefined ? null : CheckpointChallengeSchema.safeParse(stored.challenge);
  if (!original.success || (existing && !existing.success)) throw challengeError("CHALLENGE_SOURCE_UNAVAILABLE");

  // The rubric comes from the saved question set that contains this question, never from the request.
  const history = await getSavedGenerationHistory(userId, row.paper_id, row.section_id, "questions");
  const question = history.artifacts.flatMap((artifact) => artifact.kind === "questions" ? artifact.content.questions : [])
    .find((candidate) => candidate.id === questionId && candidate.question === row.question);
  if (!question || question.gradingRubric.length !== original.data.maxScore) throw challengeError("CHALLENGE_SOURCE_UNAVAILABLE");
  const section = await loadOwnedPaperSection(userId, row.paper_id, row.section_id);
  return {
    attemptId: row.id, paperId: row.paper_id, original: original.data, existing: existing?.success ? existing.data : null,
    question: row.question, answer: row.answer, rubric: question.gradingRubric, section,
  };
}

async function updateAttemptGrade(userId: string, attemptId: string, grade: object, condition: { leaseToken: string | null }): Promise<boolean> {
  // The same conditions PostgREST sent: no challenge key yet (SQL null), or this request's lease token.
  const { data, error } = condition.leaseToken === null
    ? await getDb().rows(
      "update public.question_attempts set grade = $3::jsonb where id = $1::uuid and owner_user_id = $2 and grade->'challenge' is null returning id",
      [attemptId, userId, asJson(grade)],
    )
    : await getDb().rows(
      "update public.question_attempts set grade = $3::jsonb where id = $1::uuid and owner_user_id = $2 and grade->'challenge'->>'leaseToken' = $4 returning id",
      [attemptId, userId, asJson(grade), condition.leaseToken],
    );
  if (error) throw error;
  return data.length === 1;
}

/** Claims the attempt's single challenge with a pending lease. Exactly one concurrent request can succeed. */
export async function claimCheckpointChallenge(context: CheckpointChallengeContext, userId: string, reason: string, now: Date, leaseToken: string): Promise<PendingChallenge> {
  const allowed = evaluateChallengeClaim(context.existing, now);
  if (!allowed.ok) throw challengeError(allowed.code);
  const pending = pendingChallenge(reason, now, leaseToken);
  const claimed = await updateAttemptGrade(userId, context.attemptId, storedAttemptGrade(context.original, pending), { leaseToken: allowed.reclaimToken });
  if (!claimed) throw challengeError("CHALLENGE_IN_PROGRESS");
  return pending;
}

/** Stores the completed challenge beside the original grade, if this request still holds the lease. */
export async function finishCheckpointChallenge(context: CheckpointChallengeContext, userId: string, pending: PendingChallenge, challenge: CheckpointChallenge): Promise<void> {
  if (!await updateAttemptGrade(userId, context.attemptId, storedAttemptGrade(context.original, challenge), { leaseToken: pending.leaseToken })) {
    throw challengeError("CHALLENGE_IN_PROGRESS");
  }
}

/** Best effort: removes this request's lease after a failed re-grade so the learner can retry. An expired lease is reclaimable anyway. */
export async function releaseCheckpointChallenge(context: CheckpointChallengeContext, userId: string, pending: PendingChallenge): Promise<void> {
  try {
    await updateAttemptGrade(userId, context.attemptId, storedAttemptGrade(context.original, null), { leaseToken: pending.leaseToken });
  } catch { /* The lease expires on its own. */ }
}

// ---------------------------------------------------------------------------------------------------------------
// Synthesis progress

const MAX_PROGRESS_WRITE_ATTEMPTS = 4;

/**
 * Applies a server-side change to a paper's saved progress with compare-and-set on `revision` and `updated_at`.
 * `mutate` sees the freshly loaded paper; it returns the new progress, null for no change, or throws to refuse.
 * The revision is left as is, so a tab saving concurrently is not sent into conflict; its save keeps the change.
 */
export async function mutateSavedProgress(userId: string, paperId: string, mutate: (paper: LearningPaper) => WorkspaceProgress | null): Promise<WorkspaceProgress | null> {
  for (let attempt = 0; attempt < MAX_PROGRESS_WRITE_ATTEMPTS; attempt += 1) {
    const paper = await loadOwnedLearningPaper(userId, paperId);
    const mutated = mutate(paper);
    if (mutated === null) return null;
    // The saved course summary is derived from progress, so every server write refreshes it.
    const progress = withCourseSummary(paper.sections, mutated);
    const { data, error } = await getDb().rows(
      `update public.paper_workspaces set progress = $5::jsonb, updated_at = now()
       where user_id = $1 and id = $2 and revision = $3 and updated_at = $4::timestamptz returning id`,
      [userId, paperId, paper.revision, paper.updatedAt, asJson(progress)],
    );
    if (error) throw error;
    if (data.length === 1) return progress;
  }
  throw challengeError("CHALLENGE_STORAGE_BUSY");
}
