"use client";

import Link from "next/link";
import type { CSSProperties } from "react";
import type { PaperSummary } from "../lib/paper-workspaces";
import { formatRelativeTime, paperDisplayName } from "../lib/paper-display";
import styles from "./paper-upload.module.css";

const RECENT_COUNT = 5;

export type WorkspaceView = { name: "home" } | { name: "library" } | { name: "results" } | { name: "paper"; paperId: string };

/** Maps a /dashboard pathname to the workspace page it shows. Unknown paths fall back to home. */
export function workspaceView(pathname: string): WorkspaceView {
  if (pathname === "/dashboard/papers") return { name: "library" };
  if (pathname === "/dashboard/results") return { name: "results" };
  const paper = pathname.match(/^\/dashboard\/papers\/([^/]+)$/);
  if (paper) return { name: "paper", paperId: decodeURIComponent(paper[1]) };
  return { name: "home" };
}

export function paperHref(paperId: string) {
  return `/dashboard/papers/${encodeURIComponent(paperId)}`;
}

export function byRecentActivity(papers: PaperSummary[]): PaperSummary[] {
  return [...papers].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function DocumentIcon() {
  return <svg className={styles.docIcon} viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L13 5v9.5H4zM9.5 1.5V5H13M6 8h5M6 10.5h5" /></svg>;
}

const NAV_ITEMS: { name: WorkspaceView["name"]; href: string; label: string; icon: string }[] = [
  { name: "home", href: "/dashboard", label: "Home", icon: "M2.5 7.5 8 3l5.5 4.5V13a.5.5 0 0 1-.5.5H9.5V10h-3v3.5H3a.5.5 0 0 1-.5-.5z" },
  { name: "library", href: "/dashboard/papers", label: "Library", icon: "M3 2.5h3v11H3zM7 2.5h3v11H7zM11 3.2l2.6-.7 2 10.4-2.6.6z" },
  { name: "results", href: "/dashboard/results", label: "Results", icon: "M2.5 13.5h11M4 11V8M7 11V5M10 11V7M13 11V3.5" },
];

type Props = {
  view: WorkspaceView;
  papers: PaperSummary[];
  loading: boolean;
  error: string | null;
  activePaperId: string | null;
  onNewPaper: () => void;
  onRetry: () => void;
};

/** Left sidebar: workspace navigation plus the few most recently updated papers. */
export default function WorkspaceNav({ view, papers, loading, error, activePaperId, onNewPaper, onRetry }: Props) {
  const recent = byRecentActivity(papers).slice(0, RECENT_COUNT);
  return (
    <aside className={styles.librarySidebar} aria-label="Workspace">
      <button type="button" className={`${styles.newPaperButton} ${styles.sidebarNew}`} onClick={onNewPaper}>
        <svg className={styles.plusIcon} viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
        New paper
      </button>
      <nav aria-label="Workspace pages">
        <ul className={styles.navList}>
          {NAV_ITEMS.map((item) => {
            const current = view.name === item.name || (item.name === "library" && view.name === "paper");
            return (
              <li key={item.name}>
                <Link href={item.href} aria-current={view.name === item.name ? "page" : undefined} data-active={current || undefined}>
                  <svg className={styles.navIcon} viewBox="0 0 16 16" aria-hidden="true"><path d={item.icon} /></svg>
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <p className={styles.sidebarLabel} id="recent-papers-label">Recent</p>
      {loading && papers.length === 0 && <p role="status" className={`${styles.sidebarNote} ${styles.working}`}>Loading…</p>}
      {error && <div role="alert" className={styles.error}><p>{error}</p><button type="button" className={styles.retryGrade} onClick={onRetry}>Try again</button></div>}
      {!loading && !error && papers.length === 0 && <p className={styles.sidebarNote}>No papers yet.</p>}
      {recent.length > 0 && (
        <ul className={styles.sidebarList} aria-labelledby="recent-papers-label">
          {recent.map((saved, index) => {
            const name = paperDisplayName(saved.filename);
            const current = saved.id === activePaperId && view.name === "paper";
            return (
              <li key={saved.id} style={{ "--i": index } as CSSProperties}>
                <Link href={paperHref(saved.id)} aria-current={current ? "page" : undefined} title={saved.filename}>
                  <DocumentIcon />
                  <span className={styles.sidebarItemText}>
                    <span className={styles.sidebarItemTitle}>{name.title}</span>
                    <span className={styles.sidebarItemMeta}>{formatRelativeTime(saved.updatedAt)}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {papers.length > RECENT_COUNT && <Link className={styles.sidebarMore} href="/dashboard/papers">All papers</Link>}
    </aside>
  );
}
