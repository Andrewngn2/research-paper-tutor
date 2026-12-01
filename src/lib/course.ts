import { z } from "zod";
import { CHECKPOINT_QUESTIONS_PER_SECTION } from "./ai-usage-estimate.ts";
import type { SavedAttempt } from "./attempts.ts";
import { LEARNING_STAGES } from "./learning-flow.ts";
import type { SectionProgress, WorkspaceAnswer, WorkspaceProgress } from "./paper-workspaces.ts";
import { buildSectionOutline, navigableSections, selectNavigableSectionId, type OutlineSourceSection } from "./section-outline.ts";

/** T0086: a paper as a course. Everything here is derived from saved progress and never stored. */
export const MASTERY_LEVELS = ["not-started", "familiar", "proficient", "mastered"] as const;
export type Mastery = (typeof MASTERY_LEVELS)[number];
export const PAPER_TEST_STATES = ["not-started", "in-progress", "graded", "recheck-passed"] as const;
export type PaperTestState = (typeof PAPER_TEST_STATES)[number];
export type LessonState = "not-started" | "in-progress" | "finished";
export type UnitCheck = { graded: number; total: number; averageShare: number | null; done: boolean; allAtLeastFour: boolean };
export type CourseUnit = { number: number; sectionId: string; title: string; memberIds: string[]; guideId: string | null; topicStatuses: ("known" | "learning" | "practiced" | "review" | null)[]; lesson: LessonState; check: UnitCheck; mastery: Mastery };
export const COURSE_UNIT_FILTERS = ["all", "not-started", "started", "familiar", "proficient", "mastered"] as const;
export type CourseUnitFilter = (typeof COURSE_UNIT_FILTERS)[number];

export function unitHasStarted(unit: CourseUnit): boolean {
  return unit.guideId !== null || unit.lesson !== "not-started" || unit.check.graded > 0;
}

export function filterCourseUnits(units: readonly CourseUnit[], filter: CourseUnitFilter): CourseUnit[] {
  if (filter === "all") return [...units];
  if (filter === "started") return units.filter(unitHasStarted);
  if (filter === "not-started") return units.filter((unit) => !unitHasStarted(unit));
  return units.filter((unit) => unit.mastery === filter);
}


/** A step inside one unit: its lesson or its unit check. */
export const UNIT_STEP_KINDS = ["lesson", "check"] as const;
export type UnitStepKind = (typeof UNIT_STEP_KINDS)[number];
const CourseStepSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(UNIT_STEP_KINDS), sectionId: z.string().min(1).max(120) }).strict(),
  z.object({ kind: z.literal("paper-test") }).strict(),
]);
export type CourseStep = z.infer<typeof CourseStepSchema>;
const Count = z.number().int().min(0).max(1_000);
/** One unit's numbers for the Results page, so the paper list never has to load whole papers. */
export const CourseUnitSummarySchema = z.object({
  sectionId: z.string().min(1).max(120),
  title: z.string().min(1).max(200),
  /** Known: passed the quick check. Learned: passed the after-check. Review: missed the after-check. Learning: missed the quick check, after-check not answered yet. Unchecked: not tried yet. */
  background: z.object({ known: Count, learned: Count, review: Count, learning: Count, unchecked: Count }).strict(),
  answers: z.object({ graded: Count, total: Count, averageShare: z.number().min(0).max(1).nullable() }).strict(),
}).strict();
export type CourseUnitSummary = z.infer<typeof CourseUnitSummarySchema>;
/**
 * Server-owned and derived. `details` and `upNext` are absent in summaries saved before the Results redesign (T0088).
 * They are optional extras: detail that does not parse, or does not line up with the units, is dropped and the
 * mastery bars are kept, so a later change to the detail shape never blanks a paper's progress.
 */
