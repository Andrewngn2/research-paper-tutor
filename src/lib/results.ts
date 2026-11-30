/**
 * The Results page model (T0088). Everything is derived from the paper list's saved course summaries and the account's
 * saved checkpoint attempts, so the page never loads whole papers and never makes an AI call.
 */
import { attemptGradeOfRecord, type SavedAttempt } from "./attempts.ts";
import { EPSILON, PROFICIENT_SHARE, type CourseStep, type CourseSummary, type CourseUnitSummary, type Mastery, type PaperTestState, type UnitStepKind } from "./course.ts";
import { paperDisplayName } from "./paper-display.ts";
import { summarizePaperAttempts, type PaperLearningResults } from "./paper-results.ts";
import type { PaperSummary } from "./paper-workspaces.ts";
import type { RecheckSummary } from "./synthesis-recheck.ts";

/** The course's next step with its unit spelled out, so Results can say "Unit 5 · Background" without loading the paper. */
export type ResultsNext = (Extract<CourseStep, { kind: UnitStepKind }> & { unitNumber: number | null; unitTitle: string | null }) | Extract<CourseStep, { kind: "paper-test" }>;
export type ResultsUnitRow = { number: number; sectionId: string; title: string; mastery: Mastery } & Pick<CourseUnitSummary, "background" | "answers">;
export type ResultsPaper = {
  paperId: string;
  title: string;
  /** The filename's secondary part (an arXiv id, say), shown under the title. */
  subtitle: string | null;
  /** The newer of the paper's last save and its newest saved answer; null when neither is known. */
  lastActiveAt: string | null;
  /** One entry per unit; empty when the paper has no saved course summary yet. */
  mastery: Mastery[];
  proficientOrBetter: number;
  mastered: number;
  paperTest: PaperTestState | null;
  recheck: RecheckSummary | undefined;
  /** Null once the course is complete; undefined when the saved summary predates it (the course page always has the live value). */
  next: ResultsNext | null | undefined;
  /** Started units only; null when the saved summary predates unit detail. */
  units: ResultsUnitRow[] | null;
  /** Units with no activity, left out of `units`. */
  hiddenUnits: number;
  /** Every saved unit-check attempt for the paper, newest first, including retakes and earlier question sets. */
  answers: PaperLearningResults & { attempts: SavedAttempt[] };
};
export type ReviewReason = "background" | "answers";
export type ResultsReviewItem = {
  paperId: string;
  paperTitle: string;
  sectionId: string;
  unitNumber: number;
  unitTitle: string;
  reasons: ReviewReason[];
  /** Weak background is revisited in the lesson first; a low unit check alone goes back to the check. */
  part: UnitStepKind;
};
export type ResultsOverview = {
  papers: number;
  units: number;
  proficientOrBetter: number;
  mastered: number;
  /** Every saved unit-check attempt (the history), unlike unit rows, which count the current question set only. */
  answersGraded: number;
  averageScorePercent: number | null;
  background: Pick<CourseUnitSummary["background"], "known" | "learned" | "review" | "learning">;
};
export type ResultsModel = { overview: ResultsOverview; papers: ResultsPaper[]; review: ResultsReviewItem[]; notStarted: number };

/** Where a card's paper comes from: a loaded list row, or only the saved answers of a paper not loaded yet. */
type PaperSource = { id: string; filename: string; row: PaperSummary | undefined };

const isProficientOrBetter = (mastery: Mastery) => mastery === "proficient" || mastery === "mastered";

/** Milliseconds for sorting; a missing or unreadable time sorts last. */
function timeOf(iso: string | null): number {
  const time = iso === null ? Number.NaN : Date.parse(iso);
  return Number.isNaN(time) ? 0 : time;
}

function unitStarted(mastery: Mastery, detail: CourseUnitSummary): boolean {
  const { known, learned, review, learning } = detail.background;
  return mastery !== "not-started" || detail.answers.graded > 0 || known + learned + review + learning > 0;
}

function nextOf(course: CourseSummary | undefined): ResultsNext | null | undefined {
  const step = course?.upNext;
  if (step === undefined || step === null || step.kind === "paper-test") return step;
  const index = course?.details?.findIndex((detail) => detail.sectionId === step.sectionId) ?? -1;
  const detail = index >= 0 ? course?.details?.[index] : undefined;
  return { ...step, unitNumber: detail ? index + 1 : null, unitTitle: detail?.title ?? null };
}

