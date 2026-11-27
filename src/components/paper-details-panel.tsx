"use client";

import { useState, type CSSProperties } from "react";
import type { PaperWorkspace } from "../lib/paper-workspaces";
import type { PaperLearningResults } from "../lib/paper-results";
import { plainTitle } from "../lib/math-segments";
import type { LearningStage } from "../lib/learning-flow";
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
  /** The paper's sections as a map: each one marked done, started or not yet, with the open one highlighted. */
  sectionMap?: SectionMap;
};

export type SectionMap = {
  sections: { id: string; title: string }[];
  currentIndex: number;
  stages: Record<string, LearningStage | undefined>;
  onSelect: (sectionId: string) => void;
  disabled: boolean;
};

const DONE_STAGES: readonly LearningStage[] = ["FEEDBACK", "REVIEW", "NEXT_SECTION"];

function sectionState(stage: LearningStage | undefined): "done" | "started" | undefined {
  if (!stage) return undefined;
  if (DONE_STAGES.includes(stage)) return "done";
  return stage === "PREVIEW" ? undefined : "started";
}

/** The right rail's first block: every section as a node on one line. Click one to open it. */
function SectionMapList({ map }: { map: SectionMap }) {
  const done = map.sections.filter(({ id }) => sectionState(map.stages[id]) === "done").length;
  return (
    <nav className={styles.sectionMap} aria-labelledby="section-map-heading">
      <div className={styles.sectionMapHead}>
        <h2 id="section-map-heading" className={styles.detailsLabel}>Sections</h2>
        <span className={styles.sectionMapCount}>{done} of {map.sections.length} done</span>
      </div>
      <ol>
        {map.sections.map((section, index) => {
          const state = sectionState(map.stages[section.id]);
          const current = index === map.currentIndex;
          return (
            <li key={section.id} data-state={state} data-current={current || undefined} style={{ "--i": Math.min(index, 16) } as CSSProperties}>
              <button type="button" disabled={map.disabled} aria-current={current ? "step" : undefined} onClick={() => map.onSelect(section.id)}>
                <span className={styles.sectionMapNode} aria-hidden="true" />
                <span className={styles.sectionMapTitle}>{section.title}</span>
                {state === "done" && <span className={styles.visuallyHidden}>, done</span>}
                {state === "started" && <span className={styles.visuallyHidden}>, started</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Right sidebar: facts about the open paper and the student's saved learning context. Shows only data the app has. */
export default function PaperDetailsPanel({ paper, sectionLabel, stageLabel, results, attemptsLoading, attemptsError, pdfUrl, onResume, sectionMap }: Props) {
  const [abstractOpen, setAbstractOpen] = useState(false);
  const [allAuthors, setAllAuthors] = useState(false);

  if (!paper) {
    return (
      <aside className={styles.detailsSidebar} aria-labelledby="paper-details-heading">
        <h2 id="paper-details-heading" className={styles.detailsLabel}>About this paper</h2>
        <p className={styles.sidebarNote}>Open a paper to see its details.</p>
      </aside>
    );
  }

  const metadata = paper.metadata;
  const name = paperDisplayName(paper.filename);
  const title = metadata?.title ? plainTitle(metadata.title) : name.title;
  const authors = metadata?.authors ?? [];
  const shownAuthors = allAuthors ? authors : authors.slice(0, AUTHOR_PREVIEW);
  const published = metadata?.publishedAt ? new Date(metadata.publishedAt).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : null;

  return (
    <aside className={styles.detailsSidebar} aria-label="This paper">
      {sectionMap && sectionMap.sections.length > 0 && <SectionMapList map={sectionMap} />}
      <details className={styles.detailsAbout}>
        <summary><h2 id="paper-details-heading" className={styles.detailsLabel}>About this paper</h2></summary>
        <p className={styles.detailsTitle}>{title}</p>
        {metadata?.abstract && (
          <>
            <p className={abstractOpen ? styles.detailsAbstract : `${styles.detailsAbstract} ${styles.clamped}`}>{metadata.abstract}</p>
            <button type="button" className={styles.textButton} aria-expanded={abstractOpen} onClick={() => setAbstractOpen((current) => !current)}>{abstractOpen ? "Show less" : "Read full abstract"}</button>
          </>
        )}
        <dl className={styles.detailsList}>
          {authors.length > 0 && <div><dt>Authors</dt><dd>{shownAuthors.join(", ")}{authors.length > AUTHOR_PREVIEW && <> {" "}<button type="button" className={styles.textButton} onClick={() => setAllAuthors((current) => !current)}>{allAuthors ? "Show fewer" : `+${authors.length - AUTHOR_PREVIEW} more`}</button></>}</dd></div>}
          {published && <div><dt>Published</dt><dd>{published}</dd></div>}
          {metadata?.arxivId && <div><dt>arXiv ID</dt><dd>{metadata.arxivId}{metadata.version ?? ""}</dd></div>}
          {!metadata?.arxivId && name.detail && <div><dt>Source</dt><dd>{name.detail}</dd></div>}
          {metadata && !metadata.fullTextAvailable && <div><dt>Text</dt><dd>{EXTRACTION_LABELS[metadata.extractionMethod]}</dd></div>}
        </dl>
        {metadata && metadata.categories.length > 0 && (
          <ul className={styles.topicList} aria-label="arXiv categories">
            {metadata.categories.map((category) => <li key={category}>{category}</li>)}
          </ul>
        )}
      </details>

      <section className={styles.detailsSection} aria-labelledby="learning-context-heading">
        <h2 id="learning-context-heading" className={styles.detailsLabel}>Your saved work</h2><p className={styles.sidebarNote}>Lesson recaps distinguish practice with help from independent answers. Attempt counts do not measure understanding.</p>
        <dl className={styles.detailsList}>
          <div><dt>Last updated</dt><dd>{formatRelativeTime(paper.updatedAt)}</dd></div>
          {sectionLabel && <div><dt>Current section</dt><dd>{sectionLabel}</dd></div>}
          {stageLabel && <div><dt>Stage</dt><dd>{stageLabel}</dd></div>}
          <div><dt>Older written attempts</dt><dd>{attemptsLoading ? "Loading…" : attemptsError ? "Unavailable" : results?.questionsAnswered ?? 0}</dd></div>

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

      <section className={styles.detailsSection} aria-label="Quick actions">
        <div className={styles.quickActions}>
          <button type="button" className={styles.generateButton} onClick={onResume}>Resume learning</button>
          {metadata?.sourceUrl && <a className={styles.retryGrade} href={metadata.sourceUrl} target="_blank" rel="noopener noreferrer">View on arXiv</a>}
          {pdfUrl && <a className={styles.retryGrade} href={pdfUrl} target="_blank" rel="noopener noreferrer">Open original PDF</a>}
        </div>
      </section>
    </aside>
  );
}
