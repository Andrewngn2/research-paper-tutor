import { z } from "zod";
import { AnswerGradeSchema } from "./grading.ts";
import { PaperSectionReferenceSchema } from "./questions.ts";

export const SavedAttemptSchema = z.object({
  id: z.string().uuid(),
  paper: z.object({ id: z.string().min(1).max(128), filename: z.string().min(1).max(255) }).strict(),
  section: PaperSectionReferenceSchema,
  question: z.string().trim().min(12).max(800),
  answer: z.string().trim().min(1).max(20_000),
  grade: AnswerGradeSchema,
  createdAt: z.string().datetime({ offset: true }),
}).strict();

export const SaveAttemptRequestSchema = SavedAttemptSchema.omit({ id: true, createdAt: true });
export type SavedAttempt = z.infer<typeof SavedAttemptSchema>;
export type SaveAttemptRequest = z.infer<typeof SaveAttemptRequestSchema>;
