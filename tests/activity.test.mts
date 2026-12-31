import assert from "node:assert/strict";
import test from "node:test";
import type { SavedAttempt } from "../src/lib/attempts.ts";
import { activityLevel, buildActivityCalendar, dayKey } from "../src/lib/activity.ts";

/** An attempt at local noon on the given day, so the tests hold in any time zone. */
function attemptOn(year: number, month: number, day: number, score = 1, maxScore = 2): SavedAttempt {
  return {
    id: `${year}${month}${day}-${Math.random()}`,
    paper: { id: "paper-a", filename: "paper-a.pdf" },
    section: { id: "section-1", title: "Introduction", order: 1 },
    question: "Why?",
    answer: "Because.",
    grade: { score, maxScore, correctConcepts: [], missingConcepts: [], misconceptions: [], feedback: "Good." },
    createdAt: new Date(year, month - 1, day, 12).toISOString(),
  };
}

test("activity levels use fixed steps", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 6, 7, 30].map(activityLevel), [0, 1, 2, 2, 3, 3, 4, 4]);
});

test("calendar has 13 Sunday-first weeks ending this week and counts answers per local day", () => {
  const today = new Date(2026, 10, 5, 15); // Thursday 5 Nov 2026
  const calendar = buildActivityCalendar([
    attemptOn(2026, 11, 5), attemptOn(2026, 11, 5), attemptOn(2026, 11, 4, 2, 2), attemptOn(2026, 11, 3, 0, 2),
    attemptOn(2026, 10, 20), attemptOn(2026, 1, 1),
  ], today);
  assert.equal(calendar.weeks.length, 13);
  assert.ok(calendar.weeks.every((week) => week.length === 7 && week[0].date.getDay() === 0));
  const last = calendar.weeks[12];
  assert.equal(dayKey(last[4].date), "2026-11-05");
  assert.equal(last[4].count, 2);
  assert.equal(last[4].level, 2);
  assert.equal(last[5].future, true);
  assert.equal(calendar.total, 5, "an attempt outside the window is not counted");
  assert.equal(calendar.activeDays, 4);
  assert.equal(calendar.currentStreak, 3);
  assert.equal(calendar.answeredToday, true);
  assert.equal(calendar.longestStreak, 3);
  assert.equal(calendar.averageScorePercent, 50);
  assert.ok(calendar.months.some(({ label }) => label === "Nov"));
});

test("month labels never sit close enough to overlap", () => {
  for (let day = 0; day < 366; day += 1) {
    const { months } = buildActivityCalendar([], new Date(2026, 0, 1 + day), 53);
    for (let index = 1; index < months.length; index += 1) assert.ok(months[index].column - months[index - 1].column >= 3, `day ${day}`);
  }
});

test("a streak survives an empty today, and an empty history has no average", () => {
  const today = new Date(2026, 10, 5, 9);
  const waiting = buildActivityCalendar([attemptOn(2026, 11, 4), attemptOn(2026, 11, 3)], today);
  assert.equal(waiting.currentStreak, 2);
  assert.equal(waiting.answeredToday, false);
  const empty = buildActivityCalendar([], today);
  assert.equal(empty.total, 0);
  assert.equal(empty.currentStreak, 0);
  assert.equal(empty.averageScorePercent, null);
});
