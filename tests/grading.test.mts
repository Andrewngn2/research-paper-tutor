import assert from "node:assert/strict";
import test from "node:test";

import { AnswerGradingRequestSchema, AnswerGradeSchema, InvalidGradingOutputError, parseAnswerGrade } from "../src/lib/grading.ts";

const context = {
  question: "How does the paper define the citation advantage?",
  gradingRubric: ["Describes the citation difference", "Identifies data-linked publications"],
  sourceSection: { id: "introduction", title: "Introduction", order: 1, content: "The study compares publications linked to research data with those that are not linked." },
  answer: "The advantage means papers that share data get cited more often than papers without a data link.",
};

const grade = {
  score: 2,
  maxScore: 2,
  correctConcepts: ["Explains the citation difference in their own words", "Identifies data-linked papers"],
  missingConcepts: [],
  misconceptions: [],
  feedback: "Your paraphrase captures both the comparison and the citation difference described in the introduction.",
};

test("grading context requires the original question, rubric, source section, and answer", () => {
  assert.equal(AnswerGradingRequestSchema.safeParse(context).success, true);
  assert.equal(AnswerGradingRequestSchema.safeParse({ ...context, gradingRubric: [] }).success, false);
  assert.equal(AnswerGradingRequestSchema.safeParse({ ...context, sourceSection: { ...context.sourceSection, content: " " } }).success, false);
});

test("valid structured feedback accepts a credit-bearing paraphrase", () => {
  assert.deepEqual(parseAnswerGrade(JSON.stringify(grade), context.gradingRubric.length), grade);
});

test("partial scores and misconception feedback remain valid structured results", () => {
  const partial = { ...grade, score: 1, correctConcepts: ["Recognizes the citation difference"], missingConcepts: ["Does not identify the data-linked comparison"], feedback: "You identify a citation difference, but the source compares papers with linked data against papers without it." };
  const misconception = { ...grade, score: 0, correctConcepts: [], missingConcepts: ["Identifies the linked and unlinked groups"], misconceptions: ["Says the study proved data sharing causes more citations"], feedback: "The introduction describes an association. It does not establish that sharing data caused the citation difference." };
  assert.equal(parseAnswerGrade(JSON.stringify(partial), 2).score, 1);
  assert.equal(parseAnswerGrade(JSON.stringify(misconception), 2).misconceptions.length, 1);
});

test("invalid scores, maxima, missing fields, and malformed JSON are rejected", () => {
  assert.equal(AnswerGradeSchema.safeParse({ ...grade, score: 3 }).success, false);
  assert.equal(AnswerGradeSchema.safeParse({ ...grade, score: -1 }).success, false);
  assert.throws(() => parseAnswerGrade(JSON.stringify({ ...grade, maxScore: 1 }), 2), InvalidGradingOutputError);
  assert.throws(() => parseAnswerGrade(JSON.stringify({ score: 1 }), 2), InvalidGradingOutputError);
  assert.throws(() => parseAnswerGrade("no json", 2), InvalidGradingOutputError);
});

test("an answer up to ANSWER_MAX can be graded, saved as an attempt, and kept as a draft (T0123)", async () => {
  const { ANSWER_MAX } = await import("../src/lib/grading.ts");
  const { SaveAttemptRequestSchema } = await import("../src/lib/attempts.ts");
  const { WorkspaceAnswerSchema } = await import("../src/lib/paper-workspaces.ts");
  assert.equal(ANSWER_MAX, 20_000);
  const longest = "a".repeat(ANSWER_MAX);
  const tooLong = "a".repeat(ANSWER_MAX + 1);

  assert.equal(AnswerGradingRequestSchema.safeParse({ ...context, answer: "b".repeat(15_000) }).success, true);
  assert.equal(AnswerGradingRequestSchema.safeParse({ ...context, answer: longest }).success, true);
  assert.equal(AnswerGradingRequestSchema.safeParse({ ...context, answer: tooLong }).success, false);

  const attempt = {
    paper: { id: "a".repeat(64), filename: "paper.pdf" },
    section: { id: context.sourceSection.id, title: context.sourceSection.title, order: context.sourceSection.order },
    question: context.question,
    grade,
  };
  assert.equal(SaveAttemptRequestSchema.safeParse({ ...attempt, answer: longest }).success, true);
  assert.equal(SaveAttemptRequestSchema.safeParse({ ...attempt, answer: tooLong }).success, false);

  const draft = { draft: longest, submitted: longest, grade: null, gradedAnswer: longest, persistence: "idle" };
  const parsedDraft = WorkspaceAnswerSchema.safeParse(draft);
  assert.equal(parsedDraft.success, true, parsedDraft.error?.message);
  assert.equal(WorkspaceAnswerSchema.safeParse({ ...draft, draft: tooLong }).success, false);
});
