import { attemptGradeOfRecord, type SavedAttempt } from "./attempts.ts";

export type PaperLearningResults = {
  questionsAnswered: number;
  averageScorePercent: number;
  conceptsAnsweredWell: string[];
  conceptsNeedingReview: string[];
};

export function summarizePaperAttempts(attempts: SavedAttempt[], paperId: string): PaperLearningResults {
  const paperAttempts = attempts
    .filter((attempt) => attempt.paper.id === paperId)
    .toSorted((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id));
  const conceptStatus = new Map<string, { label: string; answeredWell: boolean }>();

  // A challenged attempt counts with its re-grade (the score of record), for both scores and concepts.
  const grades = paperAttempts.map(attemptGradeOfRecord);
  for (const grade of grades) {
    for (const concept of grade.correctConcepts) {
      const key = concept.trim().toLocaleLowerCase();
      if (key && !conceptStatus.has(key)) conceptStatus.set(key, { label: concept.trim(), answeredWell: true });
    }
    for (const concept of grade.missingConcepts) {
      const key = concept.trim().toLocaleLowerCase();
      if (key && !conceptStatus.has(key)) conceptStatus.set(key, { label: concept.trim(), answeredWell: false });
    }
  }

  const normalizedScores = grades.map((grade) => grade.score / grade.maxScore);
  const averageScorePercent = normalizedScores.length === 0
    ? 0
    : Math.round((normalizedScores.reduce((sum, score) => sum + score, 0) / normalizedScores.length) * 1000) / 10;

  return {
    questionsAnswered: paperAttempts.length,
    averageScorePercent,
    conceptsAnsweredWell: [...conceptStatus.values()].filter(({ answeredWell }) => answeredWell).map(({ label }) => label),
    conceptsNeedingReview: [...conceptStatus.values()].filter(({ answeredWell }) => !answeredWell).map(({ label }) => label),
  };
}

export type PaperAttemptGroup = { paperId: string; filename: string; attempts: SavedAttempt[]; latestAt: string };

/** Groups saved attempts by paper: newest attempt first within a paper, most recently studied paper first. */
export function groupAttemptsByPaper(attempts: SavedAttempt[]): PaperAttemptGroup[] {
  const groups = new Map<string, PaperAttemptGroup>();
  const newestFirst = attempts.toSorted((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id));
  for (const attempt of newestFirst) {
    const group = groups.get(attempt.paper.id);
    if (group) group.attempts.push(attempt);
    else groups.set(attempt.paper.id, { paperId: attempt.paper.id, filename: attempt.paper.filename, attempts: [attempt], latestAt: attempt.createdAt });
  }
  return [...groups.values()];
}
