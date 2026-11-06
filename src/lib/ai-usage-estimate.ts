import { QuestionTypeSchema } from "./questions.ts";
import type { LearningSection } from "./section-outline.ts";

/** An inclusive range of AI calls. */
export type CallRange = { min: number; max: number };

export type AiCallEstimate = {
  /** Included (kept) learning sections; a merged run counts once. */
  sections: number;
  minCalls: number;
  maxCalls: number;
};

/**
 * Calls per section, counted the way the server reserves them (one reservation per outbound Gemini call):
 * - Lesson: one guide call, plus one repair call when the first result fails validation (`generateSectionGuide`).
 * - Checkpoint questions: one call, plus up to two retries after provider 5xx errors (`generateSectionQuestions`,
 *   `QUESTION_GENERATION_RETRY_DELAYS_MS` in `src/lib/gemini.ts`).
 * - Grading: one call per checkpoint answer (`gradeSubmittedAnswer`).
 */
export const LESSON_CALLS: CallRange = { min: 1, max: 2 };
export const QUESTION_GENERATION_CALLS: CallRange = { min: 1, max: 3 };

/** A checkpoint has one question of each type (`GeneratedQuestionDraftSetSchema` requires each type exactly once). */
export const CHECKPOINT_QUESTIONS_PER_SECTION = QuestionTypeSchema.options.length;

/**
 * Allowance for the whole-paper synthesis (T0032): four prompts, each graded by one call, plus one call to
 * prepare the synthesis rubric. Counted once per paper, not per section.
 */
export const SYNTHESIS_CALLS: CallRange = { min: 4, max: 5 };

/**
 * Approximate AI calls to learn the included sections once:
 *
 *   min = sections × (lesson.min + questions.min + checkpoint questions) + synthesis.min
 *   max = sections × (lesson.max + questions.max + checkpoint questions) + synthesis.max
 *
 * With the current constants that is 6 to 9 calls per section, plus 4 to 5 for the synthesis.
 * Not counted: the optional lesson writing answer, regrading a changed answer, questions asked in the reader,
 * and lessons or questions already saved for a section (which cost nothing to reopen).
 */
export function estimateAiCalls(includedSections: readonly LearningSection[]): AiCallEstimate {
  const sections = includedSections.length;
  if (sections === 0) return { sections: 0, minCalls: 0, maxCalls: 0 };
  const perSection = (bound: keyof CallRange) => LESSON_CALLS[bound] + QUESTION_GENERATION_CALLS[bound] + CHECKPOINT_QUESTIONS_PER_SECTION;
  return {
    sections,
    minCalls: sections * perSection("min") + SYNTHESIS_CALLS.min,
    maxCalls: sections * perSection("max") + SYNTHESIS_CALLS.max,
  };
}

/** Days needed at a daily limit, rounded up. Returns null when the limit is unknown or not a positive integer. */
export function estimateDays(estimate: AiCallEstimate, dailyLimit: number | null): CallRange | null {
  if (dailyLimit === null || !Number.isSafeInteger(dailyLimit) || dailyLimit < 1) return null;
  return { min: Math.ceil(estimate.minCalls / dailyLimit), max: Math.ceil(estimate.maxCalls / dailyLimit) };
}

function formatRange({ min, max }: CallRange): string {
  return min === max ? min.toLocaleString("en-US") : `${min.toLocaleString("en-US")}–${max.toLocaleString("en-US")}`;
}

/**
 * The estimate sentence for the outline. The days figure is left out when the daily limit is unknown,
 * for example when `GET /api/usage` failed.
 */
export function describeAiCallEstimate(estimate: AiCallEstimate, dailyLimit: number | null): string {
  const calls = `About ${formatRange({ min: estimate.minCalls, max: estimate.maxCalls })} AI requests for ${estimate.sections} section${estimate.sections === 1 ? "" : "s"} and the final synthesis`;
  const days = estimateDays(estimate, dailyLimit);
  if (!days || dailyLimit === null) return `${calls}.`;
  return `${calls}, roughly ${formatRange(days)} day${days.max === 1 ? "" : "s"} at your daily limit of ${dailyLimit.toLocaleString("en-US")}.`;
}
