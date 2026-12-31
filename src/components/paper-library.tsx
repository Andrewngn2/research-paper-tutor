"use client";

import Link from "next/link";
import { useId, useState } from "react";
import type { SavedAttempt } from "../lib/attempts";
import type { CourseSummary } from "../lib/course";
import type { PaperSummary } from "../lib/paper-workspaces";
import { formatRelativeTime, paperDisplayLabel, paperDisplayName } from "../lib/paper-display";
import { byRecentActivity, paperHref } from "./paper-library-sidebar";
import { MASTERY_LABELS, PAPER_TEST_LABELS, proficientLine } from "./course-page";
import hx from "./harness/harness.module.css";
import styles from "./paper-upload.module.css";

type Props = {
  papers: PaperSummary[];
  attempts: SavedAttempt[];
  attemptsReady: boolean;
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
};

/** One cell per unit and a star for the Paper test, from the summary the server saved with the paper's progress. Shared with Results. */
export function CourseProgress({ units, paperTest }: Pick<CourseSummary, "units" | "paperTest">) {
  return (
    <>
      <ol className={styles.courseBars} aria-label="Course progress">
        {units.map((mastery, index) => <li key={index} data-level={mastery}><span role="img" aria-label={`Unit ${index + 1}: ${MASTERY_LABELS[mastery]}`} /></li>)}
        <li className={styles.courseStar} data-state={paperTest}><span role="img" aria-label={`Paper test: ${PAPER_TEST_LABELS[paperTest]}`}>★</span></li>
      </ol>
      <span className={styles.courseCardNote}>{proficientLine(units)}</span>
    </>
  );
}

/** Library page: every saved paper as a session, most recently updated first, with a client-side filter over loaded pages. */
export default function PaperLibrary({ papers, attempts, attemptsReady, loading, error, hasMore, onLoadMore, onRetry }: Props) {
  const [query, setQuery] = useState("");
  const searchId = useId();
  const normalized = query.trim().toLowerCase();
  const recent = byRecentActivity(papers);
  const matches = normalized ? recent.filter(({ filename }) => filename.toLowerCase().includes(normalized)) : recent;

  return (
    <section className={hx.page} aria-labelledby="library-heading">
      <header className={styles.pageHeader}>
        <h1 id="library-heading">Library</h1>
        <label className={styles.visuallyHidden} htmlFor={searchId}>Find a paper</label>
        <input id={searchId} className={styles.librarySearch} type="search" placeholder="Find a paper" value={query} onChange={(event) => setQuery(event.currentTarget.value)} disabled={papers.length === 0} autoComplete="off" />
      </header>
      {loading && papers.length === 0 && <p role="status" className={`${styles.sidebarNote} ${styles.working}`}>Loading your papers…</p>}
      {error && <div role="alert" className={styles.error}><p>{error}</p><button type="button" className={hx.quiet} onClick={onRetry}>Try again</button></div>}
      {!loading && !error && papers.length === 0 && (
        <div className={styles.emptyState}>
          <p>No papers yet.</p>
          <Link className={hx.next} href="/dashboard">Open your first paper</Link>
        </div>
      )}
      {normalized && matches.length === 0 && <p className={styles.sidebarNote} role="status">No papers match “{query.trim()}”.</p>}
      {matches.length > 0 && (
        <ul className={styles.sessions}>
          {matches.map((saved) => {
            const name = paperDisplayName(saved.filename);
            const answered = attempts.filter(({ paper }) => paper.id === saved.id).length;
            return (
              <li key={saved.id} className={styles.sessionRow}>
                <div className={styles.sessionText}>
                  {/* The title link covers the whole row, so the row has one tab stop named by the title. */}
                  <Link className={styles.sessionLink} href={paperHref(saved.id)} title={paperDisplayLabel(saved.filename)}>{name.title}</Link>
                  <span className={styles.paperRowMeta}>
                    {[name.detail, formatRelativeTime(saved.updatedAt), attemptsReady && answered ? `${answered} answer${answered === 1 ? "" : "s"}` : null].filter(Boolean).join(", ")}
                  </span>
                </div>
                <div className={styles.sessionProgress}>
                  {saved.course ? <CourseProgress units={saved.course.units} paperTest={saved.course.paperTest} /> : <span className={styles.courseCardNote}>Not started</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {hasMore && <button type="button" className={hx.quiet} disabled={loading} onClick={onLoadMore}>{loading ? "Loading…" : "Load more papers"}</button>}
    </section>
  );
}
