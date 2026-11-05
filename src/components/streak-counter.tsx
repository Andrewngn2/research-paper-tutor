"use client";

import Link from "next/link";
import styles from "./paper-upload.module.css";

type Props = { streak: number; answeredToday: boolean; loading: boolean };

/**
 * The current run of consecutive days with at least one answered question. The flame burns when today already
 * counts, and dims with a nudge when the streak is still waiting on today's answer.
 */
export default function StreakCounter({ streak, answeredToday, loading }: Props) {
  const state = loading ? "loading" : answeredToday ? "lit" : streak > 0 ? "waiting" : "cold";
  const label = loading ? "Loading streak" : `${streak}-day streak${state === "waiting" ? ", answer a question today to keep it" : ""}`;
  return (
    <Link href="/dashboard/profile" className={styles.streak} data-state={state} aria-label={label}>
      <svg className={styles.streakFlame} viewBox="0 0 20 24" aria-hidden="true">
        <path d="M10 1.5c.8 3.6 5.8 6.5 5.8 12.1A5.8 5.8 0 0 1 10 19.4a5.8 5.8 0 0 1-5.8-5.8c0-2.5 1.2-4.3 2.6-5.7.2 1.9 1 3 2.2 3.6C8.4 8 9 4.6 10 1.5Z" />
        <path className={styles.streakCore} d="M10 11.6c1.5 1.4 2.6 2.6 2.6 4.1a2.6 2.6 0 0 1-5.2 0c0-1.5 1.1-2.7 2.6-4.1Z" />
      </svg>
      <span className={styles.streakCount}>{loading ? "–" : streak}</span>
      <span className={styles.streakText}>
        <span>day streak</span>
        <span className={styles.streakHint}>{state === "lit" ? "Today counts" : state === "waiting" ? "Answer today" : state === "cold" ? "Start one today" : ""}</span>
      </span>
    </Link>
  );
}
