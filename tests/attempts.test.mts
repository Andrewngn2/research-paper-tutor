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

test("a saved attempt is added to the list without reloading it (T0127)", async () => {
  const { savedAttemptFrom, withSavedAttempt, withoutPaperAttempts, MAX_LISTED_ATTEMPTS } = await import("../src/lib/attempts.ts");
  const grade = { score: 1, maxScore: 2, correctConcepts: ["Names the data link"], missingConcepts: ["Citation size"], misconceptions: [], feedback: "You named the link; add how large the citation gain was." };
  const request = {
    paper: { id: "a".repeat(64), filename: "paper.pdf" },
    section: { id: "introduction", title: "Introduction", order: 1 },
    question: "What does the paper compare in the introduction?",
    answer: "Papers with and without data links.",
    grade,
  };
  const saved = savedAttemptFrom(request, "11111111-1111-4111-8111-111111111111", "2026-12-02T10:00:00.000Z");
  assert.deepEqual(saved, { ...request, id: "11111111-1111-4111-8111-111111111111", createdAt: "2026-12-02T10:00:00.000Z" });

  const older = { ...saved, id: "22222222-2222-4222-8222-222222222222", createdAt: "2026-12-01T10:00:00.000Z" };
  const otherPaper = { ...older, id: "33333333-3333-4333-8333-333333333333", paper: { id: "b".repeat(64), filename: "other.pdf" } };
  assert.deepEqual(withSavedAttempt([older, otherPaper], saved).map(({ id }) => id), [saved.id, older.id, otherPaper.id]);
  assert.deepEqual(withSavedAttempt([saved, older], saved).map(({ id }) => id), [saved.id, older.id], "a repeated save is not listed twice");
  const full = Array.from({ length: MAX_LISTED_ATTEMPTS }, (_, n) => ({ ...older, id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` }));
  assert.equal(withSavedAttempt(full, saved).length, MAX_LISTED_ATTEMPTS, "the list stays within the server's cap");
  assert.equal(withSavedAttempt(full, saved)[0].id, saved.id);

  assert.deepEqual(withoutPaperAttempts([saved, older, otherPaper], "a".repeat(64)).map(({ id }) => id), [otherPaper.id]);
});