function paperResult({ id, filename, row }: PaperSource, attempts: SavedAttempt[]): ResultsPaper {
  const course = row?.course;
  const mastery = course?.units ?? [];
  const details = course?.details;
  const units = details
    ? details.map((detail, index): ResultsUnitRow => ({ number: index + 1, mastery: mastery[index], ...detail })).filter((unit, index) => unitStarted(mastery[index], details[index]))
    : null;
  const name = paperDisplayName(filename);
  const newestAttempt = attempts[0]?.createdAt ?? null;
  const lastActiveAt = row && timeOf(row.updatedAt) >= timeOf(newestAttempt) ? row.updatedAt : newestAttempt;
  return {
    paperId: id,
    title: name.title,
    subtitle: name.detail,
    lastActiveAt,
    mastery,
    proficientOrBetter: mastery.filter(isProficientOrBetter).length,
    mastered: mastery.filter((level) => level === "mastered").length,
    paperTest: course?.paperTest ?? null,
    recheck: row?.recheck,
    next: nextOf(course),
    units,
    hiddenUnits: units ? mastery.length - units.length : 0,
    answers: { ...summarizePaperAttempts(attempts, id), attempts },
  };
}

function paperStarted(result: ResultsPaper): boolean {
  return result.mastery.some((level) => level !== "not-started") || (result.units?.length ?? 0) > 0
    || (result.paperTest !== null && result.paperTest !== "not-started") || result.recheck !== undefined || result.answers.attempts.length > 0;
}

/**
 * Units worth another look: background missed on its after-check, or a finished unit check below the Proficient bar.
 * A partly graded check is left out, because its share counts the unanswered questions as zero.
 */
function reviewItems(result: ResultsPaper): ResultsReviewItem[] {
  return (result.units ?? []).flatMap((unit): ResultsReviewItem[] => {
    const reasons: ReviewReason[] = [];
    if (unit.background.review > 0) reasons.push("background");
    const { graded, total, averageShare } = unit.answers;
    if (graded >= total && averageShare !== null && averageShare < PROFICIENT_SHARE - EPSILON) reasons.push("answers");
    if (reasons.length === 0) return [];
    return [{
      paperId: result.paperId, paperTitle: result.title, sectionId: unit.sectionId, unitNumber: unit.number, unitTitle: unit.title,
      reasons, part: reasons.includes("background") ? "lesson" : "check",
    }];
  });
}

function overviewOf(papers: readonly ResultsPaper[]): ResultsOverview {
  const shares = papers.flatMap((result) => result.answers.attempts).map((attempt) => {
    const grade = attemptGradeOfRecord(attempt);
    return grade.score / grade.maxScore;
  });
  const rows = papers.flatMap((result) => result.units ?? []);
  const sum = (pick: (row: ResultsUnitRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
  const total = (pick: (result: ResultsPaper) => number) => papers.reduce((count, result) => count + pick(result), 0);
  return {
    papers: papers.length,
    units: total((result) => result.mastery.length),
    proficientOrBetter: total((result) => result.proficientOrBetter),
    mastered: total((result) => result.mastered),
    answersGraded: shares.length,
    averageScorePercent: shares.length === 0 ? null : Math.round((shares.reduce((count, value) => count + value, 0) / shares.length) * 1000) / 10,
    background: {
      known: sum((row) => row.background.known),
      learned: sum((row) => row.background.learned),
      review: sum((row) => row.background.review),
      learning: sum((row) => row.background.learning),
    },
  };
}

export function buildResults(input: { papers: readonly PaperSummary[]; attempts: readonly SavedAttempt[] }): ResultsModel {
  const attemptsByPaper = new Map<string, SavedAttempt[]>();
  const newestFirst = input.attempts.toSorted((left, right) => timeOf(right.createdAt) - timeOf(left.createdAt) || right.id.localeCompare(left.id));
  for (const attempt of newestFirst) {
    const group = attemptsByPaper.get(attempt.paper.id);
    if (group) group.push(attempt);
    else attemptsByPaper.set(attempt.paper.id, [attempt]);
  }

  const loadedIds = new Set(input.papers.map(({ id }) => id));
  const sources: PaperSource[] = [
    ...input.papers.map((row): PaperSource => ({ id: row.id, filename: row.filename, row })),
    ...[...attemptsByPaper.entries()].filter(([paperId]) => !loadedIds.has(paperId)).map(([paperId, attempts]): PaperSource => ({ id: paperId, filename: attempts[0].paper.filename, row: undefined })),
  ];
  const candidates = sources.map((source) => paperResult(source, attemptsByPaper.get(source.id) ?? []));
  const papers = candidates.filter(paperStarted).toSorted((left, right) => timeOf(right.lastActiveAt) - timeOf(left.lastActiveAt) || left.title.localeCompare(right.title));
  return { overview: overviewOf(papers), papers, review: papers.flatMap(reviewItems), notStarted: candidates.length - papers.length };
}
