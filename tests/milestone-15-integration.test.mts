import assert from "node:assert/strict";
import test from "node:test";
import { completeChallenge, pendingChallenge } from "../src/lib/grade-challenge.ts";
import { claimSynthesisChallenge, finishSynthesisChallenge } from "../src/lib/synthesis-challenge.ts";
import {
  SYNTHESIS_RUBRIC_VERSION, emptySynthesisProgress, parseSynthesisGrade, recordSynthesisGrade, selectSynthesisSources, sourceRef,
  type SynthesisPart, type SynthesisProgress, type SynthesisRubric,
} from "../src/lib/synthesis.ts";
import { chooseRecheckPart, recheckGradingTarget } from "../src/lib/synthesis-recheck.ts";
import { selectWeakSpots, summarizeSynthesis } from "../src/lib/paper-summary.ts";
import type { SavedAttempt } from "../src/lib/attempts.ts";
import type { AnswerGrade } from "../src/lib/grading.ts";

// Milestone 15 integration glue: a completed T0033 challenge's re-grade is the score of record for the T0035
// summary page and the T0036 re-check (part selection and the earlier grade it is compared with).

const NOW = new Date("2026-11-06T12:00:00.000Z");
const TOKEN = "00000000-0000-4000-8000-0000000000aa";
const GRADED_AT = "2026-11-01T11:00:00.000Z";

const sections = [
  { id: "s1", title: "Abstract", order: 1, content: "We study whether sleep improves recall in adolescents. Students who slept eight hours recalled more word pairs than students who slept five hours." },
  { id: "s2", title: "1 Introduction", order: 2, content: "Little is known about adolescents, whose sleep is often restricted by early school start times. We ran a randomized trial with 120 students." },
  { id: "s4", title: "3 Discussion", order: 4, content: "Longer sleep improved recall by 18 percent. Our sample came from a single school, so the results may not generalize. Future work should test other age groups." },
];
const sources = selectSynthesisSources(sections);
const c = (criterion: string, sourceQuote: string) => ({ criterion, sourceQuote });
const rubric: SynthesisRubric = {
  id: "00000000-0000-4000-8000-000000000001", version: SYNTHESIS_RUBRIC_VERSION, createdAt: "2026-11-01T10:00:00.000Z", model: "gemini-test",
  sources: sources.map(sourceRef),
  parts: {
    problem: [c("Little is known about adolescents.", "Little is known about adolescents"), c("Sleep is restricted by school start times.", "restricted by early school start times")],
    approach: [c("A randomized trial of 120 students.", "We ran a randomized trial with 120 students"), c("Eight versus five hours.", "Students who slept eight hours recalled more word pairs")],
    result: [c("Longer sleep improved recall.", "Longer sleep improved recall by 18 percent"), c("By 18 percent.", "improved recall by 18 percent")],
    limitation: [c("A single school.", "Our sample came from a single school"), c("Other age groups untested.", "Future work should test other age groups")],
  },
};
const synthesisGrade = (score: number) => parseSynthesisGrade(JSON.stringify({
  score, maxScore: 2, feedback: score < 2 ? "You named the trial but not the comparison." : "You covered both points.",
  missingPoints: score < 2 ? ["The two sleep conditions."] : [], misconceptions: [], supportingQuotes: [], generalKnowledge: null,
}), 2, sources);

/** All four parts graded; `approach` scored 1 / 2 and every other part 2 / 2. */
function completedSynthesis(): SynthesisProgress {
  let synthesis: SynthesisProgress = { ...emptySynthesisProgress(), startedAt: "2026-11-01T09:00:00.000Z" };
  for (const part of ["problem", "approach", "result", "limitation"] as const satisfies readonly SynthesisPart[]) {
    synthesis = recordSynthesisGrade(synthesis, part, { submitted: `My ${part} answer.`, response: { rubric, grade: synthesisGrade(part === "approach" ? 1 : 2), gradedAt: GRADED_AT } });
  }
  return synthesis;
}

/** The same synthesis after the `approach` grade was challenged and revised to 2 / 2. */
function challengedSynthesis(): SynthesisProgress {
  const reason = "Randomized way means a randomized trial.";
  const claimed = claimSynthesisChallenge(completedSynthesis(), "approach", { gradedAt: GRADED_AT, reason, now: NOW, leaseToken: TOKEN });
  assert.ok(claimed.ok);
  const challenge = completeChallenge(pendingChallenge(reason, NOW, TOKEN), {
    decision: "revised", explanation: "Your answer does describe the randomized design.", regrade: synthesisGrade(2),
  }, "gemini-test", NOW);
  const finished = finishSynthesisChallenge(claimed.synthesis, "approach", TOKEN, challenge);
  assert.ok(finished);
  return finished;
}

test("the delayed re-check picks its part by the score of record", () => {
  assert.equal(chooseRecheckPart(completedSynthesis().answers), "approach", "without a challenge the lowest part is asked again");
  assert.equal(chooseRecheckPart(challengedSynthesis().answers), "limitation", "after the re-grade every part ties, so the limitation wins");
});

test("the re-check compares with the score of record, not the original grade", () => {
  const synthesis = challengedSynthesis();
  const withRecheck: SynthesisProgress = {
    ...synthesis,
    recheck: { part: "approach", createdAt: NOW.toISOString(), postponedUntil: null, dismissedAt: null, draft: "", answer: null, grade: null, gradedAt: null, rubricId: null, previous: null },
  };
  const target = recheckGradingTarget(withRecheck, NOW);
  assert.ok(target.ok);
  assert.equal(target.previous.grade.score, 2);
});

test("the paper summary shows the synthesis score of record", () => {
  // Graded moments ago, so the delayed re-check is not due and the parts are shown.
  const summary = summarizeSynthesis(challengedSynthesis(), new Date(GRADED_AT));
  assert.equal(summary.parts.find(({ part }) => part === "approach")?.grade?.score, 2);
  assert.equal(summary.score.score, 8);
});

test("summary weak spots use a challenged checkpoint attempt's re-grade", () => {
  const original: AnswerGrade = {
    score: 1, maxScore: 3, correctConcepts: ["Sleep helps recall"], missingConcepts: ["Trial design", "Effect size"], misconceptions: [],
    feedback: "You explained the main idea but missed the design and effect size.",
  };
  const challenge = completeChallenge<AnswerGrade>(pendingChallenge("My paraphrase covers the trial design.", NOW, TOKEN), {
    decision: "revised", explanation: "Your answer does describe the trial design.",
    regrade: { ...original, score: 2, correctConcepts: ["Sleep helps recall", "Trial design"], missingConcepts: ["Effect size"] },
  }, "gemini-test", NOW);
  const attempt: SavedAttempt = {
    id: "00000000-0000-4000-8000-000000000010", paper: { id: "paper-a", filename: "paper-a.pdf" }, section: { id: "section-1", title: "Introduction", order: 1 },
    question: "How does the study test whether sleep improves recall?", answer: "They compared students who slept different amounts.",
    grade: original, challenge, createdAt: "2026-11-06T10:00:00.000Z",
  };
  assert.deepEqual(selectWeakSpots([attempt], "paper-a").map(({ concept }) => concept), ["Effect size"]);
});