export const CourseSummarySchema = z.object({
  units: z.array(z.enum(MASTERY_LEVELS)).max(1_000),
  paperTest: z.enum(PAPER_TEST_STATES),
  details: z.array(CourseUnitSummarySchema).max(1_000).optional().catch(undefined),
  upNext: CourseStepSchema.nullable().optional().catch(undefined),
}).strict().transform(({ details, upNext, ...summary }) => ({
  ...summary,
  ...(details !== undefined && details.length === summary.units.length ? { details } : {}),
  ...(upNext !== undefined ? { upNext } : {}),
}));
export type CourseSummary = z.infer<typeof CourseSummarySchema>;
export type Course = { units: CourseUnit[]; paperTest: PaperTestState; upNext: CourseStep | null; summary: CourseSummary };

/** Tolerance for comparing score shares, so 0.7 computed from four grades still counts as 0.7. */
export const EPSILON = 1e-9;
/** A finished unit check at or above this share of the maximum score is Proficient (spec §6.3). */
export const PROFICIENT_SHARE = 0.7;
const FOUR_OUT_OF_FIVE = 0.8;

/** A graded answer's share of the maximum score; a completed challenge replaces the original grade. */
function share(answer: WorkspaceAnswer): number {
  const grade = answer.challengedGrade ?? answer.grade;
  return grade && answer.grade ? grade.score / answer.grade.maxScore : 0;
}

function lessonState(section: SectionProgress | undefined): LessonState {
  if (!section) return "not-started";
  const beginner = section.guideId === null ? undefined : section.beginner?.[section.guideId];
  const backgroundDone = beginner?.unitStep === undefined || (beginner.backgroundAttempts !== undefined && beginner.backgroundAttempts.every((attempt) => attempt.precheckCorrect === true || attempt.aftercheckCorrect !== null));
  // Reaching the recap once finishes the lesson; "Review answers" or the step tracker may move the step back later.
  if ((beginner?.step === "recap" || beginner?.reachedRecap === true) && backgroundDone) return "finished";
  if (section.guideId !== null && !beginner && LEARNING_STAGES.indexOf(section.stage) > LEARNING_STAGES.indexOf("READING")) return "finished";
  return section.guideId !== null ? "in-progress" : "not-started";
}

/** Graded answers for the section's current question set; unstamped legacy answers count when none are stamped. */
function countedAnswers(section: SectionProgress | undefined): WorkspaceAnswer[] {
  const gradedAnswers = Object.values(section?.answers ?? {}).filter((answer) => answer.grade !== null);
  if (!section) return gradedAnswers;
  const anyStamped = Object.values(section.answers).some((answer) => answer.questionSetId);
  return anyStamped ? gradedAnswers.filter((answer) => answer.questionSetId === section.questionSetId) : gradedAnswers;
}

function checkOf(section: SectionProgress | undefined): UnitCheck {
  const counted = countedAnswers(section);
  const total = CHECKPOINT_QUESTIONS_PER_SECTION;
  const graded = counted.length;
  const sum = counted.reduce((acc, answer) => acc + share(answer), 0);
  return {
    graded, total,
    averageShare: graded === 0 ? null : sum / Math.max(total, graded),
    done: graded >= total,
    allAtLeastFour: graded > 0 && counted.every((answer) => share(answer) >= FOUR_OUT_OF_FIVE - EPSILON),
  };
}

function masteryOf(section: SectionProgress | undefined, lesson: LessonState, check: UnitCheck): Mastery {
  const proficient = lesson === "finished" && check.done && check.averageShare !== null && check.averageShare >= PROFICIENT_SHARE - EPSILON;
  const beginner = section?.guideId ? section.beginner?.[section.guideId] : undefined;
  const backgroundStrong = beginner?.unitStep === undefined || beginner.backgroundAttempts?.every((attempt) => attempt.precheckCorrect === true || attempt.aftercheckCorrect === true);
  if (proficient && check.allAtLeastFour && backgroundStrong) return "mastered";
  if (proficient) return "proficient";
  const anyGraded = Object.values(section?.answers ?? {}).some((answer) => answer.grade !== null);
  return lesson !== "not-started" || anyGraded ? "familiar" : "not-started";
}

