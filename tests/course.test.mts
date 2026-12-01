import assert from "node:assert/strict";
import test from "node:test";
import { buildCourse, keepServerChallengedGrades, withChallengedGrade, courseFromListColumn, filterCourseUnits, hydrateSectionAnswers, sameProgressIgnoringSummary, unitHasStarted, withCourseSummary } from "../src/lib/course.ts";
import { emptyBeginnerProgress } from "../src/lib/beginner-lesson.ts";
import { PaperSummarySchema, WorkspaceProgressSchema, emptySectionProgress, type SectionProgress, type WorkspaceAnswer, type WorkspaceProgress } from "../src/lib/paper-workspaces.ts";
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

test("course units expose the current guide and background progress for their card", () => {
  const sectionProgress = section({ guideId: GUIDE, beginner: { [GUIDE]: { ...emptyBeginnerProgress(2), backgroundAttempts: [
    { precheck: 1, precheckCorrect: true, aftercheck: null, aftercheckCorrect: null },
    { precheck: 0, precheckCorrect: false, aftercheck: null, aftercheckCorrect: null },
  ] } } });
  const unit = buildCourse({ sections: SECTIONS, progress: progress({ s1: sectionProgress }) }).units[0];
  assert.equal(unit.guideId, GUIDE);
  assert.deepEqual(unit.topicStatuses, ["known", "learning"]);
});

