import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { InvalidQuestionOutputError, parseGeneratedQuestions } from "../src/lib/question-generation.ts";
import { MAX_SELECTED_SECTION_LENGTH, QuestionSetSchema, SelectedSectionSchema, type SelectedSection } from "../src/lib/questions.ts";

const section: SelectedSection = {
  id: "section-3-introduction",
  title: "Introduction",
  order: 3,
  content: "The study compares linked publications and unlinked publications.",
};

function draftSet() {
  return {
    questions: [
      {
        type: "understanding",
        difficulty: "developing",
        question: "How does the introduction define the citation advantage?",
        expectedConcepts: ["A difference in citations", "Publications linked to research data"],
        gradingRubric: ["Describes the citation difference", "Identifies the data-linked publications"],
        hint: "Look at the opening description of the study.",
      },
      {
        type: "mechanism",
        difficulty: "intermediate",
        question: "What comparison allows the authors to examine the citation difference?",
        expectedConcepts: ["Linked publications", "Unlinked publications"],
        gradingRubric: ["Names both groups", "Explains the comparison"],
      },
      {
        type: "application",
        difficulty: "intermediate",
        question: "A paper links its underlying data; which comparison group from the introduction would help examine its citation outcome?",
        expectedConcepts: ["Linked-publication group", "Unlinked-publication comparison"],
        gradingRubric: ["Selects the linked group", "Uses unlinked papers as comparison"],
      },
      {
        type: "critique",
        difficulty: "challenging",
        question: "What can this introductory comparison establish, and what causal claim would require more evidence?",
        expectedConcepts: ["Observed citation difference", "Association alone does not establish causation"],
        gradingRubric: ["States the measured comparison", "Distinguishes association from causation"],
      },
    ],
  };
}

describe("structured question generation parsing", () => {
  it("accepts full-length paper sections and bounds oversized input before it reaches the model", () => {
    const introductionLength = 35_089;
    assert.equal(SelectedSectionSchema.safeParse({ ...section, content: "x".repeat(introductionLength) }).success, true);

    const result = SelectedSectionSchema.safeParse({ ...section, content: "x".repeat(MAX_SELECTED_SECTION_LENGTH + 1) });
    assert.equal(result.success, false);
  });

  it("validates four distinct question types and attaches server-owned IDs and source references", () => {
    let id = 0;
    const result = parseGeneratedQuestions(JSON.stringify(draftSet()), section, () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`);

    assert.equal(QuestionSetSchema.safeParse(result).success, true);
    assert.deepEqual(result.questions.map(({ type }) => type).sort(), ["application", "critique", "mechanism", "understanding"]);
    assert.deepEqual(result.questions.map(({ sourceSection }) => sourceSection.id), Array(4).fill(section.id));
    assert.equal(new Set(result.questions.map(({ id: questionId }) => questionId)).size, 4);
  });

  it("keeps a research proposal whose evidence crosses a PDF line-end hyphen (F032)", () => {
    const pdfSection = { ...section, content: "The study compares linked publica-\ntions and unlinked publications ." };
    const proposal = { question: "Would this comparison generalize to a different publication population?", rationale: "Testing the population boundary would examine generalization.", researchGap: "The comparison concerns linked and unlinked publications.", sourceEvidence: "compares linked publications and unlinked publications." };
    assert.equal(parseGeneratedQuestions(JSON.stringify({ ...draftSet(), researchQuestions: [proposal] }), pdfSection).researchQuestions?.length, 1);
  });

  it("rejects malformed JSON and incomplete structured output", () => {
    assert.throws(() => parseGeneratedQuestions("not json", section), InvalidQuestionOutputError);
    assert.throws(() => parseGeneratedQuestions(JSON.stringify({ questions: [] }), section), InvalidQuestionOutputError);
  });

  it("attaches references to research proposals and drops proposals with invented supporting evidence", () => {
    const proposal = { question: "Would this comparison generalize to a different publication population?", rationale: "Testing the population boundary would examine generalization.", researchGap: "The comparison concerns linked and unlinked publications.", sourceEvidence: "compares linked publications and unlinked publications" };
    const result = parseGeneratedQuestions(JSON.stringify({ ...draftSet(), researchQuestions: [proposal] }), section);
    assert.deepEqual(result.researchQuestions?.[0].sourceSection, result.sourceSection);
    // An unsupported proposal is removed; the valid comprehension questions and other proposals are kept.
    const invented = { ...proposal, question: "Would adding a control group change the observed effect?", sourceEvidence: "There was no control group in this trial." };
    const filtered = parseGeneratedQuestions(JSON.stringify({ ...draftSet(), researchQuestions: [invented, proposal] }), section);
    assert.equal(filtered.questions.length, 4);
    assert.deepEqual(filtered.researchQuestions?.map(({ question }) => question), [proposal.question]);
    assert.deepEqual(parseGeneratedQuestions(JSON.stringify({ ...draftSet(), researchQuestions: [invented] }), section).researchQuestions, []);
    assert.deepEqual(parseGeneratedQuestions(JSON.stringify({ ...draftSet(), researchQuestions: [] }), section).researchQuestions, []);
  });

  it("rejects missing question types and duplicate questions", () => {
    const missingType = draftSet();
    missingType.questions[3].type = "application";
    assert.throws(() => parseGeneratedQuestions(JSON.stringify(missingType), section), InvalidQuestionOutputError);

    const duplicate = draftSet();
    duplicate.questions[3].question = duplicate.questions[2].question;
    assert.throws(() => parseGeneratedQuestions(JSON.stringify(duplicate), section), InvalidQuestionOutputError);
  });
});
