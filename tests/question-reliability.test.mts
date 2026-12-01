import assert from "node:assert/strict";
import test from "node:test";
import { restoreUnescapedLatex } from "../src/lib/latex-escapes.ts";
import { parseGeneratedQuestions, questionPromptText, QUESTION_REPAIR_INSTRUCTION } from "../src/lib/question-generation.ts";
import { GEMINI_QUESTION_OUTPUT_SCHEMA, GeneratedQuestionDraftSetSchema, QUESTION_LIMITS, type SelectedSection } from "../src/lib/questions.ts";
import { parseAnswerGrade } from "../src/lib/grading.ts";

const section: SelectedSection = { id: "section-10-attention", title: "3.2.1 Scaled Dot-Product Attention", order: 10, content: "We divide each by \\sqrt{d_{k}}, and apply a softmax function to obtain the weights on the values." };

const question = (type: string, concepts = ["Scaling by the square root", "Softmax gradients"]) => ({
  type, difficulty: "intermediate", question: `Why does the ${type} question need the scaling factor?`, expectedConcepts: concepts, gradingRubric: ["Names the factor", "Explains the gradient effect"],
});
const draft = (overrides: Record<string, unknown> = {}) => ({ questions: ["understanding", "mechanism", "application", "critique"].map((type) => question(type)), researchQuestions: [], ...overrides });

test("F156: single-backslash LaTeX that JSON read as control characters is restored", () => {
  // JSON.parse turns the model's `\frac`, `\beta`, `\text` and `\nabla` into form feed, backspace, tab and newline.
  const parsed = JSON.parse('"\\frac{1}{\\\\sqrt{d_{k}}} with \\beta_{1} and \\text{model} or \\nabla f, \\rho"');
  assert.equal(parsed, "\frac{1}{\\sqrt{d_{k}}} with \beta_{1} and \text{model} or \nabla f, \rho", "JSON really produces control characters");
  assert.equal(restoreUnescapedLatex(parsed), "\\frac{1}{\\sqrt{d_{k}}} with \\beta_{1} and \\text{model} or \\nabla f, \\rho");
});

test("F156: ordinary line breaks in model text are kept", () => {
  assert.equal(restoreUnescapedLatex("First point.\nSecond point.\nnext line\nuse it"), "First point.\nSecond point.\nnext line\nuse it");
  assert.deepEqual(restoreUnescapedLatex({ a: ["\tab \t", 3, null] }), { a: ["\\tab \\t", 3, null] });
});

test("F156: generated questions and research questions keep their LaTeX", () => {
  const raw = JSON.stringify(draft({
    researchQuestions: [{ question: "Is the SCALE factor sufficient for large dimensions?", rationale: "The section scales dot products before the softmax.", researchGap: "Whether SCALE is enough remains untested.", sourceEvidence: "We divide each by \\sqrt{d_{k}}" }],
  })).replaceAll("SCALE", "\\frac{1}{\\\\sqrt{d_{k}}}").replace("Why does the understanding", "Why does \\beta in the understanding");
  const set = parseGeneratedQuestions(raw, section);
  assert.equal(set.researchQuestions?.[0].question, "Is the \\frac{1}{\\sqrt{d_{k}}} factor sufficient for large dimensions?");
  assert.equal(set.researchQuestions?.[0].researchGap, "Whether \\frac{1}{\\sqrt{d_{k}}} is enough remains untested.");
  assert.match(set.questions[0].question, /^Why does \\beta in the understanding/);
});

test("F156: grade feedback keeps its LaTeX", () => {
  // As the model writes it: `\frac` and `\beta` with one backslash, `\\sqrt` correctly escaped.
  const raw = '{"score": 2, "maxScore": 4, "correctConcepts": ["Names \\beta_{1}"], "missingConcepts": ["The \\frac{1}{\\\\sqrt{d_{k}}} factor"], "misconceptions": [], "feedback": "Mention why the scores are scaled by \\frac{1}{\\\\sqrt{d_{k}}}."}';
  const grade = parseAnswerGrade(raw, 4);
  assert.equal(grade.correctConcepts[0], "Names \\beta_{1}");
  assert.equal(grade.missingConcepts[0], "The \\frac{1}{\\sqrt{d_{k}}} factor");
  assert.equal(grade.feedback, "Mention why the scores are scaled by \\frac{1}{\\sqrt{d_{k}}}.");
});

test("F157: the Gemini schema and the Zod schema share the same item limits", () => {
  const items = GEMINI_QUESTION_OUTPUT_SCHEMA.properties.questions;
  assert.equal(items.minItems, 4);
  assert.equal(items.maxItems, 4);
  const props = items.items.properties;
  assert.deepEqual([props.expectedConcepts.minItems, props.expectedConcepts.maxItems], [QUESTION_LIMITS.expectedConcepts.min, QUESTION_LIMITS.expectedConcepts.max]);
  assert.deepEqual([props.gradingRubric.minItems, props.gradingRubric.maxItems], [QUESTION_LIMITS.gradingRubric.min, QUESTION_LIMITS.gradingRubric.max]);
  assert.equal(GEMINI_QUESTION_OUTPUT_SCHEMA.properties.researchQuestions.maxItems, QUESTION_LIMITS.researchQuestions.max);
  // The Zod side enforces the very same numbers.
  assert.equal(GeneratedQuestionDraftSetSchema.safeParse(draft({ questions: draft().questions.map((q, i) => i === 3 ? { ...q, expectedConcepts: ["Only one"] } : q) })).success, false, "the QA failure: one concept");
  assert.equal(GeneratedQuestionDraftSetSchema.safeParse(draft()).success, true);
});

test("F157: the repair attempt asks for exactly what failed, and only on repair", () => {
  const first = questionPromptText(section, "a boundary condition", false);
  const repair = questionPromptText(section, "a boundary condition", true);
  assert.ok(!first.includes(QUESTION_REPAIR_INSTRUCTION));
  assert.ok(repair.includes(QUESTION_REPAIR_INSTRUCTION));
  assert.match(QUESTION_REPAIR_INSTRUCTION, /two to six expected concepts/i);
  for (const prompt of [first, repair]) {
    assert.ok(prompt.includes(`Section content begins:\n${section.content}\nSection content ends.`));
    assert.ok(prompt.includes("Use this coverage lens where the section supports it: a boundary condition."));
  }
});
