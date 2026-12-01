import assert from "node:assert/strict";
import test from "node:test";
import {
  SYNTHESIS_RUBRIC_VERSION, SynthesisProgressSchema, emptySynthesisProgress, parseSynthesisGrade, recordSynthesisGrade,
  selectSynthesisSources, sourceRef, type SynthesisGrade, type SynthesisPart, type SynthesisProgress, type SynthesisRubric,
} from "../src/lib/synthesis.ts";
import {
  RECHECK_DELAY_MS, RecheckGradeRequestSchema, RecheckGradeResponseSchema, beginRecheck, chooseRecheckPart, dismissRecheck,
  postponeRecheck, preserveClosedRecheck, recheckGradingTarget, recheckStatus, recheckTiming, recordRecheckGrade, resumeRecheck,
  setRecheckDraft, startOfNextLocalDay, summarizeRecheck, withLiveRecheck, type RecheckGradeResponse, type RecheckSummary,
} from "../src/lib/synthesis-recheck.ts";
import { PaperLibrarySchema, PaperSummarySchema, WorkspaceProgressSchema, emptyWorkspaceProgress } from "../src/lib/paper-workspaces.ts";

const sections = [
  { id: "s1", title: "Abstract", order: 1, content: "We study whether sleep improves recall in adolescents. Students who slept eight hours recalled more word pairs." },
  { id: "s2", title: "1 Introduction", order: 2, content: "Little is known about adolescents, whose sleep is often restricted by early school start times. We ran a randomized trial with 120 students." },
  { id: "s3", title: "2 Discussion", order: 3, content: "Longer sleep improved recall by 18 percent. Our sample came from a single school, so the results may not generalize." },
];
const sources = selectSynthesisSources(sections);
const c = (criterion: string, sourceQuote: string) => ({ criterion, sourceQuote });
const rubric: SynthesisRubric = {
  id: "00000000-0000-4000-8000-000000000001", version: SYNTHESIS_RUBRIC_VERSION, createdAt: "2026-11-01T10:00:00.000Z", model: "gemini-test",
  sources: sources.map(sourceRef),
  parts: {
    problem: [c("Little is known about adolescents.", "Little is known about adolescents"), c("School start times restrict sleep.", "restricted by early school start times")],
    approach: [c("A randomized trial.", "We ran a randomized trial with 120 students"), c("Eight hours of sleep compared.", "Students who slept eight hours recalled more word pairs")],
    result: [c("Recall improved.", "Longer sleep improved recall by 18 percent"), c("By 18 percent.", "improved recall by 18 percent")],
    limitation: [c("A single school.", "Our sample came from a single school"), c("May not generalize.", "so the results may not generalize")],
  },
};
const grade = (score: number, maxScore = 2): SynthesisGrade => parseSynthesisGrade(JSON.stringify({
  score, maxScore, feedback: "You named part of the idea but not all of it.", missingPoints: [], misconceptions: [], supportingQuotes: [], generalKnowledge: null,
}), maxScore, sources);

const COMPLETED = "2026-11-01T12:00:00.000Z";
const at = (offsetMs: number) => new Date(Date.parse(COMPLETED) + offsetMs);
const DAY = 24 * 60 * 60 * 1000;

/** A completed synthesis with the given scores (out of 2), graded through the real T0032 update. */
function completed(scores: Record<SynthesisPart, number>): SynthesisProgress {
  let synthesis: SynthesisProgress = { ...emptySynthesisProgress(), startedAt: "2026-11-01T10:00:00.000Z" };
  for (const part of ["problem", "approach", "result", "limitation"] as const) {
    synthesis = recordSynthesisGrade(synthesis, part, { submitted: `My ${part} answer.`, response: { rubric, grade: grade(scores[part]), gradedAt: COMPLETED } });
  }
  return synthesis;
}
const scores = { problem: 2, approach: 1, result: 2, limitation: 2 };
const response = (part: SynthesisPart, score: number, synthesis: SynthesisProgress): RecheckGradeResponse => {
  const earlier = synthesis.answers[part];
  assert.ok(earlier?.grade && earlier.gradedAnswer !== null);
  return { part, rubricId: rubric.id, grade: grade(score), gradedAt: at(4 * DAY).toISOString(), previous: { answer: earlier.gradedAnswer, grade: earlier.grade, gradedAt: earlier.gradedAt } };
};

