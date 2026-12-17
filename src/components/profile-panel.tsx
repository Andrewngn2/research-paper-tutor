"use client";

import Link from "next/link";
import type { ActivityCalendar } from "../lib/activity";
import ActivityTracker from "./activity-tracker";
import CountUp from "./motion/count-up";
import styles from "./paper-upload.module.css";

type Props = {
  calendar: ActivityCalendar;
  papersSaved: number;
  attemptsLoading: boolean;
  attemptsError: string | null;
};

/** Profile page: learning totals from saved answers and the activity tracker. Everything is stored on this computer. */
export default function ProfilePanel({ calendar, papersSaved, attemptsLoading, attemptsError }: Props) {
  const ready = !attemptsLoading && !attemptsError;
  const plural = (count: number) => ` day${count === 1 ? "" : "s"}`;
  const stats: { label: string; value: number | null; suffix?: string }[] = [
    { label: "Answers", value: calendar.total },
    { label: "Active days", value: calendar.activeDays },
    { label: "Current streak", value: calendar.currentStreak, suffix: plural(calendar.currentStreak) },
    { label: "Longest streak", value: calendar.longestStreak, suffix: plural(calendar.longestStreak) },
    { label: "Average score", value: calendar.averageScorePercent, suffix: "%" },
    { label: "Papers saved", value: papersSaved },
  ];

  return (
    <section className={styles.profile} aria-labelledby="profile-heading">
      <header className={styles.profileHeader}>
        <span className={styles.profileAvatar} aria-hidden="true">·</span>
        <div>
          <h1 id="profile-heading">Profile</h1>
          <p className={styles.profileEmail}>Saved on this computer</p>
        </div>
      </header>
      <dl className={styles.profileStats}>
        {stats.map((stat) => (
          <div key={stat.label}>
            <dt>{stat.label}</dt>
            <dd>{!ready ? "…" : stat.value === null ? "—" : <CountUp to={stat.value} suffix={stat.suffix} />}</dd>
          </div>
        ))}
      </dl>
      <ActivityTracker calendar={calendar} loading={attemptsLoading} error={attemptsError} size="large" headingId="profile-activity-heading" />
      <nav className={styles.profileLinks} aria-label="Data">
        <Link className={styles.textButton} href="/data-handling">Data and privacy</Link>
      </nav>
    </section>
  );
}
