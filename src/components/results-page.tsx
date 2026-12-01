"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { attemptGradeOfRecord } from "../lib/attempts";
import { formatRelativeTime } from "../lib/paper-display";
import type { ResultsModel, ResultsNext, ResultsOverview, ResultsPaper, ResultsReviewItem, ResultsUnitRow } from "../lib/results";
import { paperHref, paperSummaryHref, unitHref } from "../lib/workspace-routes";
import { MASTERY_LABELS } from "./course-page";
import CountUp from "./motion/count-up";
import { CourseProgress } from "./paper-library";
import shared from "./paper-upload.module.css";
import styles from "./results-page.module.css";
import PassageText from "./passage-text";

/** How many review items show before the rest are summarized as a count. */
const REVIEW_SHOWN = 6;

type Props = {
  results: ResultsModel;
  /** Saved answers or the paper list are still loading and nothing can be shown yet. */
  loading: boolean;
  /** Saved answers could not be loaded; course progress still shows, and answer numbers say they are unavailable. */
  attemptsError: string | null;
  onRetryAttempts: () => void;
  /** The paper list could not be loaded (or finish loading). */
  libraryError: string | null;
  onRetryLibrary: () => void;
  /** More pages of the paper list are still being fetched, so the counts may still grow. */
  loadingMorePapers: boolean;
  /** Notices that belong above everything else: deletion feedback, the legacy-claim prompt and synthesis re-checks. */
  notices: ReactNode;
  deletingAttemptId: string | null;
  deletingAll: boolean;
  onDeleteAttempt: (attemptId: string) => void;
  onDeleteAll: () => void;
};

function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function backgroundText({ known, learned, review, learning, unchecked }: ResultsUnitRow["background"]): string {
  const parts = [known && `${known} known`, learned && `${learned} learned`, learning && `${learning} in progress`, review && `${review} to review`, unchecked && `${unchecked} not checked`].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "No background checks";
}

function checkText({ graded, total, averageShare }: ResultsUnitRow["answers"]): string {
  if (graded === 0) return "Not started";
  if (graded < total || averageShare === null) return `${graded} of ${total} graded`;
  return `${graded} of ${total} graded · ${percent(averageShare)}`;
}

function NextStep({ paperId, next }: { paperId: string; next: ResultsNext | null | undefined }) {
  if (next === null) return <span className={styles.nextDone}>Course complete</span>;
  if (next === undefined || next.kind === "paper-test" || next.unitNumber === null) {
    const label = next?.kind === "paper-test" ? "Take the Paper test" : "Open course";
    return <Link className={styles.next} href={paperHref(paperId)}><span>Up next</span><strong>{label}</strong><span aria-hidden="true">→</span></Link>;
  }
  return (
    <Link className={styles.next} href={unitHref(paperId, next.sectionId, { part: next.kind })}>
      <span>Up next</span><strong>{next.kind === "check" ? "Unit check" : "Continue"} · Unit {next.unitNumber} · {next.unitTitle}</strong><span aria-hidden="true">→</span>
    </Link>
  );
}

function Overview({ overview, notStarted, answersAvailable }: { overview: ResultsOverview; notStarted: number; answersAvailable: boolean }) {
  const { known, learned, review, learning } = overview.background;
  return (
    <dl className={styles.overview}>
      <div>
        <dt>Units proficient or better</dt>
        <dd><strong><CountUp to={overview.proficientOrBetter} /></strong> of {overview.units}</dd>
        <dd className={styles.statNote}>{plural(overview.mastered, "unit")} mastered</dd>
      </div>
      <div>
        <dt>Unit-check answers graded</dt>
        {answersAvailable ? (
          <>
            <dd><strong><CountUp to={overview.answersGraded} /></strong></dd>
            <dd className={styles.statNote}>{overview.averageScorePercent === null ? "None graded yet" : `${overview.averageScorePercent}% average across every attempt`}</dd>
          </>
        ) : (
          <>
            <dd><strong>—</strong></dd>
            <dd className={styles.statNote}>Saved answers could not be loaded</dd>
          </>
        )}
      </div>
      <div>
        <dt>Background ideas understood</dt>
        <dd><strong><CountUp to={known + learned} /></strong></dd>
        <dd className={styles.statNote}>{known} already known · {learned} learned · {learning} in progress · {review} to review</dd>
      </div>
      <div>
        <dt>Papers in progress</dt>
        <dd><strong><CountUp to={overview.papers} /></strong></dd>
        <dd className={styles.statNote}>{notStarted === 0 ? "Every paper started" : `${plural(notStarted, "paper")} not started`}</dd>
      </div>
    </dl>
  );
}

