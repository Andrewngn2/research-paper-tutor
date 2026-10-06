import assert from "node:assert/strict";
import test from "node:test";
import { SaveAttemptRequestSchema, SavedAttemptSchema } from "../src/lib/attempts.ts";

const request = {
  paper: { id: "a".repeat(64), filename: "paper.pdf" },
  section: { id: "section-2-results", title: "Results", order: 2 },
  question: "How does the intervention change the measured outcome?",
  answer: "It increases the measured outcome by changing the process.",
  grade: { score: 2, maxScore: 2, correctConcepts: ["change"], missingConcepts: [], misconceptions: [], feedback: "The response explains the measured change clearly." },
};

test("saved attempt request retains paper, section, answer, and validated grading result", () => {
  assert.deepEqual(SaveAttemptRequestSchema.parse(request), request);
  assert.equal(SavedAttemptSchema.safeParse({ ...request, id: "5f89cc68-504e-4bf0-a1e7-822f77280c5d", createdAt: "2026-10-05T20:00:00.000Z" }).success, true);
  assert.equal(SavedAttemptSchema.safeParse({ ...request, id: "5f89cc68-504e-4bf0-a1e7-822f77280c5d", createdAt: "2026-10-05T20:00:00+00:00" }).success, true);
});

test("saved attempt validation rejects an invalid score or missing section reference", () => {
  assert.equal(SaveAttemptRequestSchema.safeParse({ ...request, grade: { ...request.grade, score: 3 } }).success, false);
  assert.equal(SaveAttemptRequestSchema.safeParse({ ...request, section: { id: "section-2-results", title: "Results", order: 0 } }).success, false);
});
