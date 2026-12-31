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
import hx from "./harness/harness.module.css";
import StatList, { type Stat } from "./harness/stat-list";
import { ToolRow, UserTurn } from "./harness/turns";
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
  return parts.length > 0 ? parts.join(", ") : "No background checks";
}

function checkText({ graded, total, averageShare }: ResultsUnitRow["answers"]): string {
  if (graded === 0) return "Not started";
  if (graded < total || averageShare === null) return `${graded} of ${total} graded`;
  return `${graded} of ${total} graded, ${percent(averageShare)}`;
}

function NextStep({ paperId, next }: { paperId: string; next: ResultsNext | null | undefined }) {
  if (next === null) return <p className={styles.done}>Everything here is done.</p>;
  if (next === undefined || next.kind === "paper-test" || next.unitNumber === null) {
    return <Link className={hx.quiet} href={paperHref(paperId)}>{next?.kind === "paper-test" ? "Take the paper test" : "Open the plan"}</Link>;
  }
  return <Link className={hx.quiet} href={unitHref(paperId, next.sectionId, { part: next.kind })}>{next.kind === "check" ? "Answer the questions for" : "Continue"} {next.unitTitle}</Link>;
}

function Overview({ overview, notStarted, answersAvailable }: { overview: ResultsOverview; notStarted: number; answersAvailable: boolean }) {
  const { known, learned, review, learning } = overview.background;
  const stats: Stat[] = [
    { label: "Units proficient", value: <><CountUp to={overview.proficientOrBetter} /> of {overview.units}</>, note: `${overview.mastered} mastered` },
    answersAvailable
      ? { label: "Answers graded", value: <CountUp to={overview.answersGraded} />, note: overview.averageScorePercent === null ? "none graded yet" : `${overview.averageScorePercent}% average` }
      : { label: "Answers graded", value: "unknown", note: "saved answers couldn’t be loaded" },
    { label: "Background ideas", value: <CountUp to={known + learned} />, note: `${known} already known, ${learned} learned, ${learning} in progress, ${review} to review` },
    { label: "Papers started", value: <CountUp to={overview.papers} />, note: notStarted === 0 ? undefined : `${notStarted} not started` },
  ];
  return <div>
    <ToolRow state="done" name="Read results" arg={plural(overview.papers, "paper")} result="Where each paper stands, and what to review next" />
    <StatList stats={stats} />
  </div>;
}