function topicStatuses(section: SectionProgress | undefined): CourseUnit["topicStatuses"] {
  const current = section?.guideId ? section.beginner?.[section.guideId] : undefined;
  return (current?.backgroundAttempts ?? []).map((attempt) => {
    if (attempt.precheckCorrect === true) return "known";
    if (attempt.aftercheckCorrect === true) return "practiced";
    if (attempt.aftercheckCorrect === false) return "review";
    return attempt.precheckCorrect === false ? "learning" : null;
  });
}

function paperTestOf(synthesis: WorkspaceProgress["synthesis"]): PaperTestState {
  if (!synthesis?.startedAt) return "not-started";
  if (synthesis.completedAt === null) return "in-progress";
  const { grade, previous } = synthesis.recheck ?? {};
  if (grade && previous && grade.score / grade.maxScore >= previous.grade.score / previous.grade.maxScore) return "recheck-passed";
  return "graded";
}

/**
 * The next step, starting from the unit the learner most recently opened (`recentSectionId`) and wrapping to the start.
 * Within a unit the lesson comes before its check; once every unit is complete, the paper test.
 */
function upNextOf(units: readonly CourseUnit[], paperTest: PaperTestState, recentSectionId: string | null): CourseStep | null {
  const start = Math.max(0, units.findIndex((unit) => unit.sectionId === recentSectionId));
  const ordered = [...units.slice(start), ...units.slice(0, start)];
  const unit = ordered.find((candidate) => candidate.lesson !== "finished" || !candidate.check.done);
  if (unit) return { kind: unit.lesson !== "finished" ? "lesson" : "check", sectionId: unit.sectionId };
  return paperTest === "graded" || paperTest === "recheck-passed" ? null : { kind: "paper-test" };
}

export function buildCourse(input: { sections: readonly OutlineSourceSection[]; progress: WorkspaceProgress }): Course {
  const entries = buildSectionOutline(input.sections, input.progress.outline);
  const included = entries.filter(({ skipped }) => !skipped);
  const units = navigableSections(entries).map((learning, index): CourseUnit => {
    const section = input.progress.sections[learning.id];
    const lesson = lessonState(section);
    const check = checkOf(section);
    return { number: index + 1, sectionId: learning.id, title: learning.title, memberIds: included[index].memberIds, guideId: section?.guideId ?? null, topicStatuses: topicStatuses(section), lesson, check, mastery: masteryOf(section, lesson, check) };
  });
  const paperTest = paperTestOf(input.progress.synthesis);
  const recentSectionId = selectNavigableSectionId(entries, input.progress.sectionId);
  const upNext = upNextOf(units, paperTest, input.progress.sectionId === null ? null : recentSectionId);
  return { units, paperTest, upNext, summary: { units: units.map((unit) => unit.mastery), paperTest, details: units.map(unitSummary), upNext } };
}

function unitSummary(unit: CourseUnit): CourseUnitSummary {
  const count = (status: CourseUnit["topicStatuses"][number]) => unit.topicStatuses.filter((topic) => topic === status).length;
  return {
    sectionId: unit.sectionId,
    title: unit.title,
    background: { known: count("known"), learned: count("practiced"), review: count("review"), learning: count("learning"), unchecked: count(null) },
    answers: { graded: unit.check.graded, total: unit.check.total, averageShare: unit.check.averageShare === null ? null : Math.min(1, Math.max(0, unit.check.averageShare)) },
  };
}

/** The progress with `courseSummary` recomputed from the paper, whatever the incoming value was (server-owned). */
export function withCourseSummary(sections: readonly OutlineSourceSection[], progress: WorkspaceProgress): WorkspaceProgress {
  return { ...progress, courseSummary: buildCourse({ sections, progress }).summary };
}

/** The paper list's `progress->courseSummary` column as a summary, or undefined when absent or malformed. */
export function courseFromListColumn(value: unknown): CourseSummary | undefined {
  return CourseSummarySchema.safeParse(value).data;
}

/**
 * Brings older saved answers up to what the course counts, or null when nothing changes (so a caller writes once).
 * - Graded answers to the current question set (`questionIds`, known once that set has loaded) that carry no
 *   `questionSetId` are stamped with the section's, so one re-grade does not stop the rest of a pre-T0086 set counting.
 * - A graded answer whose saved attempt has a completed challenge gets that re-grade as `challengedGrade`, also when
 *   the challenge finished in another tab or session.
 */
