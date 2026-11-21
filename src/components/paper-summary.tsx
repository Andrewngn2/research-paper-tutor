"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import Link from "next/link";
import { z } from "zod";
import { GenerationHistorySchema } from "../lib/generation-cache";
import { plainTitle } from "../lib/math-segments";
import { paperDisplayName } from "../lib/paper-display";
import {
  SUMMARY_TEXT, buildPaperSummary, paperSummaryMarkdown, synthesisStatusLine, weakSpotsEmptyText,
  type GuideLookup, type PaperSummaryModel, type SectionKeyTerms, type SynthesisPartSummary, type WeakSpotsSource,
} from "../lib/paper-summary";
import { PaperWorkspaceSchema, type PaperWorkspace } from "../lib/paper-workspaces";
import { buildSectionOutline, navigableSections } from "../lib/section-outline";
import { readApiResponse } from "./use-paper-workspace";
import { paperHref } from "./paper-library-sidebar";
import styles from "./paper-summary.module.css";

type Props = {
  paperId: string;
  /** The workspace's open paper with its live (possibly unsaved) progress, when it is this paper. */
  livePaper: PaperWorkspace | null;
  attempts: WeakSpotsSource;
  onRetryAttempts: () => void;
};

type LoadedPaper = { paperId: string; paper: PaperWorkspace | null; error: string | null };
type CopyStatus = { kind: "copied" | "failed"; message: string } | null;

const GUIDE_CONCURRENCY = 4;
const formatDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

