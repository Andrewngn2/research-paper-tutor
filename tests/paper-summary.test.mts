import assert from "node:assert/strict";
import test from "node:test";
import type { SavedAttempt } from "../src/lib/attempts.ts";
import type { BeginnerLesson } from "../src/lib/beginner-lesson.ts";
import type { SectionGuide } from "../src/lib/guides.ts";
import { summarizePaperAttempts } from "../src/lib/paper-results.ts";
import {
  SUMMARY_TEXT, buildPaperSummary, lessonKeyTerms, markdownInline, paperSummaryMarkdown, selectKeyTerms,
  selectReaderQuestions, selectWeakSpots, summarizeSynthesis, type GuideLookup, type PaperSummaryInput,
} from "../src/lib/paper-summary.ts";
import { emptySectionProgress, type SectionProgress, type WorkspaceProgress } from "../src/lib/paper-workspaces.ts";
import type { ReaderQuestionEntry } from "../src/lib/reader-questions.ts";
import type { SynthesisAnswer, SynthesisGrade, SynthesisProgress, SynthesisRecheck } from "../src/lib/synthesis.ts";

const PAPER = "a".repeat(64);
/** One day after `completeSynthesis()` finished, so its delayed re-check is not due yet. */
const NOW = new Date("2026-11-03T12:00:00.000Z");
/** Four days after `completeSynthesis()` finished: the re-check is due. */
const RECHECK_DUE = new Date("2026-11-06T12:00:00.000Z");
const GUIDE_1 = "10000000-0000-4000-8000-000000000001";
const GUIDE_2 = "10000000-0000-4000-8000-000000000002";
const GUIDE_3 = "10000000-0000-4000-8000-000000000003";

const SECTIONS = [
  { id: "s1", title: "Introduction", order: 1, content: "Intro text." },
  { id: "s2", title: "Methods", order: 2, content: "Methods text." },
  { id: "s3", title: "Results", order: 3, content: "Results text." },
  { id: "s4", title: "References", order: 4, content: "[1] A reference." },
];

function term(name: string, definition = `Plain meaning of ${name}.`) {
  return { term: name, definition, example: "", sourceEvidence: `The paper mentions ${name} here.` };
}

function beginnerGuide(sectionId: string, essential: string[], more: string[] = []): SectionGuide {
  const beginner: BeginnerLesson = {
    version: 1, suitable: false, reason: "Short section.", mainIdea: "The section sets up the study.",
    sourceEvidence: "The paper mentions the study here.",
    essentialTerms: essential.map((name) => term(name)), moreTerms: more.map((name) => term(name)),
    help: null, questions: [], writing: null,
  };
  return {
    objective: { text: "Understand the section.", sourceEvidence: "The paper mentions this." },
    prerequisiteConcepts: [], keyIdeas: [], terminology: [], readingPrompts: [], beginner,
    sourceSection: { id: sectionId, title: sectionId, order: 1 },
  };
}

function legacyGuide(sectionId: string): SectionGuide {
  const item = { text: "A key idea of the section.", sourceEvidence: "The paper mentions this idea." };
  return {
    objective: item, prerequisiteConcepts: [], keyIdeas: [item, item], readingPrompts: [item, item],
    terminology: [{ term: "Gradient", meaning: "How fast a value changes.", sourceEvidence: "The gradient is computed." }],
    sourceSection: { id: sectionId, title: sectionId, order: 1 },
  };
}

function section(overrides: Partial<SectionProgress> = {}): SectionProgress {
  return { ...emptySectionProgress(), ...overrides };
}

function attempt(n: number, createdAt: string, correct: string[], missing: string[], paperId = PAPER, sectionTitle = "Methods"): SavedAttempt {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    paper: { id: paperId, filename: "paper.pdf" },
    section: { id: "s2", title: sectionTitle, order: 2 },
    question: `Checkpoint question number ${n} about the method?`,
    answer: "An answer.",
    grade: { score: 1, maxScore: 3, correctConcepts: correct, missingConcepts: missing, misconceptions: [], feedback: "Feedback on the answer." },
    createdAt,
  };
}

