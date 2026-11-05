"use client";

import type { CSSProperties } from "react";
import { ACTIVITY_WEEKS, dayKey, type ActivityCalendar } from "../lib/activity";
import styles from "./paper-upload.module.css";

type Props = {
  calendar: ActivityCalendar;
  loading: boolean;
  error: string | null;
  size?: "compact" | "large";
  headingId: string;
};

const WEEKDAY_LABELS = ["", "Mon", "", "Wed", "", "Fri", ""];
const LEVELS = [0, 1, 2, 3, 4] as const;

function describe(count: number, date: Date) {
  const day = date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${count === 0 ? "No" : count} answer${count === 1 ? "" : "s"} on ${day}`;
}

/** A GitHub-style grid of the last 13 weeks; each square darkens with the questions answered that day. */
export default function ActivityTracker({ calendar, loading, error, size = "compact", headingId }: Props) {
  const today = dayKey(new Date());
  const summary = `${calendar.total} answer${calendar.total === 1 ? "" : "s"} in the last ${ACTIVITY_WEEKS} weeks`;
  return (
    <section className={styles.activity} data-size={size} aria-labelledby={headingId}>
      <div className={styles.sectionHeaderRow}>
        <h2 id={headingId} className={styles.sectionTitle}>Activity</h2>
        <p className={styles.activitySummary}>{loading ? "Loading…" : error ? "Unavailable" : summary}</p>
      </div>
      {error ? <p className={styles.error} role="alert">{error}</p> : (
        <div className={styles.activityFrame} data-loading={loading || undefined}>
          <div className={styles.activityMonths} aria-hidden="true" style={{ "--weeks": calendar.weeks.length } as CSSProperties}>
            {calendar.months.map((month) => <span key={`${month.label}-${month.column}`} style={{ gridColumn: month.column + 1 }}>{month.label}</span>)}
          </div>
          <div className={styles.activityBody}>
            <div className={styles.activityWeekdays} aria-hidden="true">{WEEKDAY_LABELS.map((label, index) => <span key={index}>{label}</span>)}</div>
            <div className={styles.activityGrid} role="img" aria-label={`${summary}. ${calendar.activeDays} active day${calendar.activeDays === 1 ? "" : "s"}.`}>
              {calendar.weeks.map((week, column) => week.map((day, row) => (
                <span
                  key={day.key}
                  className={styles.activityCell}
                  data-level={day.future ? undefined : day.level}
                  data-future={day.future || undefined}
                  data-today={day.key === today || undefined}
                  title={day.future ? undefined : describe(day.count, day.date)}
                  style={{ "--i": column * 7 + row } as CSSProperties}
                />
              )))}
            </div>
          </div>
          <div className={styles.activityLegend} aria-hidden="true">
            <span>Less</span>
            {LEVELS.map((level) => <span key={level} className={styles.activityCell} data-level={level} />)}
            <span>More</span>
          </div>
        </div>
      )}
    </section>
  );
}
