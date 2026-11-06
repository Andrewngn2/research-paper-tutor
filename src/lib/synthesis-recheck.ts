import { z } from "zod";
import {
  SYNTHESIS_ANSWER_MAX, SYNTHESIS_PARTS, SynthesisGradeSchema, SynthesisPartSchema, SynthesisRecheckPreviousSchema,
  synthesisGradeOfRecord, type SynthesisAnswer, type SynthesisPart, type SynthesisProgress, type SynthesisRecheck, type SynthesisRubric,
} from "./synthesis.ts";

/**
 * T0036 delayed synthesis re-check. Once a paper's synthesis has been complete for 3 days, one part is asked again
 * without showing the earlier answer, graded with the same rubric, then compared with the earlier answer and grade.
 * Pure functions with an injected clock (`now`), shared by the client, the grading route and the paper list.
 */

export const RECHECK_DELAY_MS = 3 * 24 * 60 * 60 * 1000;

export type RecheckTiming = "not-due" | "due" | "postponed" | "answered" | "dismissed";

function time(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const value = Date.parse(iso);
  return Number.isNaN(value) ? null : value;
}

/** Where the re-check stands. Unanswered re-checks never expire; only an answer or a dismissal closes one. */
export function recheckTiming(completedAt: string | null | undefined, recheck: SynthesisRecheck | undefined, now: Date): RecheckTiming {
  if (recheck?.grade != null) return "answered";
  if (recheck?.dismissedAt != null) return "dismissed";
  const completed = time(completedAt);
  if (completed === null || now.getTime() - completed < RECHECK_DELAY_MS) return "not-due";
  const postponedUntil = time(recheck?.postponedUntil);
  return postponedUntil !== null && now.getTime() < postponedUntil ? "postponed" : "due";
}

/**
 * The part to ask again: the lowest score as a fraction of its maximum. Among tied lowest parts the limitation wins;
 * without it, the latest tied part in prompt order. Null when no part has a grade.
 */
export function chooseRecheckPart(answers: SynthesisProgress["answers"]): SynthesisPart | null {
  const graded = SYNTHESIS_PARTS.flatMap((part) => {
    // A completed challenge's re-grade is the score of record (T0033).
    const grade = synthesisGradeOfRecord(answers[part]);
    return grade ? [{ part, score: grade.score, max: grade.maxScore }] : [];
  });
  // Cross-multiplying compares score / max without floating point.
  const lowest = graded.filter((candidate) => graded.every((other) => candidate.score * other.max <= other.score * candidate.max));
  if (lowest.length === 0) return null;
  return lowest.some(({ part }) => part === "limitation") ? "limitation" : lowest[lowest.length - 1].part;
}

export type RecheckStatus =
  | { kind: "not-due" }
  | { kind: "dismissed" }
  | { kind: "due"; part: SynthesisPart; recheck: SynthesisRecheck | null }
  | { kind: "postponed"; part: SynthesisPart; recheck: SynthesisRecheck | null }
  | { kind: "answered"; recheck: SynthesisRecheck };

/** The workspace view of the re-check: its timing plus the part to ask (the saved part once the record exists). */
export function recheckStatus(synthesis: SynthesisProgress | undefined, now: Date): RecheckStatus {
  const recheck = synthesis?.recheck;
  const timing = recheckTiming(synthesis?.completedAt, recheck, now);
  if (timing === "answered") return recheck ? { kind: "answered", recheck } : { kind: "not-due" };
  if (timing === "not-due") return { kind: "not-due" };
  if (timing === "dismissed") return { kind: "dismissed" };
  const part = recheck?.part ?? chooseRecheckPart(synthesis?.answers ?? {});
  return part ? { kind: timing, part, recheck: recheck ?? null } : { kind: "not-due" };
}

/** The start of the calendar day after `now` in the learner's time zone; a postponed re-check reappears then. */
export function startOfNextLocalDay(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
}