async function loadGuide(paperId: string, sectionId: string, guideId: string): Promise<GuideLookup> {
  try {
    const query = new URLSearchParams({ paperId, sectionId, artifactId: guideId });
    const history = GenerationHistorySchema.parse(await readApiResponse(await fetch(`/api/guides?${query}`, { cache: "no-store" })));
    const artifact = history.artifacts.find((item) => item.id === guideId);
    return artifact?.kind === "guide" ? { status: "ready", guide: artifact.content } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}

/**
 * A printable, copyable summary of one paper: synthesis grades, lesson key terms, weak spots and reader questions.
 * It only reads saved data (the paper, its saved lessons and checkpoint attempts) and never calls the AI.
 */
export default function PaperSummary({ paperId, livePaper, attempts, onRetryAttempts }: Props) {
  const [loaded, setLoaded] = useState<LoadedPaper | null>(null);
  const [guides, setGuides] = useState<Record<string, GuideLookup>>({});
  const [guideRetry, setGuideRetry] = useState(0);
  const [copyStatus, setCopyStatus] = useState<CopyStatus>(null);
  const settledGuides = useRef(new Set<string>());

  const paper = livePaper ?? (loaded?.paperId === paperId ? loaded.paper : null);
  const loadError = !livePaper && loaded?.paperId === paperId ? loaded.error : null;

  const hasLivePaper = livePaper !== null;
  useEffect(() => {
    if (hasLivePaper) return;
    let cancelled = false;
    void (async () => {
      try {
        const result = z.object({ paper: PaperWorkspaceSchema }).parse(await readApiResponse(await fetch(`/api/papers/${encodeURIComponent(paperId)}`, { cache: "no-store" })));
        if (!cancelled) setLoaded({ paperId, paper: result.paper, error: null });
      } catch (error) {
        if (!cancelled) setLoaded({ paperId, paper: null, error: error instanceof Error ? error.message : "This paper could not be loaded." });
      }
    })();
    return () => { cancelled = true; };
  }, [paperId, hasLivePaper]);

  // The saved lesson for every included section, loaded from the generation cache by its guide id.
  const included = paper ? navigableSections(buildSectionOutline(paper.sections, paper.progress.outline)) : [];
  const guideRequests = paper
    ? included.flatMap(({ id }) => { const guideId = paper.progress.sections[id]?.guideId; return guideId ? [{ sectionId: id, guideId }] : []; })
    : [];
  const guideKey = paper ? JSON.stringify([paper.id, guideRequests]) : null;
  // Guide ids are unique across papers, so a result is kept even if the learner moved on; each id is fetched once
  // unless it failed.
  const loadMissingGuides = useEffectEvent(() => {
    if (!paper) return;
    const queue = guideRequests.filter(({ guideId }) => !settledGuides.current.has(guideId));
    for (const { guideId } of queue) settledGuides.current.add(guideId);
    async function worker(requestPaperId: string) {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { sectionId, guideId } = next;
        const result = await loadGuide(requestPaperId, sectionId, guideId);
        if (result.status === "error") settledGuides.current.delete(guideId);
        setGuides((current) => ({ ...current, [guideId]: result }));
      }
    }
    for (let index = 0; index < GUIDE_CONCURRENCY; index += 1) void worker(paper.id);
  });
  useEffect(() => { if (guideKey) loadMissingGuides(); }, [guideKey, guideRetry]);

  if (!paper) {
    return (
      <section className={styles.summary} aria-label="Paper summary">
        {loadError
          ? <div role="alert" className={styles.error}><p>{loadError}</p><Link href="/dashboard/papers">Back to your library</Link></div>
          : <p role="status" className={styles.muted}>Loading your summary…</p>}
      </section>
    );
  }

  const title = paper.metadata?.title ? plainTitle(paper.metadata.title) : paperDisplayName(paper.filename).title;
  const model = buildPaperSummary({ title, paperId: paper.id, sections: paper.sections, progress: paper.progress, guides, attempts, now: new Date() });
  const lessonErrors = model.keyTerms.some(({ status }) => status === "error");

  async function copyMarkdown() {
    try {
      await navigator.clipboard.writeText(paperSummaryMarkdown(model, formatDate));
      setCopyStatus({ kind: "copied", message: "Copied the summary as Markdown." });
    } catch {
      setCopyStatus({ kind: "failed", message: "Copying failed. Your browser may block clipboard access on this page." });
    }
  }

  function retryLessons() {
    setGuides((current) => Object.fromEntries(Object.entries(current).filter(([, lookup]) => lookup.status !== "error")));
    setGuideRetry((count) => count + 1);
  }

  return (
    <article className={`${styles.summary} paper-summary-print`} aria-labelledby="paper-summary-heading">
      <header className={styles.header}>
        <nav className={styles.breadcrumb} aria-label="Breadcrumb">
          <Link href="/dashboard/papers">Library</Link><span aria-hidden="true">/</span>
          <Link href={paperHref(paper.id)}>Paper</Link><span aria-hidden="true">/</span>
        </nav>
        <p className={styles.eyebrow}>Your paper summary</p>
        <h1 id="paper-summary-heading">{model.title}</h1>
        <p className={styles.muted}>{model.checkpoints.completed} of {model.checkpoints.total} section{model.checkpoints.total === 1 ? "" : "s"} with a completed checkpoint</p>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} onClick={() => void copyMarkdown()}>Copy as Markdown</button>
          <button type="button" className={styles.secondary} onClick={() => window.print()}>Print</button>
          <Link className={styles.secondary} href={paperHref(paper.id)}>Back to the paper</Link>
        </div>
        {copyStatus && <p role={copyStatus.kind === "failed" ? "alert" : "status"} className={copyStatus.kind === "failed" ? styles.errorText : styles.muted}>{copyStatus.message}</p>}
      </header>

      <SynthesisSection model={model} />
      <KeyTermsSection keyTerms={model.keyTerms} onRetry={lessonErrors ? retryLessons : null} />

      <section className={styles.block} aria-labelledby="summary-weak-spots">
        <h2 id="summary-weak-spots">Weak spots</h2>
        <p className={styles.note}>Checkpoint concepts whose latest answer missed them.</p>
        {model.weakSpots.status === "ready" && model.weakSpots.items.length > 0 ? (
          <ul className={styles.list}>
            {model.weakSpots.items.map(({ concept, sectionTitle, question, answeredAt }) => (
              <li key={concept}><strong>{concept}</strong> <span className={styles.muted}>— {sectionTitle}, {formatDate(answeredAt)}</span><br /><span className={styles.muted}>Question: {question}</span></li>
            ))}
          </ul>
        ) : (
          <div className={styles.empty}>
            <p>{weakSpotsEmptyText(model.weakSpots)}</p>
            {model.weakSpots.status === "error" && <button type="button" className={styles.secondary} onClick={onRetryAttempts}>Retry loading</button>}
          </div>
        )}
      </section>

      <section className={styles.block} aria-labelledby="summary-questions">
        <h2 id="summary-questions">Your questions</h2>
        {model.readerQuestions.length === 0 ? <p className={styles.empty}>{SUMMARY_TEXT.noReaderQuestions}</p> : model.readerQuestions.map(({ sectionId, sectionTitle, included: inOutline, questions }) => (
          <div key={sectionId} className={styles.group}>
            <h3>{sectionTitle}{!inOutline && <span className={styles.muted}> ({SUMMARY_TEXT.notInOutline})</span>}</h3>
            {questions.map((entry) => (
              <div key={entry.id} className={styles.qa}>
                <p><strong>Q</strong> <span className={styles.muted}>({formatDate(entry.askedAt)})</span> {entry.question}</p>
                {entry.selection ? <p className={styles.muted}>Highlighted: “{entry.selection}”</p> : entry.context ? <p className={styles.muted}>Context: {entry.context.label}</p> : null}
                <p><strong>A</strong> {entry.answer.answer}</p>
                {entry.answer.paperEvidence.map((evidence) => (
                  <figure key={evidence.quote} className={styles.quote}>
                    <blockquote>“{evidence.quote}”</blockquote>
                    {evidence.explanation && <figcaption>{evidence.explanation}</figcaption>}
                  </figure>
                ))}
                {entry.answer.background && <p className={styles.background}><strong>{SUMMARY_TEXT.background}:</strong> {entry.answer.background}</p>}
              </div>
            ))}
          </div>
        ))}
      </section>
    </article>
  );
}

