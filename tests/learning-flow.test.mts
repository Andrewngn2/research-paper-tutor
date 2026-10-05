import assert from "node:assert/strict";
import test from "node:test";
import { transitionLearningStage, type LearningStage } from "../src/lib/learning-flow.ts";

function run(stage: LearningStage, ...actions: Parameters<typeof transitionLearningStage>[1][]): LearningStage {
  return actions.reduce(transitionLearningStage, stage);
}

test("a section advances through the explicit learning stages", () => {
  assert.equal(run("PREVIEW", { type: "GUIDE_READY" }), "READING");
  assert.equal(run("READING", { type: "QUESTIONS_READY" }), "CHECKPOINT");
  assert.equal(run("CHECKPOINT", { type: "CHECKPOINT_COMPLETE" }), "FEEDBACK");
  assert.equal(run("FEEDBACK", { type: "REVIEW_FEEDBACK" }), "REVIEW");
  assert.equal(run("REVIEW", { type: "ADVANCE_SECTION", hasNextSection: true }), "PREVIEW");
  assert.equal(run("REVIEW", { type: "ADVANCE_SECTION", hasNextSection: false }), "NEXT_SECTION");
});

test("failed or out-of-order work cannot advance the current stage", () => {
  assert.equal(run("PREVIEW", { type: "AI_REQUEST_FAILED" }), "PREVIEW");
  assert.equal(run("READING", { type: "AI_REQUEST_FAILED" }), "READING");
  assert.equal(run("CHECKPOINT", { type: "AI_REQUEST_FAILED" }), "CHECKPOINT");
  assert.equal(run("PREVIEW", { type: "QUESTIONS_READY" }), "PREVIEW");
  assert.equal(run("READING", { type: "CHECKPOINT_COMPLETE" }), "READING");
  assert.equal(run("CHECKPOINT", { type: "REVIEW_FEEDBACK" }), "CHECKPOINT");
});

test("editing an answer returns feedback or review to the checkpoint", () => {
  assert.equal(run("FEEDBACK", { type: "ANSWER_EDITED" }), "CHECKPOINT");
  assert.equal(run("REVIEW", { type: "ANSWER_EDITED" }), "CHECKPOINT");
  assert.equal(run("CHECKPOINT", { type: "ANSWER_EDITED" }), "CHECKPOINT");
});

test("reset returns any terminal or intermediate stage to preview", () => {
  assert.equal(run("NEXT_SECTION", { type: "RESET" }), "PREVIEW");
});
