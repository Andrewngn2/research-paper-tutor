import { z } from "zod";
import type { SavedAttempt } from "./attempts.ts";
import { PaperIdSchema } from "./paper-workspaces.ts";

/** Learner reports on AI-generated items. A flag points at an item by a stable reference and never copies paper text or answers. */
export const FLAG_NOTE_MAX = 500;
export const MAX_FLAG_ITEM_INDEX = 19;

export const CONTENT_FLAG_KINDS = ["lesson_term", "lesson_question", "checkpoint_question", "grading_feedback", "reader_answer"] as const;
export const FlagItemKindSchema = z.enum(CONTENT_FLAG_KINDS);
export const FlagReasonSchema = z.enum(["wrong", "confusing"]);
export type FlagItemKind = z.infer<typeof FlagItemKindSchema>;
export type FlagReason = z.infer<typeof FlagReasonSchema>;

/**
 * Where each kind's `sourceId` comes from. Generation-backed kinds name one immutable generation version and use
 * `itemIndex` to pick an item inside it; the other kinds name a single item, so their index is always 0.
 */
const GENERATION_KIND: Record<FlagItemKind, "guide" | "questions" | null> = {
  lesson_term: "guide",
  lesson_question: "guide",
  checkpoint_question: "questions",
  grading_feedback: null,
  reader_answer: null,
};

export function generationKindFor(kind: FlagItemKind): "guide" | "questions" | null {
  return GENERATION_KIND[kind];
}

const targetFields = {
  paperId: PaperIdSchema,
  sectionId: z.string().min(1).max(120),
  itemKind: FlagItemKindSchema,
  sourceId: z.string().uuid(),
  itemIndex: z.number().int().min(0).max(MAX_FLAG_ITEM_INDEX),
};
const singleItemIndex = (target: { itemKind: FlagItemKind; itemIndex: number }) => generationKindFor(target.itemKind) !== null || target.itemIndex === 0;
const singleItemMessage = { message: "This item has no position to choose.", path: ["itemIndex"] };

export const FlagTargetSchema = z.object(targetFields).strict().refine(singleItemIndex, singleItemMessage);
export type FlagTarget = z.infer<typeof FlagTargetSchema>;

/** A blank note is stored as no note. Length is checked after trimming. */
const NoteSchema = z.string().trim().max(FLAG_NOTE_MAX, `Notes can be up to ${FLAG_NOTE_MAX} characters.`).nullable()
  .transform((note) => note === null || note === "" ? null : note);

export const SaveFlagRequestSchema = z.object({ ...targetFields, reason: FlagReasonSchema, note: NoteSchema }).strict().refine(singleItemIndex, singleItemMessage);
export type SaveFlagRequest = z.infer<typeof SaveFlagRequestSchema>;

export const FlagListQuerySchema = z.object({ paperId: PaperIdSchema, sectionId: targetFields.sectionId }).strict();

export const ContentFlagSchema = z.object({
  ...targetFields,
  reason: FlagReasonSchema,
  note: z.string().min(1).max(FLAG_NOTE_MAX).nullable(),
  updatedAt: z.string().datetime({ offset: true }),
}).strict();
export type ContentFlag = z.infer<typeof ContentFlagSchema>;
export const ContentFlagListSchema = z.object({ flags: z.array(ContentFlagSchema) }).strict();

/** One flag per user per item: this key matches the table's unique constraint. */
export function flagKey(target: { itemKind: FlagItemKind; sourceId: string; itemIndex: number }): string {
  return `${target.itemKind}:${target.sourceId}:${target.itemIndex}`;
}

const lengthOf = z.array(z.unknown());
const LessonContentSchema = z.object({ beginner: z.object({ essentialTerms: lengthOf, moreTerms: lengthOf, questions: lengthOf }) });
const QuestionContentSchema = z.object({ questions: lengthOf });

/**
 * How many flaggable items of `kind` a saved generation holds. Lesson terms are numbered essential terms first, then
 * the extra terms. Returns 0 when the content has no such items (for example an older guide without a lesson).
 */
export function generationItemCount(kind: FlagItemKind, content: unknown): number {
  if (kind === "lesson_term" || kind === "lesson_question") {
    const parsed = LessonContentSchema.safeParse(content);
    if (!parsed.success) return 0;
    const { essentialTerms, moreTerms, questions } = parsed.data.beginner;
    return kind === "lesson_term" ? essentialTerms.length + moreTerms.length : questions.length;
  }
  if (kind === "checkpoint_question") {
    const parsed = QuestionContentSchema.safeParse(content);
    return parsed.success ? parsed.data.questions.length : 0;
  }
  return 0;
}

/**
 * The saved attempt that holds the grade on screen: same paper, section, question and graded answer, newest first.
 * Null until the attempt is saved, so grading feedback is only flaggable once it has a stable attempt ID.
 */
export function findGradedAttemptId(attempts: SavedAttempt[], match: { paperId: string; sectionId: string; question: string; answer: string | null }): string | null {
  if (match.answer === null) return null;
  // Saved attempts store the question and answer trimmed.
  const question = match.question.trim();
  const answer = match.answer.trim();
  let newest: SavedAttempt | null = null;
  for (const attempt of attempts) {
    if (attempt.paper.id !== match.paperId || attempt.section.id !== match.sectionId || attempt.question !== question || attempt.answer !== answer) continue;
    if (!newest || Date.parse(attempt.createdAt) > Date.parse(newest.createdAt)) newest = attempt;
  }
  return newest?.id ?? null;
}
