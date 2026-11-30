import assert from "node:assert/strict";
import test from "node:test";
import type { SavedAttempt } from "../src/lib/attempts.ts";
import type { CourseSummary, CourseUnitSummary, Mastery } from "../src/lib/course.ts";
import type { PaperSummary } from "../src/lib/paper-workspaces.ts";
import { buildResults } from "../src/lib/results.ts";

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);

function paper(id: string, filename: string, updatedAt: string, course?: CourseSummary, extra: Partial<PaperSummary> = {}): PaperSummary {
  return { id, filename, hasPdf: false, createdAt: "2026-11-01T00:00:00.000Z", updatedAt, revision: 1, ...(course ? { course } : {}), ...extra };
}

function detail(sectionId: string, title: string, overrides: { background?: Partial<CourseUnitSummary["background"]>; answers?: Partial<CourseUnitSummary["answers"]> } = {}): CourseUnitSummary {
  return {
    sectionId, title,
    background: { known: 0, learned: 0, review: 0, learning: 0, unchecked: 0, ...overrides.background },
    answers: { graded: 0, total: 4, averageShare: null, ...overrides.answers },
  };
}

function course(units: Mastery[], details?: CourseUnitSummary[], extra: Partial<CourseSummary> = {}): CourseSummary {
  return { units, paperTest: "not-started", ...(details ? { details } : {}), ...extra };
}

