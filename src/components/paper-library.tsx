"use client";

import Link from "next/link";
import { useId, useState, type CSSProperties } from "react";
import type { SavedAttempt } from "../lib/attempts";
import type { PaperSummary } from "../lib/paper-workspaces";
import { formatRelativeTime, paperDisplayName } from "../lib/paper-display";
import { byRecentActivity, DocumentIcon, paperHref } from "./paper-library-sidebar";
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

/** Library page: every saved paper, most recently updated first, with a client-side filter over loaded pages. */
export default function PaperLibrary({ papers, attempts, attemptsReady, loading, error, hasMore, onLoadMore, onRetry }: Props) {
  const [query, setQuery] = useState("");
  const searchId = useId();
  const normalized = query.trim().toLowerCase();
  const recent = byRecentActivity(papers);
  const matches = normalized ? recent.filter(({ filename }) => filename.toLowerCase().includes(normalized)) : recent;

  return (
    <section aria-labelledby="library-heading">
      <header className={styles.pageHeader}>
        <h1 id="library-heading">Library</h1>
        <label className={styles.visuallyHidden} htmlFor={searchId}>Find a paper</label>
        <input id={searchId} className={styles.librarySearch} type="search" placeholder="Find a paper…" value={query} onChange={(event) => setQuery(event.currentTarget.value)} disabled={papers.length === 0} autoComplete="off" />
      </header>
      {loading && papers.length === 0 && <p role="status" className={`${styles.sidebarNote} ${styles.working}`}>Loading your papers…</p>}
      {error && <div role="alert" className={styles.error}><p>{error}</p><button type="button" className={styles.retryGrade} onClick={onRetry}>Try again</button></div>}
      {!loading && !error && papers.length === 0 && (
        <div className={styles.emptyState}>
          <p>No papers yet.</p>
          <Link className={styles.generateButton} href="/dashboard">Explore your first paper <span className={styles.arrowIcon} aria-hidden="true">→</span></Link>
        </div>
      )}
      {normalized && matches.length === 0 && <p className={styles.sidebarNote} role="status">No papers match “{query.trim()}”.</p>}
      {matches.length > 0 && (
        <ul className={styles.paperRows}>
          {matches.map((saved, index) => {
            const name = paperDisplayName(saved.filename);
            const answered = attempts.filter(({ paper }) => paper.id === saved.id).length;
            return (
              <li key={saved.id} style={{ "--i": Math.min(index, 12) } as CSSProperties}>
                <Link href={paperHref(saved.id)} title={saved.filename}>
                  <DocumentIcon />
                  <span className={styles.paperRowText}>
                    <span className={styles.paperRowTitle}>{name.title}</span>
                    <span className={styles.paperRowMeta}>
                      {[name.detail, `Updated ${formatRelativeTime(saved.updatedAt)}`, attemptsReady && answered ? `${answered} answer${answered === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className={styles.rowArrow} aria-hidden="true">→</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {hasMore && <button type="button" className={styles.retryGrade} disabled={loading} onClick={onLoadMore}>{loading ? "Loading…" : "Load more papers"}</button>}
    </section>
  );
}