/** Returns the saved re-check record, creating it with the chosen part on the learner's first action. */
function ensureRecheck(synthesis: SynthesisProgress, now: Date): SynthesisRecheck | null {
  if (synthesis.recheck) return synthesis.recheck;
  const part = chooseRecheckPart(synthesis.answers);
  if (!part) return null;
  return { part, createdAt: now.toISOString(), postponedUntil: null, dismissedAt: null, draft: "", answer: null, grade: null, gradedAt: null, rubricId: null, previous: null };
}

function updateOpenRecheck(synthesis: SynthesisProgress | undefined, now: Date, update: (recheck: SynthesisRecheck) => SynthesisRecheck): SynthesisProgress | undefined {
  if (!synthesis) return synthesis;
  const status = recheckTiming(synthesis.completedAt, synthesis.recheck, now);
  if (status !== "due" && status !== "postponed") return synthesis;
  const recheck = ensureRecheck(synthesis, now);
  return recheck ? { ...synthesis, recheck: update(recheck) } : synthesis;
}

/** Creates the record (fixing the part) without other changes, so it can be saved before grading. */
export function beginRecheck(synthesis: SynthesisProgress | undefined, now: Date): SynthesisProgress | undefined {
  return updateOpenRecheck(synthesis, now, (recheck) => recheck);
}

export function setRecheckDraft(synthesis: SynthesisProgress | undefined, draft: string, now: Date): SynthesisProgress | undefined {
  return updateOpenRecheck(synthesis, now, (recheck) => ({ ...recheck, draft: draft.slice(0, SYNTHESIS_ANSWER_MAX) }));
}

/** Hides the re-check until the learner's next calendar day. */
export function postponeRecheck(synthesis: SynthesisProgress | undefined, now: Date): SynthesisProgress | undefined {
  return updateOpenRecheck(synthesis, now, (recheck) => ({ ...recheck, postponedUntil: startOfNextLocalDay(now).toISOString() }));
}

/** Shows a postponed re-check again now, at the learner's request. */
export function resumeRecheck(synthesis: SynthesisProgress | undefined, now: Date): SynthesisProgress | undefined {
  return updateOpenRecheck(synthesis, now, (recheck) => ({ ...recheck, postponedUntil: null }));
}

/** Closes the re-check for this paper for good. */
export function dismissRecheck(synthesis: SynthesisProgress | undefined, now: Date): SynthesisProgress | undefined {
  return updateOpenRecheck(synthesis, now, (recheck) => ({ ...recheck, dismissedAt: now.toISOString() }));
}

/** `POST /api/synthesis/recheck` body. The part is read from saved progress, never from the request. */
export const RecheckGradeRequestSchema = z.object({
  paperId: z.string().regex(/^[a-f0-9]{64}$/),
  answer: z.string().trim().min(1).max(SYNTHESIS_ANSWER_MAX),
}).strict();

/** `POST /api/synthesis/recheck` success body. */
export const RecheckGradeResponseSchema = z.object({
  part: SynthesisPartSchema,
  rubricId: z.string().uuid(),
  grade: SynthesisGradeSchema,
  gradedAt: z.string().datetime(),
  previous: SynthesisRecheckPreviousSchema,
}).strict();
export type RecheckGradeResponse = z.infer<typeof RecheckGradeResponseSchema>;

/** Saves a re-check grade for the answer that was submitted. A closed re-check is never overwritten. */
export function recordRecheckGrade(synthesis: SynthesisProgress | undefined, result: { submitted: string; response: RecheckGradeResponse }): SynthesisProgress | undefined {
  const recheck = synthesis?.recheck;
  if (!synthesis || !recheck || recheck.grade != null || recheck.dismissedAt != null) return synthesis;
  const { part, rubricId, grade, gradedAt, previous } = result.response;
  return { ...synthesis, recheck: { ...recheck, part, draft: result.submitted, answer: result.submitted, grade, gradedAt, rubricId, previous, postponedUntil: null } };
}

export type RecheckGradingTarget =
  | { ok: true; part: SynthesisPart; rubric: SynthesisRubric; previous: z.infer<typeof SynthesisRecheckPreviousSchema> }
  | { ok: false; code: "RECHECK_NOT_DUE" | "RECHECK_CLOSED" | "RECHECK_NOT_STARTED" | "RECHECK_UNAVAILABLE"; message: string };