test("the re-check is due only once 3 days have passed since the synthesis was completed", () => {
  const synthesis = completed(scores);
  assert.equal(synthesis.completedAt, COMPLETED);
  assert.equal(recheckTiming(synthesis.completedAt, undefined, at(RECHECK_DELAY_MS - 1)), "not-due");
  assert.equal(recheckTiming(synthesis.completedAt, undefined, at(RECHECK_DELAY_MS)), "due");
  assert.equal(recheckStatus(synthesis, at(2 * DAY)).kind, "not-due");
  assert.deepEqual(recheckStatus(synthesis, at(3 * DAY)), { kind: "due", part: "approach", recheck: null });
});

test("an incomplete synthesis, a missing or invalid completion time, or no grades never make a re-check due", () => {
  assert.equal(recheckStatus(undefined, at(10 * DAY)).kind, "not-due");
  assert.equal(recheckTiming(null, undefined, at(10 * DAY)), "not-due");
  assert.equal(recheckTiming("not a date", undefined, at(10 * DAY)), "not-due");
  assert.equal(recheckStatus({ ...emptySynthesisProgress(), completedAt: COMPLETED }, at(10 * DAY)).kind, "not-due");
});

test("an unanswered re-check never expires", () => {
  const synthesis = completed(scores);
  assert.equal(recheckStatus(synthesis, at(400 * DAY)).kind, "due");
  const started = setRecheckDraft(synthesis, "Half an answer", at(3 * DAY));
  assert.equal(recheckStatus(started, at(400 * DAY)).kind, "due");
});

test("the lowest-scoring part is chosen, by fraction of its maximum", () => {
  assert.equal(chooseRecheckPart(completed({ problem: 2, approach: 2, result: 0, limitation: 1 }).answers), "result");
  const mixed = completed(scores);
  // 1 of 3 is lower than 1 of 2.
  mixed.answers.problem = { ...mixed.answers.problem!, grade: grade(1, 3) };
  assert.equal(chooseRecheckPart(mixed.answers), "problem");
  // 2 of 4 ties 1 of 2.
  mixed.answers.problem = { ...mixed.answers.problem!, grade: grade(2, 4) };
  assert.equal(chooseRecheckPart(mixed.answers), "approach");
});

test("tied lowest scores ask the limitation; without it, the latest tied part", () => {
  assert.equal(chooseRecheckPart(completed({ problem: 2, approach: 2, result: 2, limitation: 2 }).answers), "limitation");
  assert.equal(chooseRecheckPart(completed({ problem: 1, approach: 2, result: 2, limitation: 1 }).answers), "limitation");
  assert.equal(chooseRecheckPart(completed({ problem: 0, approach: 0, result: 2, limitation: 1 }).answers), "approach");
  assert.equal(chooseRecheckPart({}), null);
});

test("the part is fixed when the record is created, even if grades change later", () => {
  const synthesis = beginRecheck(completed(scores), at(3 * DAY));
  assert.equal(synthesis?.recheck?.part, "approach");
  assert.equal(synthesis?.recheck?.createdAt, at(3 * DAY).toISOString());
  const regraded = recordSynthesisGrade(synthesis, "approach", { submitted: "Better", response: { rubric, grade: grade(2), gradedAt: at(3 * DAY).toISOString() } });
  const lower = recordSynthesisGrade(regraded, "problem", { submitted: "Worse", response: { rubric, grade: grade(0), gradedAt: at(3 * DAY).toISOString() } });
  const status = recheckStatus(lower, at(3 * DAY));
  assert.equal(status.kind === "due" && status.part, "approach");
});