function readerEntry(n: number, askedAt: string, overrides: Partial<ReaderQuestionEntry> = {}): ReaderQuestionEntry {
  return {
    id: `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    askedAt, question: `Reader question ${n}?`, selection: null, context: null,
    answer: { answer: `Answer ${n}.`, paperEvidence: [{ quote: "An exact quote from the paper.", explanation: "Shows it." }], background: null, notInSection: false },
    ...overrides,
  };
}

function grade(overrides: Partial<SynthesisGrade> = {}): SynthesisGrade {
  return {
    score: 2, maxScore: 3, feedback: "Clear statement of the problem.", missingPoints: ["Why it matters"], misconceptions: [],
    supportingQuotes: [{ quote: "We study how students learn from papers.", explanation: "States the problem.", source: { role: "abstract", sectionId: null, title: "Abstract", position: "start" } }],
    generalKnowledge: null, ...overrides,
  };
}

function answer(overrides: Partial<SynthesisAnswer> = {}): SynthesisAnswer {
  return { draft: "My answer.", updatedAt: "2026-11-01T10:00:00.000Z", gradedAnswer: "My answer.", grade: grade(), gradedAt: "2026-11-01T10:05:00.000Z", rubricId: GUIDE_1, ...overrides };
}

function completeSynthesis(): SynthesisProgress {
  return {
    startedAt: "2026-11-01T09:00:00.000Z", startedEarly: false, completedAt: "2026-11-02T12:00:00.000Z", rubric: null,
    answers: { problem: answer(), approach: answer(), result: answer(), limitation: answer({ grade: grade({ score: 1, generalKnowledge: "Small samples limit generalization." }) }) },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Key terms

test("lesson key terms come from the beginner vocabulary, or a legacy guide's terminology", () => {
  assert.deepEqual(lessonKeyTerms(beginnerGuide("s1", ["Baseline"], ["Cohort"])).map(({ term: name }) => name), ["Baseline", "Cohort"]);
  assert.deepEqual(lessonKeyTerms(legacyGuide("s1")), [{ term: "Gradient", definition: "How fast a value changes." }]);
});

test("key terms cover every included section in order, with loading, error and no-lesson states", () => {
  const guides: Record<string, GuideLookup> = { [GUIDE_1]: { status: "ready", guide: beginnerGuide("s1", ["Baseline"]) }, [GUIDE_2]: { status: "error" } };
  const result = selectKeyTerms(
    [{ id: "s1", title: "Introduction" }, { id: "s2", title: "Methods" }, { id: "s3", title: "Results" }, { id: "s5", title: "Discussion" }],
    { s1: section({ guideId: GUIDE_1 }), s2: section({ guideId: GUIDE_2 }), s3: section({ guideId: GUIDE_3 }) },
    guides,
  );
  assert.deepEqual(result.map(({ sectionId, status }) => [sectionId, status]), [["s1", "ready"], ["s2", "error"], ["s3", "loading"], ["s5", "no-lesson"]]);
  assert.deepEqual(result[0].terms, [{ term: "Baseline", definition: "Plain meaning of Baseline." }]);
});

test("a term already listed for an earlier section is not repeated, ignoring case", () => {
  const guides: Record<string, GuideLookup> = {
    [GUIDE_1]: { status: "ready", guide: beginnerGuide("s1", ["Baseline", "Cohort"]) },
    [GUIDE_2]: { status: "ready", guide: beginnerGuide("s2", ["cohort", "Effect size"]) },
  };
  const result = selectKeyTerms([{ id: "s1", title: "Introduction" }, { id: "s2", title: "Methods" }], { s1: section({ guideId: GUIDE_1 }), s2: section({ guideId: GUIDE_2 }) }, guides);
  assert.deepEqual(result[1].terms.map(({ term: name }) => name), ["Effect size"]);
});

test("the summary takes key terms only from included sections: skipped ones are left out and merged runs use the merged id", () => {
  const progress: WorkspaceProgress = {
    sectionId: null, pdfPage: 1,
    outline: { reviewed: true, skipped: ["s4"], mergedWithPrevious: ["s3"] },
    sections: {
      s1: section({ guideId: GUIDE_1 }),
      "merged-2-3": section({ guideId: GUIDE_2 }),
      s4: section({ guideId: GUIDE_3 }),
    },
  };
  const model = buildPaperSummary({
    title: "Paper", paperId: PAPER, sections: SECTIONS, progress, attempts: { status: "ready", attempts: [] }, now: NOW,
    guides: {
      [GUIDE_1]: { status: "ready", guide: beginnerGuide("s1", ["Baseline"]) },
      [GUIDE_2]: { status: "ready", guide: beginnerGuide("merged-2-3", ["Cohort"]) },
      [GUIDE_3]: { status: "ready", guide: beginnerGuide("s4", ["Citation"]) },
    },
  });
  assert.deepEqual(model.keyTerms.map(({ sectionId, sectionTitle }) => [sectionId, sectionTitle]), [["s1", "Introduction"], ["merged-2-3", "Methods + Results"]]);
  assert.ok(!JSON.stringify(model.keyTerms).includes("Citation"));
  assert.deepEqual(model.checkpoints, { completed: 0, total: 2 });
});

// ---------------------------------------------------------------------------------------------------------------
// Weak spots

test("weak spots use the latest result for each concept, newest first, for this paper only", () => {
  const attempts = [
    attempt(1, "2026-10-01T00:00:00.000Z", [], ["Randomization", "Control group"]),
    attempt(2, "2026-10-02T00:00:00.000Z", ["randomization"], ["Effect size"], PAPER, "Results"),
    attempt(3, "2026-10-03T00:00:00.000Z", [], ["Sampling"], "b".repeat(64)),
  ];
  const weak = selectWeakSpots(attempts, PAPER);
  assert.deepEqual(weak.map(({ concept, sectionTitle }) => [concept, sectionTitle]), [["Effect size", "Results"], ["Control group", "Methods"]]);
  assert.equal(weak[0].question, "Checkpoint question number 2 about the method?");
  assert.equal(weak[0].answeredAt, "2026-10-02T00:00:00.000Z");
});

test("a concept missed again after being answered well is a weak spot again", () => {
  const attempts = [
    attempt(1, "2026-10-01T00:00:00.000Z", ["Control group"], []),
    attempt(2, "2026-10-05T00:00:00.000Z", [], [" control group "]),
  ];
  assert.deepEqual(selectWeakSpots(attempts, PAPER).map(({ concept }) => concept), ["control group"]);
});

test("weak spots agree with the Results page's concepts needing review", () => {
  const attempts = [
    attempt(1, "2026-10-01T00:00:00.000Z", ["A"], ["B", "C"]),
    attempt(2, "2026-10-02T00:00:00.000Z", ["B"], ["D", "A"]),
    attempt(3, "2026-10-02T00:00:00.000Z", ["E"], ["E"]),
  ];
  const fromSummary = selectWeakSpots(attempts, PAPER).map(({ concept }) => concept).toSorted();
  assert.deepEqual(fromSummary, summarizePaperAttempts(attempts, PAPER).conceptsNeedingReview.toSorted());
});

test("the weak-spot state distinguishes no answers, no weak spots, loading and errors", () => {
  const base: Omit<PaperSummaryInput, "attempts"> = { title: "Paper", paperId: PAPER, sections: SECTIONS, progress: { sectionId: null, pdfPage: 1, sections: {} }, guides: {}, now: NOW };
  assert.deepEqual(buildPaperSummary({ ...base, attempts: { status: "ready", attempts: [] } }).weakSpots, { status: "ready", items: [], checkpointAnswers: 0 });
  assert.deepEqual(buildPaperSummary({ ...base, attempts: { status: "ready", attempts: [attempt(1, "2026-10-01T00:00:00.000Z", ["A"], [])] } }).weakSpots, { status: "ready", items: [], checkpointAnswers: 1 });
  assert.deepEqual(buildPaperSummary({ ...base, attempts: { status: "loading" } }).weakSpots, { status: "loading" });
  assert.deepEqual(buildPaperSummary({ ...base, attempts: { status: "error" } }).weakSpots, { status: "error" });
});

// ---------------------------------------------------------------------------------------------------------------
// Reader questions and synthesis

test("reader questions are grouped by section in reading order, oldest first, and flag sections outside the outline", () => {
  const groups = selectReaderQuestions(SECTIONS, {
    outline: { reviewed: true, skipped: ["s4"], mergedWithPrevious: [] },
    sections: {
      s4: section({ readerQuestions: [readerEntry(4, "2026-10-04T00:00:00.000Z")] }),
      s2: section({ readerQuestions: [readerEntry(3, "2026-10-03T00:00:00.000Z"), readerEntry(2, "2026-10-02T00:00:00.000Z")] }),
      s1: section(),
      unknown: section({ readerQuestions: [readerEntry(9, "2026-10-09T00:00:00.000Z")] }),
    },
  });
  assert.deepEqual(groups.map(({ sectionId, included, questions }) => [sectionId, included, questions.map(({ question }) => question)]), [
    ["s2", true, ["Reader question 2?", "Reader question 3?"]],
    ["s4", false, ["Reader question 4?"]],
  ]);
});

test("the synthesis summary covers not started, partial and complete synthesis", () => {
  assert.equal(summarizeSynthesis(undefined, NOW).status, "not-started");
  const partial = summarizeSynthesis({
    startedAt: "2026-11-01T09:00:00.000Z", startedEarly: true, completedAt: null, rubric: null,
    answers: { problem: answer({ draft: "Edited answer." }), approach: answer({ draft: "Ungraded draft.", gradedAnswer: null, grade: null, gradedAt: null }), result: answer({ draft: "   ", gradedAnswer: null, grade: null, gradedAt: null }) },
  }, NOW);
  assert.equal(partial.status, "in-progress");
  assert.equal(partial.startedEarly, true);
  assert.deepEqual(partial.score, { score: 2, maxScore: 3, graded: 1 });
  assert.deepEqual(partial.parts.map(({ part, answer: text, editedSinceGrading }) => [part, text, editedSinceGrading]), [
    ["problem", "My answer.", true],
    ["approach", "Ungraded draft.", false],
    ["result", null, false],
    ["limitation", null, false],
  ]);
  const complete = summarizeSynthesis(completeSynthesis(), NOW);
  assert.equal(complete.status, "complete");
  assert.deepEqual(complete.score, { score: 7, maxScore: 12, graded: 4 });
});

// ---------------------------------------------------------------------------------------------------------------
// Markdown

function completedPaperInput(): PaperSummaryInput {
  return {
    title: "Learning *from* papers", paperId: PAPER, sections: SECTIONS,
    progress: {
      sectionId: "s3", pdfPage: 1,
      outline: { reviewed: true, skipped: ["s4"], mergedWithPrevious: [] },
      synthesis: completeSynthesis(),
      sections: {
        s1: section({ stage: "REVIEW", guideId: GUIDE_1, readerQuestions: [readerEntry(1, "2026-10-01T00:00:00.000Z", { selection: "a highlighted phrase", answer: { answer: "It means <b>this</b>.", paperEvidence: [], background: "General context.", notInSection: true } })] }),
        s2: section({ stage: "NEXT_SECTION", guideId: GUIDE_2 }),
        s3: section({ stage: "FEEDBACK" }),
      },
    },
    guides: {
      [GUIDE_1]: { status: "ready", guide: beginnerGuide("s1", ["Baseline"]) },
      [GUIDE_2]: { status: "ready", guide: legacyGuide("s2") },
    },
    attempts: { status: "ready", attempts: [attempt(1, "2026-10-01T00:00:00.000Z", [], ["Control group"])] },
    now: NOW,
  };
}

test("the Markdown copy contains every section of a completed paper's page", () => {
  const markdown = paperSummaryMarkdown(buildPaperSummary(completedPaperInput()));
  const headings = markdown.split("\n").filter((line) => line.startsWith("#"));
  assert.deepEqual(headings, [
    "# Learning \\*from\\* papers",
    "## Paper test",
    "### The problem", "### The approach", "### The main result", "### A limitation or open question",
    "## Key terms",
    "### Introduction", "### Methods", "### Results",
    "## Weak spots",
    "## Your questions",
    "### Introduction",
  ]);
  for (const expected of [
    "3 of 3 sections with a completed checkpoint",
    "Completed 2026-11-02, 7 of 12 points",
    "> My answer.",
    "**Grade:** 2 / 3 (graded 2026-11-01)",
    "**Feedback:** Clear statement of the problem.",
    "**Still missing:**\n\n- Why it matters",
    "> “We study how students learn from papers.”\n> — Abstract: States the problem.",
    `**${SUMMARY_TEXT.generalKnowledge}:** Small samples limit generalization.`,
    "- **Baseline**: Plain meaning of Baseline.",
    "- **Gradient**: How fast a value changes.",
    `_${SUMMARY_TEXT.noLesson}_`,
    "- **Control group** — Methods, 2026-10-01. Question: Checkpoint question number 1 about the method?",
    "**Q (2026-10-01):** Reader question 1?",
    "Highlighted: “a highlighted phrase”",
    "**A:** It means \\<b\\>this\\</b\\>.",
    `**${SUMMARY_TEXT.background}:** General context.`,
  ]) assert.ok(markdown.includes(expected), `missing: ${expected}\n---\n${markdown}`);
  assert.ok(!markdown.includes("References"), "skipped sections are not listed");
  assert.ok(!/\n{3,}/u.test(markdown) && markdown.endsWith("\n") && !markdown.endsWith("\n\n"));
});

test("the Markdown copy of a barely started paper shows each section's empty state", () => {
  const markdown = paperSummaryMarkdown(buildPaperSummary({
    title: "Fresh paper", paperId: PAPER, sections: SECTIONS, progress: { sectionId: null, pdfPage: 1, sections: {} }, guides: {}, attempts: { status: "ready", attempts: [] }, now: NOW,
  }));
  assert.equal(markdown, [
    "# Fresh paper", "",
    "Your paper summary · 0 of 4 sections with a completed checkpoint", "",
    "## Paper test", "", `_${SUMMARY_TEXT.synthesisNotStarted}_`, "",
    "## Key terms", "", `_${SUMMARY_TEXT.noKeyTermsAtAll}_`, "",
    "## Weak spots", "", `_${SUMMARY_TEXT.noCheckpointAnswers}_`, "",
    "## Your questions", "", `_${SUMMARY_TEXT.noReaderQuestions}_`, "",
  ].join("\n"));
});

test("the Markdown copy of a partial synthesis marks unanswered, ungraded and edited parts", () => {
  const input = completedPaperInput();
  input.progress = { ...input.progress, synthesis: {
    startedAt: "2026-11-01T09:00:00.000Z", startedEarly: true, completedAt: null, rubric: null,
    answers: { problem: answer({ draft: "Edited answer." }), approach: answer({ draft: "Ungraded draft.", gradedAnswer: null, grade: null, gradedAt: null }) },
  } };
  input.attempts = { status: "error" };
  input.guides = { [GUIDE_1]: { status: "loading" } };
  const markdown = paperSummaryMarkdown(buildPaperSummary(input), (iso) => `day ${iso.slice(8, 10)}`);
  for (const expected of [
    "1 of 4 parts graded, 2 of 3 points, started early",
    `_${SUMMARY_TEXT.editedSinceGrading}_`,
    "> Ungraded draft.\n\n_Not graded yet._",
    `### A limitation or open question\n\n*Describe one limitation of the work, or one question it leaves open.*\n\n_${SUMMARY_TEXT.partNotAnswered}_`,
    `### Introduction\n\n_${SUMMARY_TEXT.lessonLoading}_`,
    `### Methods\n\n_${SUMMARY_TEXT.lessonLoading}_`,
    `_${SUMMARY_TEXT.weakSpotsError}_`,
    "(graded day 01)",
  ]) assert.ok(markdown.includes(expected), `missing: ${expected}\n---\n${markdown}`);
});

