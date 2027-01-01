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
      <svg className={styles.streakFlame} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 1.75c.6 2.6 4.25 4.6 4.25 8.35a4.25 4.25 0 0 1-8.5 0c0-1.7.8-2.9 1.75-3.9.2 1.3.7 2 1.5 2.4-.1-2.3.2-4.6 1-6.85Z" />
      </svg>
      <span className={styles.streakText}>{loading ? "Streak" : streak === 0 ? "Start a streak" : `${streak}-day streak`}</span>
    </Link>
  );
}
