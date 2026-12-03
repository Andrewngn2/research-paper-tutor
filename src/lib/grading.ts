import { z } from "zod";
import { restoreUnescapedLatex } from "./latex-escapes.ts";

import { PaperSectionReferenceSchema, MAX_SELECTED_SECTION_LENGTH } from "./questions.ts";

/** The longest checkpoint answer, in characters. The draft, the saved attempt (and its SQL check) and grading all use it (T0123). */
export const ANSWER_MAX = 20_000;

const GradingTextSchema = z.string().trim().min(3).max(500);

export const AnswerGradingRequestSchema = z.object({
  question: z.string().trim().min(12).max(800),
  gradingRubric: z.array(GradingTextSchema).min(2).max(5),
  sourceSection: PaperSectionReferenceSchema.extend({
    content: z.string().trim().min(1).max(MAX_SELECTED_SECTION_LENGTH),
  }),
  answer: z.string().trim().min(1).max(ANSWER_MAX),
}).strict();

export const AnswerGradeSchema = z.object({
  score: z.number().int().min(0).max(5),
  maxScore: z.number().int().min(1).max(5),
  correctConcepts: z.array(GradingTextSchema).max(8),
  missingConcepts: z.array(GradingTextSchema).max(8),
  misconceptions: z.array(GradingTextSchema).max(8),
  feedback: z.string().trim().min(12).max(1200),
}).strict().superRefine((grade, context) => {
  if (grade.score > grade.maxScore) {
    context.addIssue({ code: "custom", message: "Score cannot exceed maximum score." });
  }
});

export const GEMINI_GRADING_OUTPUT_SCHEMA = {
  type: "OBJECT",
  properties: {
    score: { type: "INTEGER" },
    maxScore: { type: "INTEGER" },
    correctConcepts: { type: "ARRAY", items: { type: "STRING" } },
    missingConcepts: { type: "ARRAY", items: { type: "STRING" } },
    misconceptions: { type: "ARRAY", items: { type: "STRING" } },
    feedback: { type: "STRING" },
  },
  required: ["score", "maxScore", "correctConcepts", "missingConcepts", "misconceptions", "feedback"],
  propertyOrdering: ["score", "maxScore", "correctConcepts", "missingConcepts", "misconceptions", "feedback"],
} as const;

export type AnswerGradingRequest = z.infer<typeof AnswerGradingRequestSchema>;
export type AnswerGrade = z.infer<typeof AnswerGradeSchema>;

export class InvalidGradingOutputError extends Error {
  constructor() {
    super("The grading result did not match the required structure.");
    this.name = "InvalidGradingOutputError";
  }
}

export function parseAnswerGrade(text: string, expectedMaxScore: number): AnswerGrade {
  let candidate: unknown;
  try {
    // Feedback quoting the paper's math loses `\frac`, `\beta` and the like to JSON escapes otherwise (F156).
    candidate = restoreUnescapedLatex(JSON.parse(text));
  } catch {
    throw new InvalidGradingOutputError();
  }
  const parsed = AnswerGradeSchema.safeParse(candidate);
  if (!parsed.success || parsed.data.maxScore !== expectedMaxScore) {
    throw new InvalidGradingOutputError();
  }
  return parsed.data;
}
