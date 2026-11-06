import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CHECKPOINT_QUESTIONS_PER_SECTION, LESSON_CALLS, QUESTION_GENERATION_CALLS, SYNTHESIS_CALLS,
  describeAiCallEstimate, estimateAiCalls, estimateDays,
} from "../src/lib/ai-usage-estimate.ts";
import { QuestionSetSchema } from "../src/lib/questions.ts";
import {
  buildSectionOutline, defaultSectionOutline, mergeOutlineEntryIntoPrevious, navigableSections, setOutlineEntrySkipped,
  type OutlineSourceSection,
} from "../src/lib/section-outline.ts";

function section(order: number, title: string): OutlineSourceSection {
  return { id: `section-${order}-${title.toLowerCase()}`, title, order, content: `${title} body text. `.repeat(20) };
}

const paper = ["Abstract", "Introduction", "Methods", "Results", "Discussion", "References"].map((title, index) => section(index + 1, title));

function sections(count: number): OutlineSourceSection[] {
  return Array.from({ length: count }, (_, index) => section(index + 1, `Part${index + 1}`));
}

describe("AI call estimate formula", () => {
  it("uses the documented per-section and synthesis constants", () => {
    assert.deepEqual(LESSON_CALLS, { min: 1, max: 2 });
    assert.deepEqual(QUESTION_GENERATION_CALLS, { min: 1, max: 3 });
    assert.deepEqual(SYNTHESIS_CALLS, { min: 4, max: 5 });
  });

  it("grades one call per checkpoint question, matching the question-set schema", () => {
    assert.equal(CHECKPOINT_QUESTIONS_PER_SECTION, 4);
    const reference = { id: "section-1-intro", title: "Intro", order: 1 };
    const question = (index: number) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      type: "understanding", difficulty: "developing", question: "What does the section claim?",
      expectedConcepts: ["A claim", "Its support"], gradingRubric: ["States the claim", "Names the support"], sourceSection: reference,
    });
    const set = (count: number) => ({ sourceSection: reference, questions: Array.from({ length: count }, (_, index) => question(index + 1)) });
    assert.equal(QuestionSetSchema.safeParse(set(CHECKPOINT_QUESTIONS_PER_SECTION)).success, true);
    assert.equal(QuestionSetSchema.safeParse(set(CHECKPOINT_QUESTIONS_PER_SECTION - 1)).success, false);
    assert.equal(QuestionSetSchema.safeParse(set(CHECKPOINT_QUESTIONS_PER_SECTION + 1)).success, false);
  });

  it("computes sections × (6 to 9) plus the synthesis (4 to 5)", () => {
    assert.deepEqual(estimateAiCalls(sections(1)), { sections: 1, minCalls: 10, maxCalls: 14 });
    assert.deepEqual(estimateAiCalls(sections(5)), { sections: 5, minCalls: 34, maxCalls: 50 });
    assert.deepEqual(estimateAiCalls(sections(12)), { sections: 12, minCalls: 76, maxCalls: 113 });
    for (const count of [1, 2, 7, 30]) {
      const perMin = LESSON_CALLS.min + QUESTION_GENERATION_CALLS.min + CHECKPOINT_QUESTIONS_PER_SECTION;
      const perMax = LESSON_CALLS.max + QUESTION_GENERATION_CALLS.max + CHECKPOINT_QUESTIONS_PER_SECTION;
      assert.deepEqual(estimateAiCalls(sections(count)), { sections: count, minCalls: count * perMin + SYNTHESIS_CALLS.min, maxCalls: count * perMax + SYNTHESIS_CALLS.max });
    }
  });

  it("estimates nothing when no section is included", () => {
    assert.deepEqual(estimateAiCalls([]), { sections: 0, minCalls: 0, maxCalls: 0 });
  });
});

describe("estimate follows the outline", () => {
  it("counts only kept sections and updates as sections are skipped, included and merged", () => {
    // References starts skipped, leaving five included rows.
    const initial = defaultSectionOutline(paper);
    const kept = (outline: typeof initial) => navigableSections(buildSectionOutline(paper, outline));
    assert.deepEqual(estimateAiCalls(kept(initial)), { sections: 5, minCalls: 34, maxCalls: 50 });

    const skipped = setOutlineEntrySkipped(paper, initial, paper[0].id, true);
    assert.equal(estimateAiCalls(kept(skipped)).sections, 4);

    const merged = mergeOutlineEntryIntoPrevious(paper, skipped, paper[3].id);
    assert.deepEqual(estimateAiCalls(kept(merged)), { sections: 3, minCalls: 22, maxCalls: 32 });

    const included = setOutlineEntrySkipped(paper, merged, paper[5].id, false);
    assert.equal(estimateAiCalls(kept(included)).sections, 4);
  });

  it("treats legacy progress without an outline as every section kept", () => {
    assert.equal(estimateAiCalls(navigableSections(buildSectionOutline(paper, undefined))).sections, 6);
  });
});

describe("days at the daily limit", () => {
  it("rounds up both ends of the range at the configured limit", () => {
    const twelve = estimateAiCalls(sections(12));
    assert.deepEqual(estimateDays(twelve, 60), { min: 2, max: 2 });
    assert.deepEqual(estimateDays(twelve, 40), { min: 2, max: 3 });
    assert.deepEqual(estimateDays(estimateAiCalls(sections(5)), 60), { min: 1, max: 1 });
    assert.deepEqual(estimateDays(twelve, 1), { min: 76, max: 113 });
  });

  it("returns null when the limit is missing or invalid", () => {
    const estimate = estimateAiCalls(sections(3));
    for (const limit of [null, 0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(estimateDays(estimate, limit), null, String(limit));
  });
});

describe("estimate text", () => {
  it("includes the days figure at the configured limit", () => {
    assert.equal(describeAiCallEstimate(estimateAiCalls(sections(12)), 40), "About 76–113 AI requests for 12 sections and the final synthesis, roughly 2–3 days at your daily limit of 40.");
    assert.equal(describeAiCallEstimate(estimateAiCalls(sections(12)), 60), "About 76–113 AI requests for 12 sections and the final synthesis, roughly 2 days at your daily limit of 60.");
    assert.equal(describeAiCallEstimate(estimateAiCalls(sections(1)), 60), "About 10–14 AI requests for 1 section and the final synthesis, roughly 1 day at your daily limit of 60.");
  });

  it("hides the days figure when usage data is missing", () => {
    assert.equal(describeAiCallEstimate(estimateAiCalls(sections(5)), null), "About 34–50 AI requests for 5 sections and the final synthesis.");
  });
});