// ---------------------------------------------------------------------------------------------------------------
// Delayed re-check (T0036)

function recheck(overrides: Partial<SynthesisRecheck> = {}): SynthesisRecheck {
  return {
    part: "limitation", createdAt: "2026-11-06T09:00:00.000Z", postponedUntil: null, dismissedAt: null, draft: "", answer: null,
    grade: null, gradedAt: null, rubricId: null, previous: null, ...overrides,
  };
}

function summaryWithRecheck(synthesisRecheck: SynthesisRecheck | undefined, now: Date) {
  const input = completedPaperInput();
  input.progress = { ...input.progress, synthesis: { ...completeSynthesis(), recheck: synthesisRecheck } };
  const model = buildPaperSummary({ ...input, now });
  return { model, markdown: paperSummaryMarkdown(model) };
}

test("earlier synthesis answers are hidden on the summary while a re-check is due or postponed", () => {
  const cases = [
    ["due before the learner acts on it", undefined],
    ["due with a saved draft", recheck({ draft: "Half-written re-check." })],
    ["postponed until tomorrow", recheck({ postponedUntil: "2026-11-07T08:00:00.000Z" })],
  ] as const;
  for (const [label, saved] of cases) {
    const { model, markdown } = summaryWithRecheck(saved, RECHECK_DUE);
    assert.equal(model.synthesis.hiddenForRecheck, true, label);
    assert.deepEqual(model.synthesis.parts, [], label);
    assert.ok(markdown.includes(`_${SUMMARY_TEXT.hiddenForRecheck}_`), label);
    assert.ok(markdown.includes("Completed 2026-11-02, 7 of 12 points"), label);
    for (const leaked of ["My answer.", "Small samples limit generalization.", "### The problem", "Half-written re-check."]) {
      assert.ok(!markdown.includes(leaked), `${label}: ${leaked}`);
    }
  }
});

test("earlier synthesis answers show again before the re-check is due and once it is answered or dismissed", () => {
  const gradedRecheck = recheck({ draft: "Later answer.", answer: "Later answer.", grade: grade(), gradedAt: "2026-11-06T10:00:00.000Z" });
  const cases = [
    ["not due yet", undefined, NOW],
    ["answered", gradedRecheck, RECHECK_DUE],
    ["dismissed", recheck({ dismissedAt: "2026-11-06T10:00:00.000Z" }), RECHECK_DUE],
  ] as const;
  for (const [label, saved, now] of cases) {
    const { model, markdown } = summaryWithRecheck(saved, now);
    assert.equal(model.synthesis.hiddenForRecheck, false, label);
    assert.equal(model.synthesis.parts.length, 4, label);
    assert.ok(markdown.includes("> My answer."), label);
    assert.ok(!markdown.includes(SUMMARY_TEXT.hiddenForRecheck), label);
  }
});

test("inline Markdown collapses whitespace and escapes syntax characters", () => {
  assert.equal(markdownInline("  a_b *c*\n[link](x) <tag> | `code` \\ "), "a\\_b \\*c\\* \\[link\\](x) \\<tag\\> \\| \\`code\\` \\\\");
});
