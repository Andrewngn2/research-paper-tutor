"use client";

import { animate, stagger, utils, type JSAnimation } from "animejs";
import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { dayKey, type ActivityCalendar } from "../lib/activity";
import CountUp from "./motion/count-up";
import { prefersReducedMotion } from "./motion/reduced-motion";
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
  const day = date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return `${count === 0 ? "No" : count} answer${count === 1 ? "" : "s"}, ${day}`;
}

type Hover = { label: string; left: number; top: number };

/**
 * A year of answered questions, one square per day, filled in highlighter. When the grid first scrolls
 * into view the squares fill outward from today, so the eye lands on where you are now. Hovering a square names it.
 */
export default function ActivityTracker({ calendar, loading, error, size = "compact", headingId }: Props) {
  const today = dayKey(new Date());
  const gridRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const played = useRef(false);
  const [hover, setHover] = useState<Hover | null>(null);
  const summary = `${calendar.total} answer${calendar.total === 1 ? "" : "s"} in the last year`;
  const cells = calendar.weeks.flat();
  const todayIndex = Math.max(0, cells.findIndex((day) => day.key === today));

  // Layout effect: the squares are hidden before the first paint, so they never flash in and then out again.
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid || loading || played.current || prefersReducedMotion()) return;
    const squares = grid.querySelectorAll("[data-cell]");
    utils.set(squares, { opacity: 0 });
    let animation: JSAnimation | null = null;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      played.current = true;
      // Cells are in column order (seven days per week), so the grid is seven wide and one row per week.
      animation = animate(squares, {
        opacity: [0, 1],
        scale: [0.6, 1],
        duration: 420,
        delay: stagger(11, { grid: [7, calendar.weeks.length], from: todayIndex }),
        // Everyday UI: no overshoot, just a quick settle.
        ease: "outQuart",
      });
    }, { threshold: 0.35 });
    observer.observe(grid);
    // Whatever happens next, leave every square visible: a re-run after the ripple has played does not hide them again.
    return () => { observer.disconnect(); animation?.pause(); utils.set(squares, { opacity: 1, scale: 1 }); };
  }, [loading, calendar.weeks.length, todayIndex]);

  function showDay(event: PointerEvent<HTMLDivElement>) {
    const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-label]") : null;
    const frame = frameRef.current;
    if (!target || !frame) { setHover(null); return; }
    const cell = target.getBoundingClientRect();
    const box = frame.getBoundingClientRect();
    setHover({ label: target.dataset.label ?? "", left: cell.left - box.left + cell.width / 2, top: cell.top - box.top });
  }

  return (
    <section className={styles.activity} data-size={size} aria-labelledby={headingId}>
      <div className={styles.sectionHeaderRow}>
        <h2 id={headingId} className={styles.sectionTitle}>Activity</h2>
        <p className={styles.activitySummary}>{loading ? "Loading…" : error ? "Unavailable" : "Last 12 months"}</p>
      </div>
      {error ? <p className={styles.error} role="alert">{error}</p> : (<div className={styles.activityPanel}>
        {size === "compact" && <dl className={styles.activityStats} data-loading={loading || undefined}>
          <div><dt>Answers</dt><dd>{loading ? "–" : <CountUp to={calendar.total} />}</dd></div>
          <div><dt>Active days</dt><dd>{loading ? "–" : <CountUp to={calendar.activeDays} />}</dd></div>
          <div data-lit={calendar.answeredToday || undefined}><dt>Day streak</dt><dd>{loading ? "–" : <CountUp to={calendar.currentStreak} />}</dd></div>
          <div><dt>Longest streak</dt><dd>{loading ? "–" : <CountUp to={calendar.longestStreak} />}</dd></div>
        </dl>}
        <div ref={frameRef} className={styles.activityFrame} data-loading={loading || undefined} onPointerOver={showDay} onPointerLeave={() => setHover(null)}>
          <div className={styles.activityMonths} aria-hidden="true" style={{ "--weeks": calendar.weeks.length } as CSSProperties}>
            {calendar.months.map((month) => <span key={`${month.label}-${month.column}`} style={{ gridColumn: month.column + 1 }}>{month.label}</span>)}
          </div>
          <div className={styles.activityBody} style={{ "--weeks": calendar.weeks.length } as CSSProperties}>
            <div className={styles.activityWeekdays} aria-hidden="true">{WEEKDAY_LABELS.map((label, index) => <span key={index}>{label}</span>)}</div>
            <div ref={gridRef} className={styles.activityGrid} role="img" aria-label={`${summary}. ${calendar.activeDays} active day${calendar.activeDays === 1 ? "" : "s"}. Current streak ${calendar.currentStreak} day${calendar.currentStreak === 1 ? "" : "s"}.`}>
              {cells.map((day) => (
                <span
                  key={day.key}
                  data-cell=""
                  className={styles.activityCell}
                  data-level={day.future ? undefined : day.level}
                  data-future={day.future || undefined}
                  data-today={day.key === today || undefined}
                  data-label={day.future ? undefined : describe(day.count, day.date)}
                />
              ))}
            </div>
          </div>
          <div className={styles.activityLegend} aria-hidden="true">
            <span>Less</span>
            {LEVELS.map((level) => <span key={level} className={styles.activityCell} data-level={level} />)}
            <span>More</span>
          </div>
          {hover && <span className={styles.activityTip} aria-hidden="true" style={{ left: hover.left, top: hover.top }}>{hover.label}</span>}
        </div>
      </div>)}
    </section>
  );
}
