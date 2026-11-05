"use client";

import Link from "next/link";
import type { CSSProperties } from "react";
import type { SavedAttempt } from "../lib/attempts";
import type { PaperSummary } from "../lib/paper-workspaces";
import { formatRelativeTime, paperDisplayName } from "../lib/paper-display";
import { byRecentActivity, DocumentIcon, paperHref } from "./paper-library-sidebar";
import styles from "./paper-upload.module.css";

const SESSION_COUNT = 3;

type Props = { papers: PaperSummary[]; attempts: SavedAttempt[]; attemptsReady: boolean };

/** The most recently updated saved papers, with saved-answer context drawn only from real attempt records. */
export default function ContinueLearning({ papers, attempts, attemptsReady }: Props) {
  const sessions = byRecentActivity(papers).slice(0, SESSION_COUNT);
  if (sessions.length === 0) return null;
  return (
    <section className={styles.continueLearning} aria-labelledby="continue-learning-heading">
      <div className={styles.sectionHeaderRow}>
        <h2 id="continue-learning-heading" className={styles.sectionTitle}><span className={styles.sectionGlyph} aria-hidden="true">∫</span>Continue learning</h2>
        {papers.length > SESSION_COUNT && <Link className={styles.textButton} href="/dashboard/papers">All papers</Link>}
      </div>
      <ul>
        {sessions.map((saved, index) => {
          const name = paperDisplayName(saved.filename);
          const paperAttempts = attempts.filter(({ paper }) => paper.id === saved.id);
          const latest = paperAttempts.reduce<SavedAttempt | null>((newest, attempt) => !newest || attempt.createdAt > newest.createdAt ? attempt : newest, null);
          return (
            <li key={saved.id} style={{ "--i": index } as CSSProperties}>
              <Link href={paperHref(saved.id)} aria-label={`Resume ${name.title}`}>
                <DocumentIcon />
                <span className={styles.continueText}>
                  <span className={styles.continueTitle}>{name.title}</span>
                  <span className={styles.continueMeta}>
                    {[formatRelativeTime(saved.updatedAt), attemptsReady && latest ? `${paperAttempts.length} answer${paperAttempts.length === 1 ? "" : "s"} · ${latest.section.title}` : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className={styles.rowAction}>Resume <span className={styles.arrowIcon} aria-hidden="true">→</span></span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
