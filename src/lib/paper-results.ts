import type { SavedAttempt } from "./attempts.ts";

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

  for (const attempt of paperAttempts) {
    for (const concept of attempt.grade.correctConcepts) {
      const key = concept.trim().toLocaleLowerCase();
      if (key && !conceptStatus.has(key)) conceptStatus.set(key, { label: concept.trim(), answeredWell: true });
    }
    for (const concept of attempt.grade.missingConcepts) {
      const key = concept.trim().toLocaleLowerCase();
      if (key && !conceptStatus.has(key)) conceptStatus.set(key, { label: concept.trim(), answeredWell: false });
    }
  }

  const normalizedScores = paperAttempts.map((attempt) => attempt.grade.score / attempt.grade.maxScore);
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