function attempt(n: number, paperId: string, createdAt: string, score: number, options: { regrade?: number; filename?: string } = {}): SavedAttempt {
  const grade = { score, maxScore: 5, correctConcepts: ["Attention"], missingConcepts: [], misconceptions: [], feedback: "Feedback on the answer." };
  return {
    id: `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    paper: { id: paperId, filename: options.filename ?? `${paperId}.pdf` },
    section: { id: "s1", title: "Introduction", order: 1 },
    question: "What problem does the paper set out to solve?",
    answer: "Recurrent models are slow to train.",
    grade,
    ...(options.regrade === undefined ? {} : { challenge: {
      status: "complete" as const, reason: "I covered the point.", requestedAt: createdAt, completedAt: createdAt, decision: "revised" as const,
      explanation: "The answer covered it.", regrade: { ...grade, score: options.regrade }, model: "test-model",
    } }),
    createdAt,
  };
}

test("nothing studied yet gives an empty model", () => {
  const results = buildResults({ papers: [], attempts: [] });
  assert.deepEqual(results.overview, { papers: 0, units: 0, proficientOrBetter: 0, mastered: 0, answersGraded: 0, averageScorePercent: null, background: { known: 0, learned: 0, review: 0, learning: 0 } });
  assert.deepEqual(results.papers, []);
  assert.deepEqual(results.review, []);
  assert.equal(results.notStarted, 0);
});

test("papers with no activity are counted as not started, not listed", () => {
  const results = buildResults({
    papers: [paper(A, "a.pdf", "2026-11-20T00:00:00.000Z", course(["not-started", "not-started"])), paper(B, "b.pdf", "2026-11-21T00:00:00.000Z")],
    attempts: [],
  });
  assert.deepEqual(results.papers, []);
  assert.equal(results.notStarted, 2);
});

test("a started paper lists only its started units, with counts and up next", () => {
  const summary = course(["mastered", "familiar", "not-started"], [
    detail("s1", "Introduction", { answers: { graded: 4, averageShare: 0.9 } }),
    detail("s2", "Methods", { background: { known: 1, unchecked: 1 } }),
    detail("s3", "Results"),
  ], { upNext: { kind: "lesson", sectionId: "s2" }, paperTest: "in-progress" });
  const [result] = buildResults({ papers: [paper(A, "Attention Is All You Need — 1706.03762v7", "2026-11-20T00:00:00.000Z", summary)], attempts: [] }).papers;
  assert.equal(result.title, "Attention Is All You Need");
  assert.equal(result.subtitle, "arXiv:1706.03762v7");
  assert.deepEqual(result.mastery, ["mastered", "familiar", "not-started"]);
  assert.equal(result.proficientOrBetter, 1);
  assert.equal(result.mastered, 1);
  assert.equal(result.paperTest, "in-progress");
  assert.deepEqual(result.next, { kind: "lesson", sectionId: "s2", unitNumber: 2, unitTitle: "Methods" });
  assert.deepEqual(result.units?.map((unit) => [unit.number, unit.sectionId, unit.mastery]), [[1, "s1", "mastered"], [2, "s2", "familiar"]]);
  assert.equal(result.hiddenUnits, 1);
});

test("a summary saved before unit detail still shows mastery but no unit rows", () => {
  const [result] = buildResults({ papers: [paper(A, "a.pdf", "2026-11-20T00:00:00.000Z", course(["familiar", "not-started"]))], attempts: [] }).papers;
  assert.deepEqual(result.mastery, ["familiar", "not-started"]);
  assert.equal(result.units, null);
  assert.equal(result.next, undefined);
});

test("answers saved for a paper outside the loaded list still get a card", () => {
  const results = buildResults({ papers: [], attempts: [attempt(1, C, "2026-11-22T00:00:00.000Z", 4, { filename: "Graph Paper — 2401.00001v1" })] });
  assert.equal(results.papers.length, 1);
  assert.equal(results.papers[0].title, "Graph Paper");
  assert.deepEqual(results.papers[0].mastery, []);
  assert.equal(results.papers[0].units, null);
  assert.equal(results.papers[0].answers.questionsAnswered, 1);
});

test("review lists weak background and low unit checks, one item per unit, most recent paper first", () => {
  const older = course(["familiar", "familiar"], [
    detail("s1", "Introduction", { background: { review: 1 } }),
    detail("s2", "Methods", { answers: { graded: 4, averageShare: 0.5 } }),
  ]);
  const newer = course(["familiar", "familiar", "familiar"], [
    detail("t1", "Overview", { background: { review: 2 }, answers: { graded: 4, averageShare: 0.25 } }),
    detail("t2", "Model", { answers: { graded: 3, averageShare: 0.3 } }),
    detail("t3", "Training", { answers: { graded: 4, averageShare: 0.7 } }),
  ]);
  const { review } = buildResults({
    papers: [paper(A, "Older paper", "2026-11-10T00:00:00.000Z", older), paper(B, "Newer paper", "2026-11-20T00:00:00.000Z", newer)],
    attempts: [],
  });
  assert.deepEqual(review.map((item) => [item.paperId, item.sectionId, item.reasons, item.part]), [
    [B, "t1", ["background", "answers"], "lesson"],
    [A, "s1", ["background"], "lesson"],
    [A, "s2", ["answers"], "check"],
  ]);
  assert.equal(review[0].unitNumber, 1);
  assert.equal(review[0].unitTitle, "Overview");
  assert.equal(review[0].paperTitle, "Newer paper");
});

test("a partly graded unit check is not flagged, since its share counts unanswered questions as zero", () => {
  const partial = course(["familiar"], [detail("s1", "Introduction", { answers: { graded: 2, averageShare: 0.4 } })]);
  assert.deepEqual(buildResults({ papers: [paper(A, "a.pdf", "2026-11-20T00:00:00.000Z", partial)], attempts: [] }).review, []);
});

test("the overview totals started papers, units, background and answers of record", () => {
  const results = buildResults({
    papers: [
      paper(A, "a.pdf", "2026-11-20T00:00:00.000Z", course(["mastered", "proficient", "not-started"], [
        detail("s1", "One", { background: { known: 2, learned: 1 } }), detail("s2", "Two", { background: { review: 1, learning: 1 } }), detail("s3", "Three"),
      ])),
      paper(B, "b.pdf", "2026-11-19T00:00:00.000Z", course(["not-started"])),
    ],
    attempts: [attempt(1, A, "2026-11-20T00:00:00.000Z", 2, { regrade: 5 }), attempt(2, A, "2026-11-19T00:00:00.000Z", 3)],
  });
  assert.deepEqual(results.overview, { papers: 1, units: 3, proficientOrBetter: 2, mastered: 1, answersGraded: 2, averageScorePercent: 80, background: { known: 2, learned: 1, review: 1, learning: 1 } });
  assert.equal(results.notStarted, 1);
});

test("papers are ordered by their latest activity, counting saved answers", () => {
  const results = buildResults({
    papers: [paper(A, "Alpha", "2026-11-25T00:00:00.000Z", course(["familiar"])), paper(B, "Beta", "2026-11-10T00:00:00.000Z", course(["familiar"]))],
    attempts: [attempt(1, B, "2026-11-26T00:00:00.000Z", 4)],
  });
  assert.deepEqual(results.papers.map((result) => result.title), ["Beta", "Alpha"]);
  assert.equal(results.papers[0].lastActiveAt, "2026-11-26T00:00:00.000Z");
});

test("up next resolves to the paper test, or null once the course is complete", () => {
  const done = course(["mastered"], [detail("s1", "Introduction", { answers: { graded: 4, averageShare: 1 } })], { paperTest: "not-started", upNext: { kind: "paper-test" } });
  const complete = course(["mastered"], [detail("s1", "Introduction", { answers: { graded: 4, averageShare: 1 } })], { paperTest: "graded", upNext: null });
  const results = buildResults({ papers: [paper(A, "Alpha", "2026-11-20T00:00:00.000Z", done), paper(B, "Beta", "2026-11-19T00:00:00.000Z", complete)], attempts: [] });
  assert.deepEqual(results.papers.map((result) => result.next), [{ kind: "paper-test" }, null]);
});

test("a paper with only a delayed re-check is still listed", () => {
  const recheck = { due: true, result: null };
  const results = buildResults({ papers: [paper(A, "a.pdf", "2026-11-20T00:00:00.000Z", course(["not-started"], undefined, { paperTest: "graded" }), { recheck })], attempts: [] });
  assert.equal(results.papers.length, 1);
  assert.deepEqual(results.papers[0].recheck, recheck);
});
