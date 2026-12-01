import { z } from "zod";

export const QuestionTypeSchema = z.enum(["understanding", "mechanism", "application", "critique"]);
export const QuestionDifficultySchema = z.enum(["developing", "intermediate", "challenging"]);
export const MAX_SELECTED_SECTION_LENGTH = 100_000;

export const PaperSectionReferenceSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(200),
  order: z.number().int().positive(),
}).strict();

/**
 * Item limits shared by the Zod validator and the Gemini response schema (T0102, F157). When they differed, Gemini
 * could return one expected concept, which Zod then rejected, failing the whole set.
 */
export const QUESTION_LIMITS = {
  questions: 4,
  expectedConcepts: { min: 2, max: 6 },
  gradingRubric: { min: 2, max: 5 },
  researchQuestions: { max: 3 },
} as const;

const QuestionDraftSchema = z.object({
  type: QuestionTypeSchema,
  difficulty: QuestionDifficultySchema,
  question: z.string().trim().min(12).max(800),
  expectedConcepts: z.array(z.string().trim().min(3).max(300)).min(QUESTION_LIMITS.expectedConcepts.min).max(QUESTION_LIMITS.expectedConcepts.max),
  gradingRubric: z.array(z.string().trim().min(3).max(300)).min(QUESTION_LIMITS.gradingRubric.min).max(QUESTION_LIMITS.gradingRubric.max),
  hint: z.string().trim().min(3).max(240).optional(),
}).strict();

const ResearchQuestionDraftSchema = z.object({
  question: z.string().trim().min(12).max(800),
  rationale: z.string().trim().min(12).max(1000),
  researchGap: z.string().trim().min(12).max(1000),
  sourceEvidence: z.string().trim().min(12).max(500),
}).strict();

export const GeneratedQuestionDraftSetSchema = z.object({
  questions: z.array(QuestionDraftSchema).length(QUESTION_LIMITS.questions),
  researchQuestions: z.array(ResearchQuestionDraftSchema).max(QUESTION_LIMITS.researchQuestions.max).optional(),
}).strict().superRefine(({ questions }, context) => {
  const types = new Set(questions.map(({ type }) => type));
  if (types.size !== 4) {
    context.addIssue({ code: "custom", message: "Each question type must appear exactly once." });
  }

  const normalizedQuestions = questions.map(({ question }) => question.toLocaleLowerCase("en-US").replace(/[^a-z0-9]+/g, " ").trim());
  if (new Set(normalizedQuestions).size !== questions.length) {
    context.addIssue({ code: "custom", message: "Questions must be distinct." });
  }
});

export const QuestionSchema = QuestionDraftSchema.extend({
  id: z.string().uuid(),
  sourceSection: PaperSectionReferenceSchema,
});

export const QuestionSetSchema = z.object({
  sourceSection: PaperSectionReferenceSchema,
  questions: z.array(QuestionSchema).length(QUESTION_LIMITS.questions),
  researchQuestions: z.array(ResearchQuestionDraftSchema.extend({ sourceSection: PaperSectionReferenceSchema })).max(3).optional(),
}).strict();

export const SelectedSectionSchema = PaperSectionReferenceSchema.extend({
  content: z.string().trim().min(1).max(MAX_SELECTED_SECTION_LENGTH),
}).strict();

export type QuestionType = z.infer<typeof QuestionTypeSchema>;
export type QuestionDifficulty = z.infer<typeof QuestionDifficultySchema>;
export type Question = z.infer<typeof QuestionSchema>;
export type QuestionSet = z.infer<typeof QuestionSetSchema>;
export type SelectedSection = z.infer<typeof SelectedSectionSchema>;

/**
 * Gemini's REST structured-output schema is deliberately kept to its supported
 * JSON Schema subset. Zod remains the authoritative application validator.
 */
export const GEMINI_QUESTION_OUTPUT_SCHEMA = {
  type: "OBJECT",
  properties: {
    researchQuestions: {
      type: "ARRAY",
      maxItems: QUESTION_LIMITS.researchQuestions.max,
      items: {
        type: "OBJECT",
        properties: { question: { type: "STRING" }, rationale: { type: "STRING" }, researchGap: { type: "STRING" }, sourceEvidence: { type: "STRING" } },
        required: ["question", "rationale", "researchGap", "sourceEvidence"],
      },
    },
    questions: {
      type: "ARRAY",
      minItems: QUESTION_LIMITS.questions,
      maxItems: QUESTION_LIMITS.questions,
      items: {
        type: "OBJECT",
        properties: {
          type: { type: "STRING", enum: ["understanding", "mechanism", "application", "critique"] },
          difficulty: { type: "STRING", enum: ["developing", "intermediate", "challenging"] },
          question: { type: "STRING" },
          expectedConcepts: { type: "ARRAY", minItems: QUESTION_LIMITS.expectedConcepts.min, maxItems: QUESTION_LIMITS.expectedConcepts.max, items: { type: "STRING" } },
          gradingRubric: { type: "ARRAY", minItems: QUESTION_LIMITS.gradingRubric.min, maxItems: QUESTION_LIMITS.gradingRubric.max, items: { type: "STRING" } },
          hint: { type: "STRING" },
        },
        required: ["type", "difficulty", "question", "expectedConcepts", "gradingRubric"],
        propertyOrdering: ["type", "difficulty", "question", "expectedConcepts", "gradingRubric", "hint"],
      },
    },
  },
  required: ["questions", "researchQuestions"],
  propertyOrdering: ["researchQuestions", "questions"],
} as const;
