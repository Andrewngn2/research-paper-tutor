import assert from "node:assert/strict";
import test from "node:test";
import { buildCourse, courseFromListColumn, sameProgressIgnoringSummary, withCourseSummary } from "../src/lib/course.ts";
import { emptyBeginnerProgress } from "../src/lib/beginner-lesson.ts";
import { emptySectionProgress, type SectionProgress, type WorkspaceAnswer, type WorkspaceProgress } from "../src/lib/paper-workspaces.ts";
import type { SynthesisProgress } from "../src/lib/synthesis.ts";

const SECTIONS = [
  { id: "s1", title: "Introduction", order: 1, content: "Intro text." },
  { id: "s2", title: "Methods", order: 2, content: "Methods text." },
  { id: "s3", title: "Results", order: 3, content: "Results text." },
  { id: "s4", title: "References", order: 4, content: "[1] A reference." },
];
const GUIDE = "10000000-0000-4000-8000-000000000001";
const SET_A = "20000000-0000-4000-8000-00000000000a";
const SET_B = "20000000-0000-4000-8000-00000000000b";

function uuid(n: number): string {
  return `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function graded(score: number, overrides: Partial<WorkspaceAnswer> = {}): WorkspaceAnswer {
  return {
    draft: "My answer.", submitted: "My answer.", gradedAnswer: "My answer.", persistence: "saved",
    grade: { score, maxScore: 5, correctConcepts: [], missingConcepts: [], misconceptions: [], feedback: "Feedback on the answer." },
    ...overrides,
  };
}

function answersOf(scores: number[], overrides: Partial<WorkspaceAnswer> = {}): Record<string, WorkspaceAnswer> {
  return Object.fromEntries(scores.map((score, i) => [uuid(i + 1), graded(score, overrides)]));
}

function section(overrides: Partial<SectionProgress> = {}): SectionProgress {
  return { ...emptySectionProgress(), ...overrides };
}

function progress(sections: Record<string, SectionProgress> = {}, synthesis?: SynthesisProgress): WorkspaceProgress {
  return { sectionId: null, pdfPage: 1, sections, outline: { reviewed: true, skipped: ["s4"], mergedWithPrevious: [] }, ...(synthesis ? { synthesis } : {}) };
}

function finishedSection(scores: number[]): SectionProgress {
  return section({ guideId: GUIDE, stage: "CHECKPOINT", answers: answersOf(scores) });
}

function grade(score: number) {
  return { score, maxScore: 3, feedback: "Clear.", missingPoints: [], misconceptions: [], supportingQuotes: [], generalKnowledge: null };
}

function synthesis(overrides: Partial<SynthesisProgress> = {}): SynthesisProgress {
  return { startedAt: "2026-11-01T09:00:00.000Z", startedEarly: false, completedAt: null, rubric: null, answers: {}, ...overrides };
}

function recheck(score: number, previousScore: number) {
  return {
    part: "limitation" as const, createdAt: "2026-11-06T09:00:00.000Z", postponedUntil: null, dismissedAt: null, draft: "", answer: "Answer.",
    grade: grade(score), gradedAt: "2026-11-06T10:00:00.000Z", rubricId: GUIDE,
    previous: { answer: "Earlier.", grade: grade(previousScore), gradedAt: "2026-11-01T10:00:00.000Z" },
  };
}

test("a fresh paper is all not-started and up next is the first lesson", () => {
  const course = buildCourse({ sections: SECTIONS, progress: progress() });
  assert.equal(course.units.length, 3);
  assert.ok(course.units.every((unit) => unit.mastery === "not-started"));
  assert.deepEqual(course.upNext, { kind: "lesson", sectionId: "s1" });
  assert.equal(course.paperTest, "not-started");
});

test("merged and skipped outline rows shape the units", () => {
  const course = buildCourse({
    sections: SECTIONS,
    progress: { ...progress(), outline: { reviewed: true, skipped: ["s4"], mergedWithPrevious: ["s3"] } },
  });
  assert.deepEqual(course.units.map((unit) => unit.sectionId), ["s1", "merged-2-3"]);
  assert.deepEqual(course.units.map((unit) => unit.number), [1, 2]);
  assert.deepEqual(course.units[1].memberIds, ["s2", "s3"]);
});

test("beginner recap finishes the lesson; stage CHECKPOINT finishes a non-beginner lesson", () => {
  const recap = section({ guideId: GUIDE, beginner: { [GUIDE]: { ...emptyBeginnerProgress(), step: "recap" } } });
  const practice = section({ guideId: GUIDE, beginner: { [GUIDE]: { ...emptyBeginnerProgress(), step: "practice" } }, stage: "CHECKPOINT" });
  const legacyDone = section({ guideId: GUIDE, stage: "CHECKPOINT" });
  const legacyReading = section({ guideId: GUIDE, stage: "READING" });
  const course = buildCourse({ sections: SECTIONS, progress: progress({ s1: recap, s2: practice, s3: legacyDone }) });
  assert.deepEqual(course.units.map((unit) => unit.lesson), ["finished", "in-progress", "finished"]);
  const reading = buildCourse({ sections: SECTIONS, progress: progress({ s1: legacyReading }) });
  assert.equal(reading.units[0].lesson, "in-progress");
});

test("a lesson that reached its recap stays finished when the step moves back", () => {
  const steppedBack = (step: "practice" | "reading") => section({ guideId: GUIDE, stage: "CHECKPOINT", answers: answersOf([5, 4, 4, 4]), beginner: { [GUIDE]: { ...emptyBeginnerProgress(), step, reachedRecap: true } } });
  const course = buildCourse({ sections: SECTIONS, progress: progress({ s1: steppedBack("practice"), s2: steppedBack("reading") }) });
  assert.deepEqual(course.units.map((unit) => unit.lesson), ["finished", "finished", "not-started"]);
  assert.equal(course.units[0].mastery, "mastered");
  assert.deepEqual(course.upNext, { kind: "lesson", sectionId: "s3" });
});

test("one 5/5 answer is not proficient", () => {
  const course = buildCourse({ sections: SECTIONS, progress: progress({ s1: finishedSection([5]) }) });
  const [unit] = course.units;
  assert.equal(unit.check.graded, 1);
  assert.equal(unit.check.averageShare, 0.25);
  assert.equal(unit.check.done, false);
  assert.equal(unit.mastery, "familiar");
});

test("four answers averaging 0.7 with a finished lesson are proficient", () => {
  const course = buildCourse({ sections: SECTIONS, progress: progress({ s1: finishedSection([4, 4, 3, 3]) }) });
  assert.equal(course.units[0].check.done, true);
  assert.equal(course.units[0].check.allAtLeastFour, false);
  assert.equal(course.units[0].mastery, "proficient");
});

test("four answers at 4/5 or better are mastered", () => {
  assert.equal(buildCourse({ sections: SECTIONS, progress: progress({ s1: finishedSection([5, 4, 4, 4]) }) }).units[0].mastery, "mastered");
  assert.equal(buildCourse({ sections: SECTIONS, progress: progress({ s1: finishedSection([5, 5, 5, 3]) }) }).units[0].mastery, "proficient");
});

test("a challenged grade replaces the original score", () => {
  const answers = { ...answersOf([5, 5, 5]), [uuid(9)]: graded(2, { challengedGrade: graded(5).grade }) };
  const course = buildCourse({ sections: SECTIONS, progress: progress({ s1: section({ guideId: GUIDE, stage: "CHECKPOINT", answers }) }) });
  assert.equal(course.units[0].check.averageShare, 1);
  assert.equal(course.units[0].mastery, "mastered");
});

test("answers from an earlier question set are ignored", () => {
  const answers = { ...answersOf([1, 1], { questionSetId: SET_A }), ...Object.fromEntries([5, 4, 4, 4].map((s, i) => [uuid(20 + i), graded(s, { questionSetId: SET_B })])) };
  const course = buildCourse({ sections: SECTIONS, progress: progress({ s1: section({ guideId: GUIDE, stage: "CHECKPOINT", questionSetId: SET_B, answers }) }) });
  assert.equal(course.units[0].check.graded, 4);
  assert.equal(course.units[0].mastery, "mastered");
});

test("legacy unstamped answers count when no stamped answers exist", () => {
  const legacy = section({ guideId: GUIDE, stage: "CHECKPOINT", questionSetId: SET_B, answers: answersOf([4, 4, 4, 4]) });
  const course = buildCourse({ sections: SECTIONS, progress: progress({ s1: legacy }) });
  assert.equal(course.units[0].check.graded, 4);
  assert.equal(course.units[0].mastery, "mastered");
});

test("paper test states", () => {
  const states = (synth?: SynthesisProgress) => buildCourse({ sections: SECTIONS, progress: progress({}, synth) }).paperTest;
  assert.equal(states(), "not-started");
  assert.equal(states(synthesis({ startedAt: null })), "not-started");
  assert.equal(states(synthesis()), "in-progress");
  assert.equal(states(synthesis({ completedAt: "2026-11-02T12:00:00.000Z" })), "graded");
  assert.equal(states(synthesis({ completedAt: "2026-11-02T12:00:00.000Z", recheck: recheck(2, 2) })), "recheck-passed");
  assert.equal(states(synthesis({ completedAt: "2026-11-02T12:00:00.000Z", recheck: recheck(3, 2) })), "recheck-passed");
  assert.equal(states(synthesis({ completedAt: "2026-11-02T12:00:00.000Z", recheck: recheck(1, 2) })), "graded");
});

test("up next moves to checks, then the paper test, then null", () => {
  const lessonsOnly = section({ guideId: GUIDE, stage: "CHECKPOINT" });
  const checks = buildCourse({ sections: SECTIONS, progress: progress({ s1: finishedSection([4, 4, 4, 4]), s2: lessonsOnly, s3: lessonsOnly }) });
  assert.deepEqual(checks.upNext, { kind: "check", sectionId: "s2" });
  const all = { s1: finishedSection([4, 4, 4, 4]), s2: finishedSection([4, 4, 4, 4]), s3: finishedSection([4, 4, 4, 4]) };
  assert.deepEqual(buildCourse({ sections: SECTIONS, progress: progress(all) }).upNext, { kind: "paper-test" });
  assert.deepEqual(buildCourse({ sections: SECTIONS, progress: progress(all, synthesis()) }).upNext, { kind: "paper-test" });
  assert.equal(buildCourse({ sections: SECTIONS, progress: progress(all, synthesis({ completedAt: "2026-11-02T12:00:00.000Z" })) }).upNext, null);
});

test("summary mirrors unit mastery", () => {
  const course = buildCourse({ sections: SECTIONS, progress: progress({ s1: finishedSection([5, 4, 4, 4]), s2: section({ guideId: GUIDE }) }, synthesis()) });
  assert.deepEqual(course.summary, { units: ["mastered", "familiar", "not-started"], paperTest: "in-progress" });
});

test("withCourseSummary overwrites a client-sent summary", () => {
  const sent = { ...progress(), courseSummary: { units: ["mastered" as const], paperTest: "graded" as const } };
  const result = withCourseSummary(SECTIONS, sent);
  assert.deepEqual(result.courseSummary, { units: ["not-started", "not-started", "not-started"], paperTest: "not-started" });
  assert.equal(sent.courseSummary.units[0], "mastered");
});

test("list row without a valid course summary has no course", () => {
  assert.equal(courseFromListColumn(null), undefined);
  assert.equal(courseFromListColumn(undefined), undefined);
  assert.equal(courseFromListColumn({ units: ["bogus"], paperTest: "graded" }), undefined);
  const summary = { units: ["mastered", "not-started"], paperTest: "not-started" };
  assert.deepEqual(courseFromListColumn(summary), summary);
});

test("sameProgressIgnoringSummary ignores only the course summary", () => {
  const base = progress({ s1: section({ answers: answersOf([3]) }) });
  const withSummary = withCourseSummary(SECTIONS, base);
  const stale = { ...base, courseSummary: { units: ["mastered" as const], paperTest: "graded" as const } };
  assert.equal(sameProgressIgnoringSummary(base, withSummary), true);
  assert.equal(sameProgressIgnoringSummary(withSummary, base), true);
  assert.equal(sameProgressIgnoringSummary(stale, withSummary), true);
  const changed = progress({ s1: section({ answers: answersOf([4]) }) });
  assert.equal(sameProgressIgnoringSummary(withSummary, withCourseSummary(SECTIONS, changed)), false);
});
