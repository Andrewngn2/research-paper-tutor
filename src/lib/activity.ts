import { attemptGradeOfRecord, type SavedAttempt } from "./attempts.ts";

/** One square in the activity calendar: a local calendar day and how many questions were answered on it. */
export type ActivityDay = { key: string; date: Date; count: number; level: 0 | 1 | 2 | 3 | 4; future: boolean };

export type ActivityCalendar = {
  /** Columns of seven days, Sunday first, oldest week first. */
  weeks: ActivityDay[][];
  /** Month labels and the week column each one starts on. */
  months: { label: string; column: number }[];
  total: number;
  activeDays: number;
  currentStreak: number;
  longestStreak: number;
  /** Whether the current local day already has an answer (the streak is safe for today). */
  answeredToday: boolean;
  averageScorePercent: number | null;
};

/** The default window: about one quarter. */
export const ACTIVITY_WEEKS = 13;
/** The calendar shows a full year, GitHub-style. */
export const ACTIVITY_DISPLAY_WEEKS = 53;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A label needs this many week columns before the next one, or the two overlap. */
const MIN_LABEL_COLUMNS = 3;

/** Local-day key, so "today" matches the student's own calendar rather than UTC. */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Fixed steps keep a darker square meaning the same amount of work from week to week. */
export function activityLevel(count: number): ActivityDay["level"] {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  return 4;
}

export function buildActivityCalendar(attempts: SavedAttempt[], today: Date = new Date(), weeks = ACTIVITY_WEEKS): ActivityCalendar {
  const counts = new Map<string, number>();
  for (const attempt of attempts) {
    const key = dayKey(new Date(attempt.createdAt));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const start = new Date(end);
  start.setDate(end.getDate() - end.getDay() - (weeks - 1) * 7);
  const columns: ActivityDay[][] = [];
  const months: { label: string; column: number }[] = [];
  let lastMonth = -1;
  for (let week = 0; week < weeks; week += 1) {
    const column: ActivityDay[] = [];
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const date = new Date(start);
      date.setDate(start.getDate() + week * 7 + weekday);
      const key = dayKey(date);
      const count = counts.get(key) ?? 0;
      column.push({ key, date, count, level: activityLevel(count), future: date > end });
      if (weekday === 0 && date.getMonth() !== lastMonth) {
        // The first column is usually the tail of a month; its label gives way to the next month's.
        const previous = months.at(-1);
        if (previous && week - previous.column < MIN_LABEL_COLUMNS) months.pop();
        months.push({ label: MONTHS[date.getMonth()], column: week });
        lastMonth = date.getMonth();
      }
    }
    columns.push(column);
  }

  const days = columns.flat().filter((day) => !day.future);
  const total = days.reduce((sum, day) => sum + day.count, 0);
  let longestStreak = 0;
  let run = 0;
  for (const day of days) {
    run = day.count > 0 ? run + 1 : 0;
    longestStreak = Math.max(longestStreak, run);
  }
  // A streak stays alive through today until the day ends, so start counting from yesterday when today is empty.
  let currentStreak = 0;
  for (let index = days.length - 1 - (days[days.length - 1]?.count ? 0 : 1); index >= 0 && days[index].count > 0; index -= 1) currentStreak += 1;

  const scores = attempts.map(attemptGradeOfRecord).filter((grade) => grade.maxScore > 0).map((grade) => grade.score / grade.maxScore);
  const averageScorePercent = scores.length ? Math.round((scores.reduce((sum, score) => sum + score, 0) / scores.length) * 100) : null;

  const answeredToday = (days[days.length - 1]?.count ?? 0) > 0;
  return { weeks: columns, months, total, activeDays: days.filter((day) => day.count > 0).length, currentStreak, longestStreak, answeredToday, averageScorePercent };
}