export function hydrateSectionAnswers(
  section: SectionProgress,
  questionIds: readonly string[] | null,
  attempts: readonly Pick<SavedAttempt, "id" | "challenge">[],
): SectionProgress | null {
  let changed = false;
  const answers = Object.fromEntries(Object.entries(section.answers).map(([questionId, answer]): [string, WorkspaceAnswer] => {
    if (answer.grade === null) return [questionId, answer];
    let next = answer;
    if (section.questionSetId && !answer.questionSetId && questionIds?.includes(questionId)) next = { ...next, questionSetId: section.questionSetId };
    const challenge = answer.attemptId ? attempts.find(({ id }) => id === answer.attemptId)?.challenge : undefined;
    if (challenge?.status === "complete" && !jsonEqual(answer.challengedGrade, challenge.regrade)) next = { ...next, challengedGrade: challenge.regrade };
    if (next !== answer) changed = true;
    return [questionId, next];
  }));
  return changed ? { ...section, answers } : null;
}

/** Deep equality for parsed JSON (no node:util, so this module stays safe for client bundles); undefined keys count as absent. */
function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const left = Object.entries(a).filter(([, value]) => value !== undefined);
  const right = Object.entries(b).filter(([, value]) => value !== undefined);
  return left.length === right.length && left.every(([key, value]) => jsonEqual(value, (b as Record<string, unknown>)[key]));
}

/**
 * The progress with a finished checkpoint challenge's re-grade on the answer saved as `attemptId` (F128), so the saved
 * course summary reflects it even when the learner's tab closed before the result came back. Null when no answer has
 * that attempt or it already carries this re-grade, so a caller writes nothing.
 */
export function withChallengedGrade(progress: WorkspaceProgress, attemptId: string, regrade: NonNullable<WorkspaceAnswer["challengedGrade"]>): WorkspaceProgress | null {
  for (const [sectionId, section] of Object.entries(progress.sections)) {
    const entry = Object.entries(section.answers).find(([, answer]) => answer.attemptId === attemptId && answer.grade !== null);
    if (!entry) continue;
    const [questionId, answer] = entry;
    if (jsonEqual(answer.challengedGrade, regrade)) return null;
    return { ...progress, sections: { ...progress.sections, [sectionId]: { ...section, answers: { ...section.answers, [questionId]: { ...answer, challengedGrade: regrade } } } } };
  }
  return null;
}

/**
 * Incoming progress with re-grades the server wrote kept (F128): an answer that still belongs to the same saved attempt
 * keeps the stored `challengedGrade` when the client sent none. An answer re-graded since has a new or cleared attempt
 * id, so nothing is kept for it. Returns `incoming` itself when there is nothing to keep.
 */
export function keepServerChallengedGrades(stored: WorkspaceProgress, incoming: WorkspaceProgress): WorkspaceProgress {
  let sections: WorkspaceProgress["sections"] | null = null;
  for (const [sectionId, section] of Object.entries(incoming.sections)) {
    for (const [questionId, answer] of Object.entries(section.answers)) {
      const kept = stored.sections[sectionId]?.answers[questionId];
      if (!kept?.challengedGrade || answer.challengedGrade || !answer.attemptId || answer.attemptId !== kept.attemptId) continue;
      sections ??= { ...incoming.sections };
      const current = sections[sectionId];
      sections[sectionId] = { ...current, answers: { ...current.answers, [questionId]: { ...answer, challengedGrade: kept.challengedGrade } } };
    }
  }
  return sections ? { ...incoming, sections } : incoming;
}

/** Whether two progress values are the same apart from the server-owned `courseSummary`, so an unchanged save still writes nothing. */
export function sameProgressIgnoringSummary(a: WorkspaceProgress, b: WorkspaceProgress): boolean {
  return jsonEqual({ ...a, courseSummary: undefined }, { ...b, courseSummary: undefined });
}
