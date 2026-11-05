"use client";

import type { SavedAttempt } from "../lib/attempts";
import type { PaperSummary } from "../lib/paper-workspaces";
import { formatRelativeTime, paperDisplayName } from "../lib/paper-display";
import { byRecentActivity, DocumentIcon } from "./paper-library-sidebar";
import styles from "./paper-upload.module.css";

const SESSION_COUNT = 3;

type Props = {
  papers: PaperSummary[];
  attempts: SavedAttempt[];
  attemptsReady: boolean;
  activePaperId: string | null;
  busy: boolean;
  onResume: (paperId: string) => void;
  onContinueCurrent: () => void;
};

/** The most recently updated saved papers, with saved-answer context drawn only from real attempt records. */
export default function ContinueLearning({ papers, attempts, attemptsReady, activePaperId, busy, onResume, onContinueCurrent }: Props) {
  const sessions = byRecentActivity(papers).slice(0, SESSION_COUNT);
  if (sessions.length === 0) return null;
  return (
    <section id="continue-learning" tabIndex={-1} className={styles.continueLearning} aria-labelledby="continue-learning-heading">
      <h2 id="continue-learning-heading" className={styles.sectionTitle}><span className={styles.sectionGlyph} aria-hidden="true">∫</span>Continue learning</h2>
      <ul>
        {sessions.map((saved) => {
          const name = paperDisplayName(saved.filename);
          const paperAttempts = attempts.filter(({ paper }) => paper.id === saved.id);
          const latest = paperAttempts.reduce<SavedAttempt | null>((newest, attempt) => !newest || attempt.createdAt > newest.createdAt ? attempt : newest, null);
          const current = saved.id === activePaperId;
          return (
            <li key={saved.id} className={current ? styles.continueCurrent : undefined}>
              <DocumentIcon />
              <div className={styles.continueText}>
                <p className={styles.continueTitle} title={saved.filename}>{name.title}</p>
                <p className={styles.continueMeta}>
                  {[formatRelativeTime(saved.updatedAt), attemptsReady && latest ? `${paperAttempts.length} answer${paperAttempts.length === 1 ? "" : "s"} · ${latest.section.title}` : null].filter(Boolean).join(" · ")}
                </p>
              </div>
              {current
                ? <button type="button" className={styles.textButton} onClick={onContinueCurrent}>Open</button>
                : <button type="button" className={styles.textButton} disabled={busy} onClick={() => onResume(saved.id)} aria-label={`Resume ${name.title}`}>Resume</button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