/**
 * Server-side gate for grading a re-check, read from the paper's saved progress: due, its record saved, not yet
 * answered or dismissed (at most one per paper), and the earlier graded answer and rubric present.
 */
export function recheckGradingTarget(synthesis: SynthesisProgress | undefined, now: Date): RecheckGradingTarget {
  const timing = recheckTiming(synthesis?.completedAt, synthesis?.recheck, now);
  if (timing === "answered" || timing === "dismissed") return { ok: false, code: "RECHECK_CLOSED", message: "This paper’s re-check is already finished." };
  if (timing === "not-due") return { ok: false, code: "RECHECK_NOT_DUE", message: "This paper’s re-check is not available yet." };
  const recheck = synthesis?.recheck;
  if (!synthesis || !recheck) return { ok: false, code: "RECHECK_NOT_STARTED", message: "Your re-check was not saved yet. Wait for your work to save, then try again." };
  const earlier: SynthesisAnswer | undefined = synthesis.answers[recheck.part];
  if (!synthesis.rubric || !earlier?.grade || earlier.gradedAnswer === null) {
    return { ok: false, code: "RECHECK_UNAVAILABLE", message: "This paper’s earlier synthesis grade could not be found." };
  }
  // Compared with the score of record: a completed challenge's re-grade (T0033), otherwise the original grade.
  return { ok: true, part: recheck.part, rubric: synthesis.rubric, previous: { answer: earlier.gradedAnswer, grade: synthesisGradeOfRecord(earlier) ?? earlier.grade, gradedAt: earlier.gradedAt } };
}

/**
 * Keeps a closed (answered or dismissed) saved re-check when progress is saved, so a stale tab or a hand-written
 * progress body cannot erase it and earn a second re-check. Open re-checks follow the incoming progress.
 */
export function preserveClosedRecheck(saved: SynthesisProgress | undefined, incoming: SynthesisProgress | undefined): SynthesisProgress | undefined {
  const closed = saved?.recheck;
  if (!saved || !closed || (closed.grade == null && closed.dismissedAt == null)) return incoming;
  return { ...(incoming ?? saved), recheck: closed };
}

// ---------------------------------------------------------------------------------------------------------------
// Paper list summary (Home prompt and Results comparison)

const SummaryAnswerSchema = z.object({
  answer: z.string().max(SYNTHESIS_ANSWER_MAX),
  score: z.number().int().min(0),
  maxScore: z.number().int().min(1),
  gradedAt: z.string().datetime().nullable(),
}).strict();

export const RecheckSummarySchema = z.object({
  due: z.boolean(),
  result: z.object({ part: SynthesisPartSchema, previous: SummaryAnswerSchema, recheck: SummaryAnswerSchema }).strict().nullable(),
}).strict();
export type RecheckSummary = z.infer<typeof RecheckSummarySchema>;

/** The compact re-check state sent with a paper summary; undefined when there is nothing to show. */
export function summarizeRecheck(completedAt: string | null | undefined, recheck: SynthesisRecheck | undefined, now: Date): RecheckSummary | undefined {
  const timing = recheckTiming(completedAt, recheck, now);
  if (timing === "due") return { due: true, result: null };
  if (timing !== "answered" || !recheck?.grade || !recheck.previous || recheck.answer === null) return undefined;
  return {
    due: false,
    result: {
      part: recheck.part,
      previous: { answer: recheck.previous.answer, score: recheck.previous.grade.score, maxScore: recheck.previous.grade.maxScore, gradedAt: recheck.previous.gradedAt },
      recheck: { answer: recheck.answer, score: recheck.grade.score, maxScore: recheck.grade.maxScore, gradedAt: recheck.gradedAt },
    },
  };
}

/** Replaces the open paper's list summary with one derived from its live progress, so Home and Results update at once. */
export function withLiveRecheck<T extends { id: string; recheck?: RecheckSummary }>(
  papers: readonly T[], openPaperId: string | null, synthesis: SynthesisProgress | undefined, now: Date,
): T[] {
  return papers.map((paper) => paper.id === openPaperId ? { ...paper, recheck: summarizeRecheck(synthesis?.completedAt, synthesis?.recheck, now) } : paper);
}