test("actions do nothing before the re-check is due or after it is closed", () => {
  const synthesis = completed(scores);
  assert.equal(setRecheckDraft(synthesis, "Too early", at(DAY)), synthesis);
  assert.equal(postponeRecheck(synthesis, at(DAY)), synthesis);
  assert.equal(beginRecheck(undefined, at(DAY)), undefined);
  const dismissed = dismissRecheck(synthesis, at(3 * DAY));
  assert.equal(setRecheckDraft(dismissed, "After dismissing", at(4 * DAY)), dismissed);
  assert.equal(postponeRecheck(dismissed, at(4 * DAY)), dismissed);
});

test("dismissing closes the re-check for that paper for good", () => {
  const dismissed = dismissRecheck(completed(scores), at(3 * DAY));
  assert.equal(dismissed?.recheck?.dismissedAt, at(3 * DAY).toISOString());
  assert.equal(recheckStatus(dismissed, at(3 * DAY)).kind, "dismissed");
  assert.equal(recheckStatus(dismissed, at(300 * DAY)).kind, "dismissed");
  assert.equal(summarizeRecheck(dismissed?.completedAt, dismissed?.recheck, at(300 * DAY)), undefined);
});

test("postponing hides the re-check until the learner's next calendar day", () => {
  const now = new Date(2026, 10, 5, 21, 30);
  const tomorrow = startOfNextLocalDay(now);
  assert.deepEqual([tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate(), tomorrow.getHours(), tomorrow.getMinutes()], [2026, 10, 6, 0, 0]);
  assert.equal(startOfNextLocalDay(new Date(2026, 11, 31, 0, 5)).getFullYear(), 2027);

  const synthesis: SynthesisProgress = { ...completed(scores), completedAt: new Date(2026, 10, 1, 9).toISOString() };
  const postponed = postponeRecheck(synthesis, now);
  assert.equal(postponed?.recheck?.postponedUntil, tomorrow.toISOString());
  assert.equal(recheckStatus(postponed, new Date(2026, 10, 5, 23, 59)).kind, "postponed");
  assert.equal(recheckStatus(postponed, tomorrow).kind, "due");
  assert.equal(recheckStatus(postponed, new Date(2026, 10, 9)).kind, "due");
  assert.equal(recheckStatus(resumeRecheck(postponed, now), now).kind, "due");
});

test("a re-check grade is recorded once and shown beside the earlier answer", () => {
  const synthesis = setRecheckDraft(completed(scores), "The authors ran a randomized trial.", at(3 * DAY));
  const graded = recordRecheckGrade(synthesis, { submitted: "The authors ran a randomized trial.", response: response("approach", 2, completed(scores)) });
  const status = recheckStatus(graded, at(5 * DAY));
  assert.equal(status.kind, "answered");
  assert.equal(graded?.recheck?.answer, "The authors ran a randomized trial.");
  assert.equal(graded?.recheck?.previous?.answer, "My approach answer.");
  assert.equal(graded?.recheck?.previous?.grade.score, 1);
  // A second grade never replaces the first.
  assert.equal(recordRecheckGrade(graded, { submitted: "Again", response: response("approach", 0, completed(scores)) }), graded);
  assert.deepEqual(summarizeRecheck(graded?.completedAt, graded?.recheck, at(5 * DAY)), {
    due: false,
    result: {
      part: "approach",
      previous: { answer: "My approach answer.", score: 1, maxScore: 2, gradedAt: COMPLETED },
      recheck: { answer: "The authors ran a randomized trial.", score: 2, maxScore: 2, gradedAt: at(4 * DAY).toISOString() },
    },
  });
});

test("the server grades only a due, saved, open re-check, using the saved part and earlier answer", () => {
  const synthesis = completed(scores);
  assert.deepEqual(recheckGradingTarget(synthesis, at(2 * DAY)), { ok: false, code: "RECHECK_NOT_DUE", message: "This paper’s re-check is not available yet." });
  assert.equal(recheckGradingTarget(undefined, at(5 * DAY)).ok, false);
  const notSaved = recheckGradingTarget(synthesis, at(3 * DAY));
  assert.equal(!notSaved.ok && notSaved.code, "RECHECK_NOT_STARTED");

  const saved = beginRecheck(synthesis, at(3 * DAY));
  assert.ok(saved?.recheck);
  const switched: SynthesisProgress = { ...saved, recheck: { ...saved.recheck, part: "result" } };
  const target = recheckGradingTarget(switched, at(3 * DAY));
  assert.ok(target.ok);
  assert.equal(target.part, "result");
  assert.equal(target.rubric.id, rubric.id);
  assert.deepEqual(target.previous, { answer: "My result answer.", grade: synthesis.answers.result?.grade, gradedAt: COMPLETED });

  // A postponed re-check can still be graded if the learner answers it.
  assert.equal(recheckGradingTarget(postponeRecheck(saved, at(3 * DAY)), at(3 * DAY)).ok, true);
});

