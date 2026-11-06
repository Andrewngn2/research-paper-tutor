import { z } from "zod";
import {
  CHALLENGE_INSTRUCTIONS, ChallengeDecisionSchema, ChallengeReasonSchema, InvalidChallengeOutputError,
  decisionMatchesScores, delimitChallengeReason, delimitLearnerAnswer, evaluateChallengeClaim, parseChallengeJson,
  pendingChallenge, type ChallengeClaim, type ChallengeVerdict, type PendingChallenge,
} from "./grade-challenge.ts";
import {
  GeneratedSynthesisGradeSchema, InvalidSynthesisOutputError, SYNTHESIS_PROMPTS, SynthesisChallengeSchema, SynthesisPartSchema,
  parseSynthesisGrade, sourceBlock, withoutChallenge,
  type SynthesisAnswer, type SynthesisChallenge, type SynthesisGrade, type SynthesisPart, type SynthesisProgress,
  type SynthesisRubricCriterion, type SynthesisSource,
} from "./synthesis.ts";

/**
 * T0033 challenges of synthesis grades. The challenge lives on the answer in `progress.synthesis`, but only the server
 * writes it: the challenge route reads the saved progress (never the request) to enforce one challenge per graded
 * answer, and progress saves keep the stored challenge whatever the client sends (`preserveServerChallenges`).
 */

export const SynthesisChallengeRequestSchema = z.object({
  kind: z.literal("synthesis"),
  paperId: z.string().regex(/^[a-f0-9]{64}$/),
  part: SynthesisPartSchema,
  /** The grade being challenged, so a grade replaced in another tab is not challenged by mistake. */
  gradedAt: z.string().datetime(),
  reason: ChallengeReasonSchema,
}).strict();
export type SynthesisChallengeRequest = z.infer<typeof SynthesisChallengeRequestSchema>;

export const SynthesisChallengeResponseSchema = z.object({
  kind: z.literal("synthesis"),
  part: SynthesisPartSchema,
  gradedAt: z.string().datetime(),
  challenge: SynthesisChallengeSchema,
}).strict();
export type SynthesisChallengeResponse = z.infer<typeof SynthesisChallengeResponseSchema>;

/** What the model returns for a synthesis challenge. */
export const SynthesisChallengeOutputSchema = z.object({
  decision: ChallengeDecisionSchema,
  explanation: z.string().trim().min(12).max(1200),
  regrade: GeneratedSynthesisGradeSchema,
}).strict();
export const SYNTHESIS_CHALLENGE_OUTPUT_SCHEMA = z.toJSONSchema(SynthesisChallengeOutputSchema);

/** Validates a synthesis challenge result: the re-grade's quotes are verified verbatim and the decision must fit the scores. */
export function parseSynthesisChallenge(raw: string, original: SynthesisGrade, sources: readonly SynthesisSource[]): ChallengeVerdict<SynthesisGrade> {
  const parsed = SynthesisChallengeOutputSchema.safeParse(parseChallengeJson(raw));
  if (!parsed.success) throw new InvalidChallengeOutputError("The challenge result did not match the required structure.");
  let regrade: SynthesisGrade;
  try {
    regrade = parseSynthesisGrade(JSON.stringify(parsed.data.regrade), original.maxScore, sources);
  } catch (error: unknown) {
    if (error instanceof InvalidSynthesisOutputError) throw new InvalidChallengeOutputError(error.message);
    throw error;
  }
  if (!decisionMatchesScores(original, parsed.data.decision, regrade)) throw new InvalidChallengeOutputError("The decision does not match the scores.");
  return { decision: parsed.data.decision, explanation: parsed.data.explanation, regrade };
}

export type SynthesisChallengeInput = {
  part: SynthesisPart;
  answer: string;
  criteria: readonly SynthesisRubricCriterion[];
  sources: readonly SynthesisSource[];
  original: SynthesisGrade;
  reason: string;
};

export function buildSynthesisChallengePrompt({ part, answer, criteria, sources, original, reason }: SynthesisChallengeInput): string {
  return [
    CHALLENGE_INSTRUCTIONS,
    `Part: ${SYNTHESIS_PROMPTS[part].label}. Question asked: ${SYNTHESIS_PROMPTS[part].prompt}`,
    `Rubric (${criteria.length} criteria):\n${criteria.map(({ criterion, sourceQuote }, index) => `${index + 1}. ${criterion}\n   Paper support: "${sourceQuote}"`).join("\n")}`,
    `Grading rules (unchanged from the earlier grade): award one point per criterion met, including correct paraphrases; do not require matching wording or add requirements beyond the rubric. maxScore must equal ${criteria.length}.`,
    "regrade: the full grade. feedback in plain, encouraging language for a beginner; missingPoints: rubric ideas the answer lacks; misconceptions only when the excerpts support that judgment; supportingQuotes: up to three EXACT contiguous quotes (12-400 characters) copied from the paper excerpts, each with a short explanation; generalKnowledge: anything your feedback relies on that the excerpts do not state, otherwise null.",
    ...sources.map(sourceBlock),
    `Earlier grade: ${original.score} / ${original.maxScore}.\nEarlier feedback: ${original.feedback}\nEarlier missing points: ${original.missingPoints.join("; ") || "none"}`,
    `Learner answer:\n${delimitLearnerAnswer(answer)}`,
    `Learner reason for the challenge:\n${delimitChallengeReason(reason)}`,
  ].join("\n\n");
}