test("course filters separate unstarted, started, and mastery levels without changing unit order", () => {
  const units = buildCourse({ sections: SECTIONS, progress: progress({ s2: section({ guideId: GUIDE }), s3: finishedSection([5, 4, 4, 4]) }) }).units;
  assert.deepEqual(filterCourseUnits(units, "all").map((unit) => unit.sectionId), ["s1", "s2", "s3"]);
  assert.deepEqual(filterCourseUnits(units, "not-started").map((unit) => unit.sectionId), ["s1"]);
  assert.deepEqual(filterCourseUnits(units, "started").map((unit) => unit.sectionId), ["s2", "s3"]);
  assert.deepEqual(filterCourseUnits(units, "familiar").map((unit) => unit.sectionId), ["s2"]);
  assert.deepEqual(filterCourseUnits(units, "mastered").map((unit) => unit.sectionId), ["s3"]);
  assert.deepEqual(filterCourseUnits(units, "proficient"), []);
  const answeredWithoutGuide = buildCourse({ sections: SECTIONS, progress: progress({ s1: section({ answers: answersOf([3]) }) }) }).units[0];
  assert.equal(unitHasStarted(answeredWithoutGuide), true);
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

test("unit background must be handled for proficiency and passed for mastery", () => {
  const unitProgress = emptyBeginnerProgress(1);
  const make = (precheckCorrect: boolean | null, aftercheckCorrect: boolean | null) => section({ guideId: GUIDE, stage: "CHECKPOINT", answers: answersOf([5, 4, 4, 4]), beginner: { [GUIDE]: { ...unitProgress, reachedRecap: true, unitStep: "apply", backgroundAttempts: [{ precheck: precheckCorrect === null ? null : precheckCorrect ? 1 : 0, precheckCorrect, aftercheck: aftercheckCorrect === null ? null : aftercheckCorrect ? 1 : 0, aftercheckCorrect }] } } });
  const mastery = (sectionProgress: SectionProgress) => buildCourse({ sections: SECTIONS, progress: progress({ s1: sectionProgress }) }).units[0];
  assert.equal(mastery(make(null, null)).mastery, "familiar");
  assert.equal(mastery(make(false, false)).mastery, "proficient");
  assert.equal(mastery(make(false, true)).mastery, "mastered");
  assert.equal(mastery(make(true, null)).mastery, "mastered");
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

test("up next continues the most recently opened unit", () => {
  const recent = (sectionId: string, sections: Record<string, SectionProgress>) => ({ ...progress(sections), sectionId });
  assert.deepEqual(buildCourse({ sections: SECTIONS, progress: recent("s2", {}) }).upNext, { kind: "lesson", sectionId: "s2" });
  const lessonDone = section({ guideId: GUIDE, stage: "CHECKPOINT" });
  assert.deepEqual(buildCourse({ sections: SECTIONS, progress: recent("s2", { s2: lessonDone }) }).upNext, { kind: "check", sectionId: "s2" });
});

test("up next moves past a completed recent unit, wrapping to the start", () => {
  const done = finishedSection([3, 3, 3, 3]);
  const recent = (sectionId: string, sections: Record<string, SectionProgress>) => ({ ...progress(sections), sectionId });
  assert.deepEqual(buildCourse({ sections: SECTIONS, progress: recent("s1", { s1: done }) }).upNext, { kind: "lesson", sectionId: "s2" });
  assert.deepEqual(buildCourse({ sections: SECTIONS, progress: recent("s3", { s2: done, s3: done }) }).upNext, { kind: "lesson", sectionId: "s1" });
});

test("up next resolves a recent section that is merged into a larger unit", () => {
  const course = buildCourse({ sections: SECTIONS, progress: { ...progress(), sectionId: "s3", outline: { reviewed: true, skipped: ["s4"], mergedWithPrevious: ["s3"] } } });
  assert.deepEqual(course.upNext, { kind: "lesson", sectionId: "merged-2-3" });
});

test("summary mirrors unit mastery", () => {
  const course = buildCourse({ sections: SECTIONS, progress: progress({ s1: finishedSection([5, 4, 4, 4]), s2: section({ guideId: GUIDE }) }, synthesis()) });
  assert.deepEqual(course.summary.units, ["mastered", "familiar", "not-started"]);
  assert.equal(course.summary.paperTest, "in-progress");
});

test("summary carries each unit's title, background and unit-check detail, plus up next", () => {
  const background = section({ guideId: GUIDE, beginner: { [GUIDE]: { ...emptyBeginnerProgress(4), backgroundAttempts: [
    { precheck: 1, precheckCorrect: true, aftercheck: null, aftercheckCorrect: null },
    { precheck: 0, precheckCorrect: false, aftercheck: 1, aftercheckCorrect: true },
    { precheck: 0, precheckCorrect: false, aftercheck: 0, aftercheckCorrect: false },
    { precheck: 0, precheckCorrect: false, aftercheck: null, aftercheckCorrect: null },
  ] } } });
  const course = buildCourse({ sections: SECTIONS, progress: { ...progress({ s1: finishedSection([5, 4, 3]), s2: background }), sectionId: "s1" } });
  assert.deepEqual(course.summary.details, [
    { sectionId: "s1", title: "Introduction", background: { known: 0, learned: 0, review: 0, learning: 0, unchecked: 0 }, answers: { graded: 3, total: 4, averageShare: 0.6 } },
    { sectionId: "s2", title: "Methods", background: { known: 1, learned: 1, review: 1, learning: 1, unchecked: 0 }, answers: { graded: 0, total: 4, averageShare: null } },
    { sectionId: "s3", title: "Results", background: { known: 0, learned: 0, review: 0, learning: 0, unchecked: 0 }, answers: { graded: 0, total: 4, averageShare: null } },
  ]);
  assert.deepEqual(course.summary.upNext, { kind: "check", sectionId: "s1" });
});

test("a challenge that raises a grade above its original maximum still keeps the unit share at most 1", () => {
  const raised = section({ guideId: GUIDE, stage: "CHECKPOINT", answers: answersOf([5, 5, 5, 5], { challengedGrade: { score: 6, maxScore: 6, correctConcepts: [], missingConcepts: [], misconceptions: [], feedback: "Re-graded." } }) });
  const course = buildCourse({ sections: SECTIONS, progress: progress({ s1: raised }) });
  assert.equal(course.summary.details?.[0]?.answers.averageShare, 1);
});

test("course summaries saved before unit detail still parse, and unreadable or misaligned detail is dropped, keeping mastery", () => {
  const bare = { units: ["familiar", "not-started"], paperTest: "not-started" };
  assert.deepEqual(courseFromListColumn(bare), bare);
  const detail = { sectionId: "s1", title: "Introduction", background: { known: 0, learned: 0, review: 0, learning: 0, unchecked: 0 }, answers: { graded: 0, total: 4, averageShare: null } };
  assert.deepEqual(courseFromListColumn({ ...bare, details: [detail] }), bare);
  assert.deepEqual(courseFromListColumn({ ...bare, details: [detail, { ...detail, answers: { ...detail.answers, averageShare: 1.5 } }] }), bare);
  assert.deepEqual(courseFromListColumn({ ...bare, details: [detail, { ...detail, background: { known: 0, practiced: 0, review: 0, open: 0 } }], upNext: { kind: "lesson", sectionId: "s1" } }), { ...bare, upNext: { kind: "lesson", sectionId: "s1" } });
  assert.deepEqual(courseFromListColumn({ ...bare, details: [detail, detail], upNext: { kind: "unknown" } }), { ...bare, details: [detail, detail] });
  assert.equal(courseFromListColumn({ units: ["unknown-level"], paperTest: "not-started" }), undefined);
});

test("withCourseSummary overwrites a client-sent summary", () => {
  const sent = { ...progress(), courseSummary: { units: ["mastered" as const], paperTest: "graded" as const } };
  const result = withCourseSummary(SECTIONS, sent);
  assert.deepEqual(result.courseSummary, buildCourse({ sections: SECTIONS, progress: progress() }).summary);
  assert.deepEqual(result.courseSummary?.units, ["not-started", "not-started", "not-started"]);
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

const ATTEMPT = "40000000-0000-4000-8000-000000000001";
function completeChallenge(score: number) {
  return {
    status: "complete" as const, reason: "The answer named the limitation.", requestedAt: "2026-11-20T09:00:00.000Z", completedAt: "2026-11-20T09:01:00.000Z",
    decision: "revised" as const, explanation: "The answer meets the rubric.", regrade: graded(score).grade!, model: "test-model",
  };
}

test("hydrateSectionAnswers stamps legacy graded answers in the current question set", () => {
  const legacy = section({ guideId: GUIDE, stage: "CHECKPOINT", questionSetId: SET_B, answers: { ...answersOf([4, 4, 4]), [uuid(9)]: graded(1), [uuid(4)]: { ...graded(0), grade: null } } });
  const hydrated = hydrateSectionAnswers(legacy, [uuid(1), uuid(2), uuid(3), uuid(4)], []);
  assert.ok(hydrated);
  assert.deepEqual([1, 2, 3].map((n) => hydrated.answers[uuid(n)].questionSetId), [SET_B, SET_B, SET_B]);
  assert.equal(hydrated.answers[uuid(9)].questionSetId, undefined, "Answers outside the current set stay unstamped");
  assert.equal(hydrated.answers[uuid(4)].questionSetId, undefined, "Ungraded answers stay unstamped");
  assert.equal(hydrateSectionAnswers(hydrated, [uuid(1), uuid(2), uuid(3), uuid(4)], []), null, "A second pass changes nothing");
  assert.equal(hydrateSectionAnswers(legacy, null, []), null, "Nothing is stamped before the question set loads");
});

test("a legacy unit keeps its mastery after one answer is re-graded once the rest are stamped", () => {
  const legacy = section({ guideId: GUIDE, stage: "CHECKPOINT", questionSetId: SET_B, answers: answersOf([4, 4, 4, 4]) });
  const stamped = hydrateSectionAnswers(legacy, [uuid(1), uuid(2), uuid(3), uuid(4)], []);
  assert.ok(stamped);
  const regraded = { ...stamped, answers: { ...stamped.answers, [uuid(1)]: graded(5, { questionSetId: SET_B }) } };
  const unit = buildCourse({ sections: SECTIONS, progress: progress({ s1: regraded }) }).units[0];
  assert.equal(unit.check.graded, 4);
  assert.equal(unit.mastery, "mastered");
});

test("hydrateSectionAnswers copies a completed challenge's re-grade by attempt id", () => {
  const answers = { [uuid(1)]: graded(2, { attemptId: ATTEMPT }), [uuid(2)]: graded(3, { attemptId: null }) };
  const start = section({ guideId: GUIDE, stage: "CHECKPOINT", answers });
  const attempts = [{ id: ATTEMPT, challenge: completeChallenge(5) }];
  const hydrated = hydrateSectionAnswers(start, null, attempts);
  assert.ok(hydrated);
  assert.deepEqual(hydrated.answers[uuid(1)].challengedGrade, completeChallenge(5).regrade);
  assert.equal(hydrated.answers[uuid(2)].challengedGrade, undefined);
  assert.equal(hydrateSectionAnswers(hydrated, null, attempts), null, "An equal re-grade is not written again");
  const pending = { status: "pending" as const, reason: "Please look again.", requestedAt: "2026-11-20T09:00:00.000Z", leaseToken: "token", leaseExpiresAt: "2026-11-20T09:05:00.000Z" };
  assert.equal(hydrateSectionAnswers(start, null, [{ id: ATTEMPT, challenge: pending }]), null, "A pending challenge is not copied");
  assert.equal(hydrateSectionAnswers(start, null, [{ id: ATTEMPT }]), null);
});

test("a malformed saved course summary is dropped instead of failing the progress", () => {
  const parsed = WorkspaceProgressSchema.parse({ ...progress(), courseSummary: { units: ["bogus"], paperTest: "graded" } });
  assert.equal(parsed.courseSummary, undefined);
  const valid = { units: ["mastered" as const], paperTest: "graded" as const };
  assert.deepEqual(WorkspaceProgressSchema.parse({ ...progress(), courseSummary: valid }).courseSummary, valid);
  assert.equal("courseSummary" in WorkspaceProgressSchema.parse(progress()), false);
  const row = { id: "a".repeat(64), filename: "paper.pdf", hasPdf: false, createdAt: "2026-11-20T09:00:00.000Z", updatedAt: "2026-11-20T09:00:00.000Z", revision: 1 };
  assert.equal(PaperSummarySchema.parse({ ...row, course: { units: ["bogus"], paperTest: "graded" } }).course, undefined);
  assert.deepEqual(PaperSummarySchema.parse({ ...row, course: valid }).course, valid);
});

const progress_ = progress;

test("F128: a finished checkpoint challenge writes its re-grade onto the answer saved as that attempt", () => {
  const attemptId = "50000000-0000-4000-8000-000000000001";
  const answers = { ...answersOf([2, 4, 4, 4]) };
  const first = Object.keys(answers)[0];
  answers[first] = { ...answers[first], attemptId };
  const progress = { ...progress_({ s1: finishedSection([4]) }), sections: { s1: { ...finishedSection([4]), answers } } };
  const regrade = { score: 5, maxScore: 5, correctConcepts: [], missingConcepts: [], misconceptions: [], feedback: "Raised." };
  const updated = withChallengedGrade(progress, attemptId, regrade);
  assert.deepEqual(updated?.sections.s1.answers[first].challengedGrade, regrade);
  assert.equal(updated?.sections.s1.answers[first].grade?.score, 2, "the original grade is kept");
  assert.equal(withChallengedGrade(updated!, attemptId, regrade), null, "an unchanged grade writes nothing");
  assert.equal(withChallengedGrade(progress, "50000000-0000-4000-8000-000000000999", regrade), null, "an unknown attempt writes nothing");
});

test("F128: a client save keeps a server-written re-grade unless the answer was re-graded since", () => {
  const attemptId = "50000000-0000-4000-8000-000000000002";
  const regrade = { score: 5, maxScore: 5, correctConcepts: [], missingConcepts: [], misconceptions: [], feedback: "Raised." };
  const base = { ...graded(2), attemptId };
  const stored = progress_({ s1: section({ answers: { q1: { ...base, challengedGrade: regrade } } }) });
  const stale = progress_({ s1: section({ answers: { q1: base } }) });
  assert.deepEqual(keepServerChallengedGrades(stored, stale).sections.s1.answers.q1.challengedGrade, regrade);
  const regradedSince = progress_({ s1: section({ answers: { q1: { ...graded(3), attemptId: null, challengedGrade: null } } }) });
  assert.equal(keepServerChallengedGrades(stored, regradedSince).sections.s1.answers.q1.challengedGrade, null);
  assert.equal(keepServerChallengedGrades(stored, stored), stored, "nothing to keep returns the incoming progress");
});