function reviewReason(item: ResultsReviewItem): string {
  const parts = item.reasons.map((reason) => reason === "background" ? "background ideas to revisit" : "unit check below 70%");
  return parts.join(" and ");
}

function ReviewList({ items }: { items: readonly ResultsReviewItem[] }) {
  if (items.length === 0) return null;
  const shown = items.slice(0, REVIEW_SHOWN);
  return (
    <section className={styles.review} aria-labelledby="results-review-heading">
      <h2 id="results-review-heading">Review next</h2>
      <ul>
        {shown.map((item) => (
          <li key={`${item.paperId}:${item.sectionId}`}>
            <Link href={unitHref(item.paperId, item.sectionId, { part: item.part })}>
              <span className={styles.reviewUnit}>Unit {item.unitNumber} · {item.unitTitle}</span>
              <span className={styles.reviewMeta}>{item.paperTitle} — {reviewReason(item)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {items.length > shown.length && <p className={styles.statNote}>{plural(items.length - shown.length, "more unit")} to review in the papers below.</p>}
    </section>
  );
}

function UnitRows({ paperId, units }: { paperId: string; units: readonly ResultsUnitRow[] }) {
  return (
    <ol className={styles.units} aria-label="Units you have started">
      <li className={styles.unitsHead} aria-hidden="true"><span>Unit</span><span>Mastery</span><span>Background</span><span>Unit check</span></li>
      {units.map((unit) => (
        <li key={unit.sectionId} className={styles.unit}>
          <Link className={styles.unitTitle} href={unitHref(paperId, unit.sectionId, { part: "lesson" })}><span>{unit.number}</span>{unit.title}</Link>
          <span className={styles.pill} data-level={unit.mastery}><span className={shared.visuallyHidden}>Mastery: </span>{MASTERY_LABELS[unit.mastery]}</span>
          <span className={styles.cell}><span className={styles.cellLabel}>Background: </span>{backgroundText(unit.background)}</span>
          <span className={styles.cell}><span className={styles.cellLabel}>Unit check: </span>{checkText(unit.answers)}</span>
        </li>
      ))}
    </ol>
  );
}

function PaperCard({ result, deletingAttemptId, deletingAll, onDeleteAttempt }: { result: ResultsPaper } & Pick<Props, "deletingAttemptId" | "deletingAll" | "onDeleteAttempt">) {
  const headingId = `results-${result.paperId}`;
  const { answers } = result;
  return (
    <article className={styles.paper} aria-labelledby={headingId}>
      <header className={styles.paperHeader}>
        <div className={styles.paperTitle}>
          <h2 id={headingId}><Link href={paperHref(result.paperId)}>{result.title}</Link></h2>
          <p className={styles.statNote}>{[result.subtitle, result.lastActiveAt ? `Last studied ${formatRelativeTime(result.lastActiveAt)}` : null].filter(Boolean).join(" · ")}</p>
        </div>
        <NextStep paperId={result.paperId} next={result.next} />
      </header>

      {result.mastery.length > 0 && result.paperTest !== null
        ? <div className={styles.progress}><CourseProgress units={result.mastery} paperTest={result.paperTest} /></div>
        : <p className={styles.statNote}>Open this paper to see its units.</p>}
      {result.units === null && result.mastery.length > 0 && <p className={styles.statNote}>Unit details appear here after your next study session in this paper.</p>}
      {result.units && result.units.length > 0 && <UnitRows paperId={result.paperId} units={result.units} />}
      {result.units && result.hiddenUnits > 0 && <p className={styles.statNote}>{plural(result.hiddenUnits, "unit")} not started yet.</p>}

      {answers.attempts.length > 0 && (
        <dl className={styles.answers}>
          <div><dt>Answers graded</dt><dd>{answers.questionsAnswered}</dd></div>
          <div><dt>Average</dt><dd>{answers.averageScorePercent}%</dd></div>
          <div><dt>Answered well</dt><dd>{answers.conceptsAnsweredWell.length ? <PassageText text={answers.conceptsAnsweredWell.join(", ")} /> : "None yet"}</dd></div>
          <div><dt>Needs review</dt><dd>{answers.conceptsNeedingReview.length ? <PassageText text={answers.conceptsNeedingReview.join(", ")} /> : "None"}</dd></div>
        </dl>
      )}

      <div className={styles.paperLinks}>
        <Link className={shared.textButton} href={paperSummaryHref(result.paperId)}>View paper summary</Link>
      </div>

      {answers.attempts.length > 0 && (
        <details className={shared.textFallback}>
          <summary>{plural(answers.attempts.length, "saved answer")}</summary>
          {answers.attempts.map((attempt) => {
            const grade = attemptGradeOfRecord(attempt);
            return (
            <div key={attempt.id} className={shared.savedAttempt}>
              <p className={shared.questionSetSource}>{attempt.section.title} · {grade.score} / {grade.maxScore}{attempt.challenge?.status === "complete" ? ` (challenged; originally ${attempt.grade.score} / ${attempt.grade.maxScore})` : ""} · {new Date(attempt.createdAt).toLocaleDateString()}</p>
              <p><strong><PassageText text={attempt.question} /></strong></p>
              <p>{attempt.answer}</p>
              <p className={styles.feedback}><span>Feedback</span><PassageText text={grade.feedback} /></p>
              <button type="button" className={shared.deleteButton} disabled={deletingAll || deletingAttemptId !== null} onClick={() => onDeleteAttempt(attempt.id)}>
                {deletingAttemptId === attempt.id ? "Deleting…" : "Delete"}
              </button>
            </div>
            );
          })}
        </details>
      )}
    </article>
  );
}

/** Results: where each paper stands, what to review next, and every saved unit-check answer. */
export default function ResultsPage({ results, loading, attemptsError, onRetryAttempts, libraryError, onRetryLibrary, loadingMorePapers, notices, deletingAttemptId, deletingAll, onDeleteAttempt, onDeleteAll }: Props) {
  const anyAttempts = results.papers.some((result) => result.answers.attempts.length > 0);
  return (
    <section className={`${shared.resultsPage} ${styles.page}`} aria-labelledby="results-heading">
      <header className={shared.pageHeader}>
        <div>
          <h1 id="results-heading">Results</h1>
          <p className={styles.lede}>Where each paper stands, what to review next, and the feedback on your answers.</p>
        </div>
      </header>
      {notices}
      {attemptsError && (
        <div role="alert" className={shared.gradingError}>
          <p>{attemptsError}</p>
          <button type="button" className={shared.retryGrade} onClick={onRetryAttempts}>Retry loading</button>
        </div>
      )}
      {libraryError && (
        <div role="alert" className={shared.gradingError}>
          <p>{libraryError}</p>
          <button type="button" className={shared.retryGrade} onClick={onRetryLibrary}>Retry loading papers</button>
        </div>
      )}
      {loading ? <p role="status" className={shared.working}>Loading your results…</p>
        : results.papers.length === 0 ? (
          <div className={shared.emptyState}>
            <p>No results yet. They fill in as you work through units: background checks, lessons, unit checks and the Paper test.</p>
            {results.notStarted > 0 && <p>{plural(results.notStarted, "paper")} in your library {results.notStarted === 1 ? "is" : "are"} waiting to be started.</p>}
            <Link className={shared.textButton} href={results.notStarted > 0 ? "/dashboard/papers" : "/dashboard"}>{results.notStarted > 0 ? "Open your library" : "Explore a paper"}</Link>
          </div>
        ) : (
          <>
            <Overview overview={results.overview} notStarted={results.notStarted} answersAvailable={attemptsError === null} />
            {loadingMorePapers && <p role="status" className={`${shared.working} ${styles.statNote}`}>Loading more papers…</p>}
            <ReviewList items={results.review} />
            <div className={styles.papers}>
              {results.papers.map((result) => <PaperCard key={result.paperId} result={result} deletingAttemptId={deletingAttemptId} deletingAll={deletingAll} onDeleteAttempt={onDeleteAttempt} />)}
            </div>
          </>
        )}
      {anyAttempts && !attemptsError && (
        <div className={shared.dangerZone}>
          <button type="button" className={shared.deleteButton} disabled={deletingAll || deletingAttemptId !== null} onClick={onDeleteAll}>
            {deletingAll ? "Deleting all attempts…" : "Delete all saved attempts in my account"}
          </button>
        </div>
      )}
    </section>
  );
}
