"use client";

import { useId, useState } from "react";
import type { PaperSummary } from "../lib/paper-workspaces";
import { formatRelativeTime, paperDisplayName } from "../lib/paper-display";
import styles from "./paper-upload.module.css";

const COLLAPSED_COUNT = 8;

export function byRecentActivity(papers: PaperSummary[]): PaperSummary[] {
  return [...papers].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function DocumentIcon() {
  return <svg className={styles.docIcon} viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L13 5v9.5H4zM9.5 1.5V5H13M6 8h5M6 10.5h5" /></svg>;
}

type Props = {
  papers: PaperSummary[];
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  activePaperId: string | null;
  busy: boolean;
  onOpen: (paperId: string) => void;
  onRefresh: () => void;
  onLoadMore: () => void;
  onNewPaper: () => void;
};

/** Left sidebar: the signed-in student's saved papers, most recently updated first, with a client-side filter. */
export default function PaperLibrarySidebar({ papers, loading, error, hasMore, activePaperId, busy, onOpen, onRefresh, onLoadMore, onNewPaper }: Props) {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const searchId = useId();
  const normalized = query.trim().toLowerCase();
  const recent = byRecentActivity(papers);
  const matches = normalized ? recent.filter(({ filename }) => filename.toLowerCase().includes(normalized)) : recent;
  const visible = normalized || showAll ? matches : matches.slice(0, COLLAPSED_COUNT);

  return (
    <aside className={styles.librarySidebar} aria-labelledby="paper-library-heading">
      <div className={styles.sidebarHeading}>
        <h2 id="paper-library-heading">Your papers</h2>
        <button type="button" className={styles.newPaperButton} onClick={onNewPaper}>
          <DocumentIcon /> New
        </button>
      </div>
      <label className={styles.visuallyHidden} htmlFor={searchId}>Find a paper</label>
      <input
        id={searchId}
        className={styles.sidebarSearch}
        type="search"
        placeholder="Find a paper…"
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
        disabled={papers.length === 0}
        autoComplete="off"
      />
      <p className={styles.sidebarLabel}>Recent</p>
      {loading && papers.length === 0 && <p role="status" className={`${styles.sidebarNote} ${styles.working}`}>Loading your papers…</p>}
      {error && <div role="alert" className={styles.error}><p>{error}</p><button type="button" className={styles.retryGrade} onClick={onRefresh}>Try again</button></div>}
      {!loading && !error && papers.length === 0 && (
        <div className={styles.sidebarEmpty}>
          <p>No papers yet.</p>
          <button type="button" className={styles.textButton} onClick={onNewPaper}>Explore your first paper</button>
        </div>
      )}
      {normalized && matches.length === 0 && <p className={styles.sidebarNote} role="status">No loaded papers match “{query.trim()}”.</p>}
      {visible.length > 0 && (
        <ul className={styles.sidebarList}>
          {visible.map((saved) => {
            const name = paperDisplayName(saved.filename);
            const current = saved.id === activePaperId;
            return (
              <li key={saved.id}>
                <button type="button" disabled={busy} aria-current={current ? "true" : undefined} onClick={() => onOpen(saved.id)} title={saved.filename}>
                  <DocumentIcon />
                  <span className={styles.sidebarItemText}>
                    <span className={styles.sidebarItemTitle}>{name.title}</span>
                    <span className={styles.sidebarItemMeta}>{formatRelativeTime(saved.updatedAt)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {!normalized && matches.length > COLLAPSED_COUNT && (
        <button type="button" className={styles.sidebarMore} onClick={() => setShowAll((current) => !current)}>
          {showAll ? "Show fewer" : `Show all ${matches.length}`}
        </button>
      )}
      {hasMore && <button type="button" className={styles.sidebarMore} disabled={loading} onClick={onLoadMore}>{loading ? "Loading…" : "Load more papers"}</button>}

    </aside>
  );
}
