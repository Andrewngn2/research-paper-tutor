"use client";

import { useState } from "react";
import type { PaperWorkspace } from "../lib/paper-workspaces";
import type { PaperLearningResults } from "../lib/paper-results";
import { formatRelativeTime, paperDisplayName } from "../lib/paper-display";
import styles from "./paper-upload.module.css";

const AUTHOR_PREVIEW = 4;
const EXTRACTION_LABELS: Record<NonNullable<PaperWorkspace["metadata"]>["extractionMethod"], string> = {
  arxiv_html: "Full text from arXiv HTML",
  arxiv_latex: "Full text from LaTeX source",
  pdf: "Full text from the PDF",
  abstract_only: "Abstract only — full text unavailable",
};

type Props = {
  paper: PaperWorkspace | null;
  sectionLabel: string | null;
  stageLabel: string | null;
  results: PaperLearningResults | null;
  attemptsLoading: boolean;
  attemptsError: string | null;
  pdfUrl: string | null;
  onResume: () => void;
};

/** Right sidebar: facts about the open paper and the student's saved learning context. Shows only data the app has. */
export default function PaperDetailsPanel({ paper, sectionLabel, stageLabel, results, attemptsLoading, attemptsError, pdfUrl, onResume }: Props) {
  const [abstractOpen, setAbstractOpen] = useState(false);
  const [allAuthors, setAllAuthors] = useState(false);

  if (!paper) {
    return (
      <aside className={styles.detailsSidebar} aria-labelledby="paper-details-heading">
        <h2 id="paper-details-heading" className={styles.detailsLabel}>About this paper</h2>
        <p className={styles.sidebarNote}>Open a paper from your library or explore a new one to see its abstract, authors, arXiv details, and your learning progress here.</p>
      </aside>
    );
  }

  const metadata = paper.metadata;
  const name = paperDisplayName(paper.filename);
  const title = metadata?.title ?? name.title;
  const authors = metadata?.authors ?? [];
  const shownAuthors = allAuthors ? authors : authors.slice(0, AUTHOR_PREVIEW);
  const published = metadata?.publishedAt ? new Date(metadata.publishedAt).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : null;

  return (
    <aside className={styles.detailsSidebar} aria-labelledby="paper-details-heading">
      <section aria-labelledby="paper-details-heading">
        <h2 id="paper-details-heading" className={styles.detailsLabel}>About this paper</h2>
        <p className={styles.detailsTitle}>{title}</p>
        {metadata?.abstract && (
          <>
            <p className={abstractOpen ? styles.detailsAbstract : `${styles.detailsAbstract} ${styles.clamped}`}>{metadata.abstract}</p>
            <button type="button" className={styles.textButton} aria-expanded={abstractOpen} onClick={() => setAbstractOpen((current) => !current)}>{abstractOpen ? "Show less" : "Read full abstract"}</button>
          </>
        )}
        {metadata?.sourceUrl && <a className={styles.detailsLink} href={metadata.sourceUrl} target="_blank" rel="noopener noreferrer">View on arXiv ↗</a>}
        <dl className={styles.detailsList}>
          {authors.length > 0 && <div><dt>Authors</dt><dd>{shownAuthors.join(", ")}{authors.length > AUTHOR_PREVIEW && <> {" "}<button type="button" className={styles.textButton} onClick={() => setAllAuthors((current) => !current)}>{allAuthors ? "Show fewer" : `+${authors.length - AUTHOR_PREVIEW} more`}</button></>}</dd></div>}
          {published && <div><dt>Published</dt><dd>{published}</dd></div>}
          {metadata?.arxivId && <div><dt>arXiv ID</dt><dd>{metadata.arxivId}{metadata.version ?? ""}</dd></div>}
          {!metadata?.arxivId && name.detail && <div><dt>Source</dt><dd>{name.detail}</dd></div>}
          {metadata && <div><dt>Text</dt><dd>{EXTRACTION_LABELS[metadata.extractionMethod]}</dd></div>}
        </dl>
        {metadata && metadata.categories.length > 0 && (
          <ul className={styles.topicList} aria-label="arXiv categories">
            {metadata.categories.map((category) => <li key={category}>{category}</li>)}
          </ul>
        )}
      </section>

      <section className={styles.detailsSection} aria-labelledby="learning-context-heading">
        <h2 id="learning-context-heading" className={styles.detailsLabel}>Learning context</h2>
        <dl className={styles.detailsList}>
          <div><dt>Last updated</dt><dd>{formatRelativeTime(paper.updatedAt)}</dd></div>
          {sectionLabel && <div><dt>Current section</dt><dd>{sectionLabel}</dd></div>}
          {stageLabel && <div><dt>Stage</dt><dd>{stageLabel}</dd></div>}
          <div><dt>Saved answers</dt><dd>{attemptsLoading ? "Loading…" : attemptsError ? "Unavailable" : results?.questionsAnswered ?? 0}</dd></div>
          {results && results.questionsAnswered > 0 && <div><dt>Average score</dt><dd>{results.averageScorePercent}%</dd></div>}
          <div><dt>Saved</dt><dd>{paper.hasPdf ? "Text, learning work, and original PDF" : "Text and learning work"}</dd></div>
        </dl>
        {results && results.conceptsAnsweredWell.length > 0 && (
          <>
            <p className={styles.detailsSubLabel}>Answered well</p>
            <ul className={styles.conceptList}>{results.conceptsAnsweredWell.map((concept) => <li key={concept}>{concept}</li>)}</ul>
          </>
        )}
        {results && results.conceptsNeedingReview.length > 0 && (
          <>
            <p className={styles.detailsSubLabel}>Needs review</p>
            <ul className={`${styles.conceptList} ${styles.conceptReview}`}>{results.conceptsNeedingReview.map((concept) => <li key={concept}>{concept}</li>)}</ul>
          </>
        )}
      </section>

      <section className={styles.detailsSection} aria-labelledby="quick-actions-heading">
        <h2 id="quick-actions-heading" className={styles.detailsLabel}>Quick actions</h2>
        <div className={styles.quickActions}>
          <button type="button" className={styles.generateButton} onClick={onResume}>Resume learning</button>
          {metadata?.sourceUrl && <a className={styles.retryGrade} href={metadata.sourceUrl} target="_blank" rel="noopener noreferrer">View original on arXiv ↗</a>}
          {pdfUrl && <a className={styles.retryGrade} href={pdfUrl} target="_blank" rel="noopener noreferrer">Open original PDF ↗</a>}
        </div>
      </section>
    </aside>
  );
}