function reviewReason(item: ResultsReviewItem): string {
  const parts = item.reasons.map((reason) => reason === "background" ? "background ideas to revisit" : "answers scored below 70%");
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
              <span className={styles.reviewUnit}>{item.unitTitle}</span>
              <span className={styles.reviewMeta}>{item.paperTitle}: {reviewReason(item)}</span>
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
      <li className={styles.unitsHead} aria-hidden="true"><span>Unit</span><span>Mastery</span><span>Background</span><span>Questions</span></li>
      {units.map((unit) => (
        <li key={unit.sectionId} className={styles.unit}>
          <Link className={styles.unitTitle} href={unitHref(paperId, unit.sectionId, { part: "lesson" })}>{unit.title}</Link>
          <span className={styles.pill} data-level={unit.mastery}><span className={shared.visuallyHidden}>Mastery: </span>{MASTERY_LABELS[unit.mastery]}</span>
          <span className={styles.cell}><span className={styles.cellLabel}>Background: </span>{backgroundText(unit.background)}</span>
          <span className={styles.cell}><span className={styles.cellLabel}>Questions: </span>{checkText(unit.answers)}</span>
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
        <h2 id={headingId}><Link href={paperHref(result.paperId)}>{result.title}</Link></h2>
        <p className={styles.statNote}>{[result.subtitle, result.lastActiveAt ? `last studied ${formatRelativeTime(result.lastActiveAt)}` : null].filter(Boolean).join(", ")}</p>
      </header>

      {result.mastery.length > 0 && result.paperTest !== null
        ? <div className={styles.progress}><CourseProgress units={result.mastery} paperTest={result.paperTest} /></div>
        : <p className={styles.statNote}>Open this paper to see its units.</p>}
      {result.units === null && result.mastery.length > 0 && <p className={styles.statNote}>Unit details appear here after your next study session in this paper.</p>}
      {result.units && result.units.length > 0 && <UnitRows paperId={result.paperId} units={result.units} />}
      {result.units && result.hiddenUnits > 0 && <p className={styles.statNote}>{plural(result.hiddenUnits, "unit")} not started yet</p>}

      {answers.attempts.length > 0 && (
        <dl className={styles.answers}>
          <div><dt>Answered well</dt><dd>{answers.conceptsAnsweredWell.length ? <PassageText text={answers.conceptsAnsweredWell.join(", ")} /> : "None yet"}</dd></div>
          <div><dt>Needs review</dt><dd>{answers.conceptsNeedingReview.length ? <PassageText text={answers.conceptsNeedingReview.join(", ")} /> : "None"}</dd></div>
        </dl>
      )}

      <div className={hx.actions}>
        <NextStep paperId={result.paperId} next={result.next} />
        <Link className={hx.link} href={paperSummaryHref(result.paperId)}>View summary</Link>
      </div>

      {answers.attempts.length > 0 && (
        <details className={styles.saved}>
          <summary>{plural(answers.attempts.length, "saved answer")}, {answers.averageScorePercent}% average</summary>
          <div className={styles.replay}>{answers.attempts.map((attempt) => {
            const grade = attemptGradeOfRecord(attempt);
            const challenged = attempt.challenge?.status === "complete" ? `, was ${attempt.grade.score} of ${attempt.grade.maxScore} before your challenge` : "";
            return (
              <div key={attempt.id} className={hx.agentTurn}>
                <p className={styles.question}><PassageText text={attempt.question} /></p>
                <UserTurn actions={<button type="button" className={hx.link} disabled={deletingAll || deletingAttemptId !== null} onClick={() => onDeleteAttempt(attempt.id)}>
                  {deletingAttemptId === attempt.id ? "Deleting…" : "Delete answer"}
                </button>}>{attempt.answer}</UserTurn>
                <ToolRow state="done" name="Grade answer" arg={attempt.section.title} result={<><strong>{grade.score} of {grade.maxScore}</strong>{challenged}, {new Date(attempt.createdAt).toLocaleDateString()}</>} />
                <p><PassageText text={grade.feedback} /></p>
              </div>
            );
          })}</div>
        </details>
      )}
    </article>
  );
}

/** Results: where each paper stands, what to review next, and every saved answer. */
export default function ResultsPage({ results, loading, attemptsError, onRetryAttempts, libraryError, onRetryLibrary, loadingMorePapers, notices, deletingAttemptId, deletingAll, onDeleteAttempt, onDeleteAll }: Props) {
  const anyAttempts = results.papers.some((result) => result.answers.attempts.length > 0);
  return (
    <section className={hx.page} aria-labelledby="results-heading">
      <h1 id="results-heading">Results</h1>
      {notices}
      {attemptsError && (
        <div role="alert" className={shared.gradingError}>
          <p>{attemptsError}</p>
          <button type="button" className={hx.quiet} onClick={onRetryAttempts}>Retry loading</button>
        </div>
      )}
      {libraryError && (
        <div role="alert" className={shared.gradingError}>
          <p>{libraryError}</p>
          <button type="button" className={hx.quiet} onClick={onRetryLibrary}>Retry loading papers</button>
        </div>
      )}
      {loading ? <p role="status" className={shared.working}>Loading your results…</p>
        : results.papers.length === 0 ? (
          <div className={shared.emptyState}>
            <p>No results yet. They fill in as you work through units: background checks, lessons, questions and the paper test.</p>
            {results.notStarted > 0 && <p>{plural(results.notStarted, "paper")} in your library {results.notStarted === 1 ? "is" : "are"} waiting to be started.</p>}
            <Link className={hx.next} href={results.notStarted > 0 ? "/dashboard/papers" : "/dashboard"}>{results.notStarted > 0 ? "Open your library" : "Open a paper"}</Link>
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
            {deletingAll ? "Deleting all answers…" : "Delete all saved answers"}
          </button>
        </div>
      )}
    </section>
  );
}
