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

export type CourseStep = { kind: "lesson" | "check"; sectionId: string } | { kind: "paper-test" };

export const CourseSummarySchema = z.object({ units: z.array(z.enum(MASTERY_LEVELS)).max(1_000), paperTest: z.enum(PAPER_TEST_STATES) }).strict();
export type CourseSummary = z.infer<typeof CourseSummarySchema>;
export type Course = { units: CourseUnit[]; paperTest: PaperTestState; upNext: CourseStep | null; summary: CourseSummary };

const EPSILON = 1e-9;
const PROFICIENT_SHARE = 0.7;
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
  return { units, paperTest, upNext: upNextOf(units, paperTest, input.progress.sectionId === null ? null : recentSectionId), summary: { units: units.map((unit) => unit.mastery), paperTest } };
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

/** Whether two progress values are the same apart from the server-owned `courseSummary`, so an unchanged save still writes nothing. */
export function sameProgressIgnoringSummary(a: WorkspaceProgress, b: WorkspaceProgress): boolean {
  return jsonEqual({ ...a, courseSummary: undefined }, { ...b, courseSummary: undefined });
}