function SynthesisSection({ model }: { model: PaperSummaryModel }) {
  const { synthesis } = model;
  return (
    <section className={styles.block} aria-labelledby="summary-synthesis">
      <h2 id="summary-synthesis">Synthesis</h2>
      {synthesis.status === "not-started" ? <p className={styles.empty}>{SUMMARY_TEXT.synthesisNotStarted}</p> : (
        <>
          <p className={styles.muted}>{synthesisStatusLine(synthesis, formatDate)}</p>
          {synthesis.hiddenForRecheck && <p className={styles.empty}>{SUMMARY_TEXT.hiddenForRecheck}</p>}
          {synthesis.parts.map((part) => <SynthesisPartView key={part.part} part={part} />)}
        </>
      )}
    </section>
  );
}

function SynthesisPartView({ part }: { part: SynthesisPartSummary }) {
  const { grade } = part;
  return (
    <div className={styles.group}>
      <h3>{part.label}</h3>
      <p className={styles.prompt}>{part.prompt}</p>
      {part.answer === null ? <p className={styles.empty}>{SUMMARY_TEXT.partNotAnswered}</p> : <blockquote className={styles.answer}>{part.answer}</blockquote>}
      {part.answer !== null && !grade && <p className={styles.empty}>{SUMMARY_TEXT.partNotGraded}</p>}
      {grade && (
        <div className={styles.grade}>
          <p><strong>{grade.score} / {grade.maxScore}</strong>{part.gradedAt && <span className={styles.muted}> · graded {formatDate(part.gradedAt)}</span>}</p>
          {part.editedSinceGrading && <p className={styles.warn}>{SUMMARY_TEXT.editedSinceGrading}</p>}
          <p>{grade.feedback}</p>
          {grade.missingPoints.length > 0 && <><h4>Still missing</h4><ul>{grade.missingPoints.map((point) => <li key={point}>{point}</li>)}</ul></>}
          {grade.misconceptions.length > 0 && <><h4>Check this</h4><ul>{grade.misconceptions.map((point) => <li key={point}>{point}</li>)}</ul></>}
          {grade.supportingQuotes.length > 0 && <><h4>From the paper</h4>{grade.supportingQuotes.map((quote) => (
            <figure key={quote.quote} className={styles.quote}>
              <blockquote>“{quote.quote}”</blockquote>
              <figcaption>{quote.source.title}{quote.explanation ? `: ${quote.explanation}` : ""}</figcaption>
            </figure>
          ))}</>}
          {grade.generalKnowledge && <p className={styles.background}><strong>{SUMMARY_TEXT.generalKnowledge}:</strong> {grade.generalKnowledge}</p>}
        </div>
      )}
    </div>
  );
}

const KEY_TERM_STATUS_TEXT: Record<Exclude<SectionKeyTerms["status"], "ready">, string> = {
  "no-lesson": SUMMARY_TEXT.noLesson,
  loading: SUMMARY_TEXT.lessonLoading,
  error: SUMMARY_TEXT.lessonError,
};

function KeyTermsSection({ keyTerms, onRetry }: { keyTerms: SectionKeyTerms[]; onRetry: (() => void) | null }) {
  return (
    <section className={styles.block} aria-labelledby="summary-key-terms">
      <h2 id="summary-key-terms">Key terms</h2>
      {keyTerms.every(({ status }) => status === "no-lesson") ? <p className={styles.empty}>{SUMMARY_TEXT.noKeyTermsAtAll}</p> : keyTerms.map(({ sectionId, sectionTitle, status, terms }) => (
        <div key={sectionId} className={styles.group}>
          <h3>{sectionTitle}</h3>
          {status !== "ready" ? <p className={status === "error" ? styles.errorText : styles.empty} role={status === "loading" ? "status" : undefined}>{KEY_TERM_STATUS_TEXT[status]}</p>
            : terms.length === 0 ? <p className={styles.empty}>{SUMMARY_TEXT.noTermsInLesson}</p>
            : <dl className={styles.terms}>{terms.map(({ term, definition }) => <div key={term}><dt>{term}</dt><dd>{definition}</dd></div>)}</dl>}
        </div>
      ))}
      {onRetry && <button type="button" className={styles.secondary} onClick={onRetry}>Retry loading lessons</button>}
    </section>
  );
}
