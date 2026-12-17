import { z } from "zod";
import { BeginnerProgressSchema } from "./beginner-lesson.ts";
import { CourseSummarySchema } from "./course.ts";
import { ANSWER_MAX, AnswerGradeSchema } from "./grading.ts";
import { LEARNING_STAGES } from "./learning-flow.ts";
import { SavedPaperOrientationSchema, orientationMatchesPaper } from "./paper-orientation.ts";
import { MAX_READER_HISTORY, ReaderQuestionEntrySchema } from "./reader-questions.ts";
import { ResearchPaperMetadataSchema } from "./research-paper.ts";
import { SectionOutlineSchema, defaultSectionOutline, outlineMatchesSections, resolveLearningSection, type OutlineSourceSection } from "./section-outline.ts";
import { SynthesisProgressSchema } from "./synthesis.ts";
import { RecheckSummarySchema } from "./synthesis-recheck.ts";

export const MAX_PAPER_TEXT_LENGTH = 1_000_000;
export const MAX_ORIGINAL_PDF_BYTES = 20 * 1024 * 1024;
export const PAPER_PDF_BUCKET = "paper-originals";
export const PaperIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
const sectionId = z.string().min(1).max(120);

export const WorkspaceAnswerSchema = z.object({
  draft: z.string().max(ANSWER_MAX),
  submitted: z.string().max(ANSWER_MAX).nullable(),
  grade: AnswerGradeSchema.nullable(),
  gradedAnswer: z.string().max(ANSWER_MAX).nullable(),
  persistence: z.enum(["idle", "saved", "failed"]),
  /** T0033: the saved attempt for `grade`, so its grade can be challenged; absent in older progress. */
  attemptId: z.string().uuid().nullable().optional(),
  /** T0086: the checkpoint question set this answer was graded under; absent in older progress. */
  questionSetId: z.string().uuid().nullable().optional(),
  /** T0086: the re-grade from a completed challenge of `grade`; absent until challenged, and cleared on re-grade. */
  challengedGrade: AnswerGradeSchema.nullable().optional(),
}).strict();

export const SectionProgressSchema = z.object({
  beginner: z.record(z.string().uuid(), BeginnerProgressSchema).refine((versions) => Object.keys(versions).length <= 100, "Too many lesson versions.").optional(),
  readerQuestions: z.array(ReaderQuestionEntrySchema).max(MAX_READER_HISTORY).optional(),
  stage: z.enum(LEARNING_STAGES),
  questionIndex: z.number().int().min(0).max(3),
  activeView: z.enum(["guide", "questions"]),
  guideId: z.string().uuid().nullable(),
  questionSetId: z.string().uuid().nullable(),
  answers: z.record(z.string().uuid(), WorkspaceAnswerSchema).refine((answers) => Object.keys(answers).length <= 500, "Too many saved answers in one section."),
}).strict();

export const WorkspaceProgressSchema = z.object({
  sectionId: sectionId.nullable(),
  pdfPage: z.number().int().min(1).max(100_000),
  sections: z.record(sectionId, SectionProgressSchema).refine((sections) => Object.keys(sections).length <= 1_000, "Too many sections."),
  /** Absent in progress saved before T0029: every section is then included. */
  outline: SectionOutlineSchema.optional(),
  /** Absent until the learner opens the four-part synthesis (T0032). */
  synthesis: SynthesisProgressSchema.optional(),
  /** The "Before you read" orientation (T0034). Absent until the learner asks for it, and in older progress. */
  orientation: SavedPaperOrientationSchema.optional(),
  /**
   * T0086: the course's mastery per unit, recomputed by the server on every save; whatever the client sends is replaced.
   * Derived, so a malformed value is dropped rather than making the paper unloadable.
   */
  courseSummary: CourseSummarySchema.optional().catch(undefined),
}).strict();

export const SavedPaperSectionSchema = z.object({
  id: sectionId,
  title: z.string().min(1).max(200),
  order: z.number().int().positive(),
  content: z.string().max(MAX_PAPER_TEXT_LENGTH),
}).strict();

export const PaperSummarySchema = z.object({
  id: PaperIdSchema,
  filename: z.string().min(1).max(255),
  hasPdf: z.boolean(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  revision: z.number().int().nonnegative(),
  /** Paper list only: the delayed synthesis re-check is due, or its comparison once answered (T0036). */
  recheck: RecheckSummarySchema.optional(),
  /** Paper list only: the course's mastery per unit and paper test, for the Library mastery bar (T0086). */
  course: CourseSummarySchema.optional().catch(undefined),
}).strict();

export const PaperWorkspaceSchema = PaperSummarySchema.extend({
  metadata: ResearchPaperMetadataSchema.optional(),
  text: z.string().min(1).max(MAX_PAPER_TEXT_LENGTH),
  sections: z.array(SavedPaperSectionSchema).min(1).max(1_000),
  progress: WorkspaceProgressSchema,
}).strict();

export const CreatePaperWorkspaceSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  text: z.string().min(1).max(MAX_PAPER_TEXT_LENGTH).refine((text) => text.trim().length > 0, "The paper has no text."),
}).strict();

export const SaveWorkspaceProgressSchema = z.object({
  expectedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1),
  progress: WorkspaceProgressSchema,
}).strict();

export const PaperLibrarySchema = z.object({
  userId: z.string().uuid(),
  papers: z.array(PaperSummarySchema),
  nextCursor: PaperIdSchema.nullable(),
}).strict();

export type WorkspaceAnswer = z.infer<typeof WorkspaceAnswerSchema>;
export type SectionProgress = z.infer<typeof SectionProgressSchema>;
export type WorkspaceProgress = z.infer<typeof WorkspaceProgressSchema>;
export type PaperSummary = z.infer<typeof PaperSummarySchema>;
export type PaperWorkspace = z.infer<typeof PaperWorkspaceSchema>;

export function emptyWorkspaceAnswer(): WorkspaceAnswer {
  return { draft: "", submitted: null, grade: null, gradedAnswer: null, persistence: "idle" };
}

export function emptySectionProgress(): SectionProgress {
  return { stage: "PREVIEW", questionIndex: 0, activeView: "guide", guideId: null, questionSetId: null, answers: {} };
}

export function emptyWorkspaceProgress(): WorkspaceProgress {
  return { sectionId: null, pdfPage: 1, sections: {} };
}

/** A new paper's progress: nothing started, back matter skipped, and the outline waiting for review. */
export function initialWorkspaceProgress(sections: readonly OutlineSourceSection[]): WorkspaceProgress {
  return { ...emptyWorkspaceProgress(), outline: defaultSectionOutline(sections) };
}

/**
 * Progress may reference only sections belonging to the saved source version, or merged runs of them.
 * Progress kept for a merged run that was later unmerged stays valid, so merging again restores it.
 * A saved orientation must quote the saved sections it names.
 */
export function progressMatchesPaper(progress: WorkspaceProgress, sections: readonly OutlineSourceSection[]): boolean {
  const known = (id: string) => resolveLearningSection(sections, id) !== null;
  return (progress.sectionId === null || known(progress.sectionId))
    && Object.keys(progress.sections).every(known)
    && (progress.outline === undefined || outlineMatchesSections(progress.outline, sections))
    && (progress.orientation === undefined || orientationMatchesPaper(progress.orientation, sections));
}
