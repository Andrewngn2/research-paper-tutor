import assert from "node:assert/strict";
import test from "node:test";
import {
  ReaderQuestionRequestSchema, askableSelection, checkpointFollowUpLabel, clampReaderQuestion, lessonChoiceLabel,
} from "../src/lib/reader-questions.ts";

test("lessonChoiceLabel names the question and the chosen option", () => {
  assert.equal(lessonChoiceLabel("Why is attention parallel?", "Because it is recurrent."), "Question: Why is attention parallel? · Chosen: Because it is recurrent.");
});

test("checkpointFollowUpLabel joins missing concepts, falling back to misconceptions", () => {
  assert.equal(checkpointFollowUpLabel("What limits RNNs?", ["sequential computation", "memory"], ["speed only"]), "Question: What limits RNNs? · Missing: sequential computation; memory");
  assert.equal(checkpointFollowUpLabel("What limits RNNs?", [], ["speed only", "size"]), "Question: What limits RNNs? · Missing: speed only; size");
});

test("context labels never exceed the 600-character schema limit", () => {
  const long = "x".repeat(900);
  const lesson = lessonChoiceLabel(long, long);
  const checkpoint = checkpointFollowUpLabel(long, [long], []);
  assert.equal(lesson.length, 600);
  assert.equal(checkpoint.length, 600);
  assert.ok(lesson.endsWith("…"));
  const body = { paperId: "p", sectionId: "s", question: "Why?", selection: null, context: { kind: "lesson-choice", label: lesson } };
  assert.equal(ReaderQuestionRequestSchema.safeParse(body).success, true);
});

test("askableSelection accepts trimmed text of 3 to 1,500 characters", () => {
  assert.equal(askableSelection("  the attention layer \n"), "the attention layer");
  assert.equal(askableSelection("ab"), null);
  assert.equal(askableSelection("   a  "), null);
  assert.equal(askableSelection("abc"), "abc");
  assert.equal(askableSelection("y".repeat(1500)), "y".repeat(1500));
  assert.equal(askableSelection("y".repeat(1501)), null);
  assert.equal(askableSelection(`  ${"y".repeat(1500)}  `), "y".repeat(1500));
});

test("clampReaderQuestion trims and caps the question at 500 characters", () => {
  assert.equal(clampReaderQuestion("  Why?  "), "Why?");
  assert.equal(clampReaderQuestion("q".repeat(700)).length, 500);
  assert.equal(clampReaderQuestion("   "), "");
});
