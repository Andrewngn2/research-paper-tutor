import assert from "node:assert/strict";
import test from "node:test";
import type { SavedAttempt } from "../src/lib/attempts.ts";
import { groupAttemptsByPaper, summarizePaperAttempts } from "../src/lib/paper-results.ts";

function attempt(id: string, paperId: string, createdAt: string, score: number, maxScore: number, correctConcepts: string[], missingConcepts: string[]): SavedAttempt {
  return {
    id: `${id}-0000-4000-8000-000000000000`,
    paper: { id: paperId, filename: `${paperId}.pdf` },
    section: { id: "section-1", title: "Introduction", order: 1 },
    question: "How does the described process affect the outcome?",
    answer: "The process changes the measured outcome.",
    grade: { score, maxScore, correctConcepts, missingConcepts, misconceptions: [], feedback: "The response explains the outcome." },
    createdAt,
  };
}

test("counts repeat submissions separately and averages normalized scores for only the selected paper", () => {
  const attempts = [
    attempt("00000001", "paper-a", "2026-10-01T00:00:00.000Z", 1, 2, ["Mechanism"], ["Outcome"]),
    attempt("00000002", "paper-a", "2026-10-02T00:00:00.000Z", 3, 4, ["Outcome"], ["Mechanism"]),
    attempt("00000003", "paper-b", "2026-10-03T00:00:00.000Z", 5, 5, ["Other paper concept"], []),
  ];

  assert.deepEqual(summarizePaperAttempts(attempts, "paper-a"), {
    questionsAnswered: 2,
    averageScorePercent: 62.5,
    conceptsAnsweredWell: ["Outcome"],
    conceptsNeedingReview: ["Mechanism"],
  });
});

test("returns a zeroed summary for a paper with no saved attempts", () => {
  assert.deepEqual(summarizePaperAttempts([], "empty-paper"), {
    questionsAnswered: 0,
    averageScorePercent: 0,
    conceptsAnsweredWell: [],
    conceptsNeedingReview: [],
  });
});

test("groups attempts by paper with the most recently studied paper first", () => {
  const groups = groupAttemptsByPaper([
    attempt("00000001", "paper-a", "2026-11-01T10:00:00.000Z", 1, 2, [], []),
    attempt("00000002", "paper-b", "2026-11-03T10:00:00.000Z", 2, 2, [], []),
    attempt("00000003", "paper-a", "2026-11-02T10:00:00.000Z", 2, 2, [], []),
  ]);
  assert.deepEqual(groups.map(({ paperId, attempts }) => [paperId, attempts.map(({ createdAt }) => createdAt.slice(0, 10))]), [
    ["paper-b", ["2026-11-03"]],
    ["paper-a", ["2026-11-02", "2026-11-01"]],
  ]);
  assert.equal(groups[1].latestAt, "2026-11-02T10:00:00.000Z");
  assert.deepEqual(groupAttemptsByPaper([]), []);
});