test("at most one re-check per paper: an answered or dismissed re-check is refused", () => {
  const saved = beginRecheck(completed(scores), at(3 * DAY));
  const graded = recordRecheckGrade(saved, { submitted: "Answer", response: response("approach", 2, completed(scores)) });
  const again = recheckGradingTarget(graded, at(10 * DAY));
  assert.equal(!again.ok && again.code, "RECHECK_CLOSED");
  const dismissed = recheckGradingTarget(dismissRecheck(saved, at(3 * DAY)), at(10 * DAY));
  assert.equal(!dismissed.ok && dismissed.code, "RECHECK_CLOSED");
});

test("the server refuses a re-check whose earlier grade or rubric is missing", () => {
  const saved = beginRecheck(completed(scores), at(3 * DAY));
  assert.ok(saved?.recheck);
  const noRubric = recheckGradingTarget({ ...saved, rubric: null }, at(3 * DAY));
  assert.equal(!noRubric.ok && noRubric.code, "RECHECK_UNAVAILABLE");
  const noEarlier = recheckGradingTarget({ ...saved, answers: { ...saved.answers, approach: undefined } }, at(3 * DAY));
  assert.equal(!noEarlier.ok && noEarlier.code, "RECHECK_UNAVAILABLE");
});

test("saving progress cannot erase or change a closed re-check", () => {
  const synthesis = completed(scores);
  const open = setRecheckDraft(synthesis, "draft", at(3 * DAY));
  // An open re-check follows the incoming progress, so drafts, postponing and dismissing save normally.
  assert.equal(preserveClosedRecheck(open, synthesis), synthesis);
  const dismissedIncoming = dismissRecheck(open, at(3 * DAY));
  assert.equal(preserveClosedRecheck(open, dismissedIncoming), dismissedIncoming);

  const graded = recordRecheckGrade(open, { submitted: "draft", response: response("approach", 2, synthesis) });
  assert.deepEqual(preserveClosedRecheck(graded, synthesis)?.recheck, graded?.recheck);
  assert.deepEqual(preserveClosedRecheck(graded, undefined), graded);
  const tampered: SynthesisProgress = { ...synthesis, recheck: { ...graded!.recheck!, grade: null, gradedAt: null } };
  assert.deepEqual(preserveClosedRecheck(graded, tampered)?.recheck, graded?.recheck);
  // The rest of the incoming synthesis is kept.
  const edited = recordSynthesisGrade(synthesis, "problem", { submitted: "Edited", response: { rubric, grade: grade(0), gradedAt: at(6 * DAY).toISOString() } });
  assert.equal(preserveClosedRecheck(graded, edited)?.answers.problem?.gradedAnswer, "Edited");
  const dismissed = dismissRecheck(open, at(3 * DAY));
  assert.deepEqual(preserveClosedRecheck(dismissed, synthesis)?.recheck, dismissed?.recheck);
});

