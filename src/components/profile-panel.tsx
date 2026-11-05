"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ActivityCalendar } from "../lib/activity";
import { createAuthBrowserClient } from "../lib/supabase-auth";
import ActivityTracker from "./activity-tracker";
import styles from "./paper-upload.module.css";

type Props = {
  calendar: ActivityCalendar;
  papersSaved: number;
  attemptsLoading: boolean;
  attemptsError: string | null;
};

/** Profile page: who is signed in, learning totals from saved answers, and the activity tracker. */
export default function ProfilePanel({ calendar, papersSaved, attemptsLoading, attemptsError }: Props) {
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    const client = createAuthBrowserClient();
    if (!client) return;
    let active = true;
    client.auth.getUser()
      .then(({ data }) => { if (active) setEmail(data.user?.email ?? null); })
      .catch(() => { /* The header menu already handles a lost session. */ });
    return () => { active = false; };
  }, []);

  const ready = !attemptsLoading && !attemptsError;
  const stats = [
    { label: "Answers", value: calendar.total },
    { label: "Active days", value: calendar.activeDays },
    { label: "Current streak", value: `${calendar.currentStreak} day${calendar.currentStreak === 1 ? "" : "s"}` },
    { label: "Longest streak", value: `${calendar.longestStreak} day${calendar.longestStreak === 1 ? "" : "s"}` },
    { label: "Average score", value: calendar.averageScorePercent === null ? "—" : `${calendar.averageScorePercent}%` },
    { label: "Papers saved", value: papersSaved },
  ];

  return (
    <section className={styles.profile} aria-labelledby="profile-heading">
      <header className={styles.profileHeader}>
        <span className={styles.profileAvatar} aria-hidden="true">{email ? email.charAt(0).toUpperCase() : "·"}</span>
        <div>
          <h1 id="profile-heading">Profile</h1>
          <p className={styles.profileEmail}>{email ?? "Signed in"}</p>
        </div>
      </header>
      <dl className={styles.profileStats}>
        {stats.map((stat) => (
          <div key={stat.label}>
            <dt>{stat.label}</dt>
            <dd>{ready ? stat.value : "…"}</dd>
          </div>
        ))}
      </dl>
      <ActivityTracker calendar={calendar} loading={attemptsLoading} error={attemptsError} size="large" headingId="profile-activity-heading" />
      <p className={styles.profileNote}>Answers are kept for 90 days, so activity covers the last 13 weeks.</p>
      <nav className={styles.profileLinks} aria-label="Account">
        <Link className={styles.textButton} href="/login?mode=reset">Change password</Link>
        <Link className={styles.textButton} href="/data-handling">Data and privacy</Link>
      </nav>
    </section>
  );
}
