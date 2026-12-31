"use client";

import Link from "next/link";
import type { ActivityCalendar } from "../lib/activity";
import ActivityTracker from "./activity-tracker";
import CountUp from "./motion/count-up";
import hx from "./harness/harness.module.css";
import StatList from "./harness/stat-list";
import { ToolRow } from "./harness/turns";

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
    { label: "Average score", value: calendar.averageScorePercent, suffix: "%" },
    { label: "Active days", value: calendar.activeDays },
    { label: "Current streak", value: calendar.currentStreak, suffix: plural(calendar.currentStreak) },
    { label: "Longest streak", value: calendar.longestStreak, suffix: plural(calendar.longestStreak) },
    { label: "Papers saved", value: papersSaved },
  ];

  return (
    <section className={hx.page} aria-labelledby="profile-heading">
      <h1 id="profile-heading">Profile</h1>
      <div>
        <ToolRow state={attemptsLoading ? "running" : attemptsError ? "failed" : "done"} name="Read activity" arg="last 12 months" result={attemptsLoading ? "Adding up your answers…" : attemptsError ? "Your answers couldn’t be loaded" : "Saved on this computer"} />
        {ready && <StatList stats={stats.map(({ label, value, suffix }) => ({ label, value: value === null ? "none yet" : <CountUp to={value} suffix={suffix} /> }))} />}
      </div>
      <ActivityTracker calendar={calendar} loading={attemptsLoading} error={attemptsError} size="large" headingId="profile-activity-heading" />
      <nav aria-label="Data"><Link className={hx.link} href="/data-handling">Data and privacy</Link></nav>
    </section>
  );
}