test("re-check progress parses, survives a JSON round trip, and older progress still loads", () => {
  const graded = recordRecheckGrade(beginRecheck(completed(scores), at(3 * DAY)), { submitted: "Answer", response: response("approach", 2, completed(scores)) });
  assert.deepEqual(SynthesisProgressSchema.parse(JSON.parse(JSON.stringify(graded))), graded);
  assert.equal(WorkspaceProgressSchema.safeParse({ ...emptyWorkspaceProgress(), synthesis: graded }).success, true);
  assert.equal(SynthesisProgressSchema.safeParse(completed(scores)).success, true);
  const recheck = graded!.recheck!;
  for (const bad of [
    { ...recheck, part: "method" },
    { ...recheck, createdAt: "yesterday" },
    { ...recheck, postponedUntil: "tomorrow" },
    { ...recheck, extra: true },
    { ...recheck, draft: "x".repeat(4_001) },
    { ...recheck, previous: { answer: "a", grade: recheck.grade, gradedAt: null, extra: 1 } },
  ]) {
    assert.equal(SynthesisProgressSchema.safeParse({ ...graded, recheck: bad }).success, false);
  }
});

test("the grading request carries only the paper and the answer; the response is validated", () => {
  const paperId = "a".repeat(64);
  assert.equal(RecheckGradeRequestSchema.safeParse({ paperId, answer: "An answer" }).success, true);
  assert.equal(RecheckGradeRequestSchema.safeParse({ paperId, answer: "An answer", part: "result" }).success, false);
  assert.equal(RecheckGradeRequestSchema.safeParse({ paperId, answer: "   " }).success, false);
  assert.equal(RecheckGradeRequestSchema.safeParse({ paperId, answer: "x".repeat(4_001) }).success, false);
  const ok = response("approach", 1, completed(scores));
  assert.equal(RecheckGradeResponseSchema.safeParse(JSON.parse(JSON.stringify(ok))).success, true);
  assert.equal(RecheckGradeResponseSchema.safeParse({ ...ok, part: "everything" }).success, false);
  assert.equal(RecheckGradeResponseSchema.safeParse({ ...ok, previous: undefined }).success, false);
});

test("paper summaries carry the due flag or the comparison, and older summaries still parse", () => {
  const summary = { id: "b".repeat(64), filename: "paper.pdf", hasPdf: false, createdAt: COMPLETED, updatedAt: COMPLETED, revision: 3 };
  assert.equal(PaperSummarySchema.safeParse(summary).success, true);
  assert.equal(PaperSummarySchema.safeParse({ ...summary, recheck: { due: true, result: null } }).success, true);
  assert.equal(PaperSummarySchema.safeParse({ ...summary, recheck: { due: "yes", result: null } }).success, false);
  assert.equal(PaperLibrarySchema.safeParse({ userId: "00000000-0000-4000-8000-000000000002", papers: [summary], nextCursor: null }).success, true);

  const synthesis = completed(scores);
  assert.deepEqual(summarizeRecheck(synthesis.completedAt, undefined, at(3 * DAY)), { due: true, result: null });
  assert.equal(summarizeRecheck(synthesis.completedAt, undefined, at(DAY)), undefined);
  assert.equal(summarizeRecheck(synthesis.completedAt, postponeRecheck(synthesis, at(3 * DAY))?.recheck, at(3 * DAY)), undefined);
});

test("the open paper's summary follows its live progress", () => {
  const stale = { id: "p1", recheck: { due: true, result: null } };
  const other = { id: "p2", recheck: { due: true, result: null } };
  const dismissed = dismissRecheck(completed(scores), at(3 * DAY));
  const [live, untouched] = withLiveRecheck([stale, other], "p1", dismissed, at(3 * DAY));
  assert.equal(live.recheck, undefined);
  assert.equal(untouched, other);
  const fresh: { id: string; recheck?: RecheckSummary } = { id: "p1" };
  assert.deepEqual(withLiveRecheck([fresh], "p1", completed(scores), at(3 * DAY))[0].recheck, { due: true, result: null });
});

test("T0106: a synthesis grade keeps LaTeX the model wrote with one backslash", () => {
  const raw = JSON.stringify({ score: 1, maxScore: 2, feedback: "Explain why scores are scaled by MATH.", missingPoints: [], misconceptions: [], supportingQuotes: [], generalKnowledge: null }).replace("MATH", "\\frac{1}{\\\\sqrt{d_{k}}}");
  assert.equal(parseSynthesisGrade(raw, 2, sources).feedback, `Explain why scores are scaled by ${"\\frac{1}{\\sqrt{d_{k}}}"}.`);
});