export type SynthesisClaimError = Extract<ChallengeClaim, { ok: false }>["code"] | "CHALLENGE_NOT_AVAILABLE" | "GRADE_CHANGED";

/** The saved, graded answer a challenge applies to, or why it cannot be challenged. */
export function challengeableSynthesisAnswer(
  synthesis: SynthesisProgress | undefined, part: SynthesisPart, gradedAt: string,
): { ok: true; answer: SynthesisAnswer & { grade: SynthesisGrade; gradedAnswer: string } } | { ok: false; code: "CHALLENGE_NOT_AVAILABLE" | "GRADE_CHANGED" } {
  const answer = synthesis?.answers[part];
  if (!answer?.grade || answer.gradedAnswer === null || answer.gradedAt === null || !synthesis?.rubric || answer.rubricId !== synthesis.rubric.id) {
    return { ok: false, code: "CHALLENGE_NOT_AVAILABLE" };
  }
  if (Date.parse(answer.gradedAt) !== Date.parse(gradedAt)) return { ok: false, code: "GRADE_CHANGED" };
  return { ok: true, answer: { ...answer, grade: answer.grade, gradedAnswer: answer.gradedAnswer } };
}

function withAnswer(synthesis: SynthesisProgress, part: SynthesisPart, answer: SynthesisAnswer): SynthesisProgress {
  return { ...synthesis, answers: { ...synthesis.answers, [part]: answer } };
}

/** Claims the single challenge for a saved grade by recording a pending lease, or says why it cannot. */
export function claimSynthesisChallenge(
  synthesis: SynthesisProgress | undefined, part: SynthesisPart,
  claim: { gradedAt: string; reason: string; now: Date; leaseToken: string },
): { ok: true; synthesis: SynthesisProgress; pending: PendingChallenge } | { ok: false; code: SynthesisClaimError } {
  const target = challengeableSynthesisAnswer(synthesis, part, claim.gradedAt);
  if (!target.ok || !synthesis) return { ok: false, code: target.ok ? "CHALLENGE_NOT_AVAILABLE" : target.code };
  const allowed = evaluateChallengeClaim(target.answer.challenge, claim.now);
  if (!allowed.ok) return allowed;
  const pending = pendingChallenge(claim.reason, claim.now, claim.leaseToken);
  return { ok: true, pending, synthesis: withAnswer(synthesis, part, { ...target.answer, challenge: pending }) };
}

function pendingWithToken(synthesis: SynthesisProgress | undefined, part: SynthesisPart, leaseToken: string): SynthesisAnswer | null {
  const answer = synthesis?.answers[part];
  return answer?.challenge?.status === "pending" && answer.challenge.leaseToken === leaseToken ? answer : null;
}

/** Replaces this request's pending lease with the completed challenge; null when the lease is gone (grade replaced or reclaimed). */
export function finishSynthesisChallenge(
  synthesis: SynthesisProgress | undefined, part: SynthesisPart, leaseToken: string, challenge: SynthesisChallenge,
): SynthesisProgress | null {
  const answer = pendingWithToken(synthesis, part, leaseToken);
  return answer && synthesis ? withAnswer(synthesis, part, { ...answer, challenge }) : null;
}

/** Removes this request's pending lease after a failed re-grade so the learner can retry; null when there is nothing to release. */
export function releaseSynthesisChallenge(synthesis: SynthesisProgress | undefined, part: SynthesisPart, leaseToken: string): SynthesisProgress | null {
  const answer = pendingWithToken(synthesis, part, leaseToken);
  return answer && synthesis ? withAnswer(synthesis, part, withoutChallenge(answer)) : null;
}

/**
 * Challenges are server-owned. On every progress save, each answer keeps the stored challenge while it still has the
 * stored grade (same `gradedAt`), and any challenge the client sent is otherwise discarded. A new grade therefore
 * starts without a challenge, and a client can neither invent, edit nor erase one for the grade it applies to.
 */
export function preserveServerChallenges(stored: SynthesisProgress | undefined, incoming: SynthesisProgress | undefined): SynthesisProgress | undefined {
  if (!incoming) return incoming;
  const answers: SynthesisProgress["answers"] = {};
  for (const part of SynthesisPartSchema.options) {
    const answer = incoming.answers[part];
    if (!answer) continue;
    const saved = stored?.answers[part];
    const keep = saved?.challenge && saved.gradedAt !== null && saved.gradedAt === answer.gradedAt ? saved.challenge : undefined;
    answers[part] = keep ? { ...withoutChallenge(answer), challenge: keep } : withoutChallenge(answer);
  }
  return { ...incoming, answers };
}

/** Applies a completed challenge returned by the server to local progress, if the answer still has that grade. */
export function applySynthesisChallenge(synthesis: SynthesisProgress | undefined, response: SynthesisChallengeResponse): SynthesisProgress | undefined {
  const answer = synthesis?.answers[response.part];
  if (!synthesis || !answer || answer.gradedAt === null || Date.parse(answer.gradedAt) !== Date.parse(response.gradedAt)) return synthesis;
  return withAnswer(synthesis, response.part, { ...answer, challenge: response.challenge });
}
