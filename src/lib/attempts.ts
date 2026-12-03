import { z } from "zod";
import { ANSWER_MAX, AnswerGradeSchema, type AnswerGrade } from "./grading.ts";
import { CheckpointChallengeSchema, gradeOfRecord } from "./grade-challenge.ts";
import { PaperSectionReferenceSchema } from "./questions.ts";

export const SavedAttemptSchema = z.object({
  id: z.string().uuid(),
  paper: z.object({ id: z.string().min(1).max(128), filename: z.string().min(1).max(255) }).strict(),
  section: PaperSectionReferenceSchema,
  question: z.string().trim().min(12).max(800),
  answer: z.string().trim().min(1).max(ANSWER_MAX),
  /** The original grade; kept unchanged when the grade is challenged. */
  grade: AnswerGradeSchema,
  /** T0033: absent until the grade is challenged. Written only by the challenge route. */
  challenge: CheckpointChallengeSchema.optional(),
  createdAt: z.string().datetime({ offset: true }),
}).strict();

export const SaveAttemptRequestSchema = SavedAttemptSchema.omit({ id: true, createdAt: true, challenge: true });
export type SavedAttempt = z.infer<typeof SavedAttemptSchema>;
export type SaveAttemptRequest = z.infer<typeof SaveAttemptRequestSchema>;

/** The grade that counts toward results: a completed challenge's re-grade, otherwise the original grade. */
export function attemptGradeOfRecord(attempt: SavedAttempt): AnswerGrade {
  return gradeOfRecord(attempt.grade, attempt.challenge);
}

/**
 * The saved attempt for a checkpoint answer: by its recorded attempt id, or, for answers saved before T0033 recorded
 * one, the newest attempt with the same paper, section, question and answer text.
 */
export function findAttemptForAnswer(
  attempts: readonly SavedAttempt[],
  target: { attemptId?: string | null; paperId: string; sectionId: string; question: string; answer: string },
): SavedAttempt | null {
  if (target.attemptId) return attempts.find(({ id }) => id === target.attemptId) ?? null;
  const matches = attempts.filter((attempt) => attempt.paper.id === target.paperId && attempt.section.id === target.sectionId
    && attempt.question === target.question && attempt.answer === target.answer.trim());
  return matches.toSorted((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))[0] ?? null;
}
