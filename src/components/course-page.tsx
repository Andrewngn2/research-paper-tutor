"use client";

import Link from "next/link";
import { useId, type ChangeEvent } from "react";
import type { Course, CourseStep, CourseUnit, Mastery, PaperTestState } from "../lib/course";
import type { SavedPaperOrientation } from "../lib/paper-orientation";
import { paperSummaryHref, unitHref } from "../lib/workspace-routes";
import styles from "./course-page.module.css";

export const MASTERY_LABELS: Record<Mastery, string> = { "not-started": "Not started", familiar: "Familiar", proficient: "Proficient", mastered: "Mastered" };
export const PAPER_TEST_LABELS: Record<PaperTestState, string> = { "not-started": "Not started", "in-progress": "In progress", graded: "Graded", "recheck-passed": "Re-check passed" };
const FILLED_SEGMENTS: Record<Mastery, number> = { "not-started": 0, familiar: 1, proficient: 2, mastered: 3 };
const PAPER_TEST_CARD = "paper-test";

type Props = {
  paperId: string;
  title: string;
  detail: string | null;
  orientation: SavedPaperOrientation | undefined;
  outlineReviewed: boolean;
  course: Course;
  /** The Paper test route (`?part=test` on the learner's current unit); null when the paper has no units. */
  paperTestHref: string | null;
  /** The delayed re-check is due now (worked out with a clock by the caller, so `course` stays pure). */
  recheckDue: boolean;
};

/** A three-segment bar: one filled for Familiar, two for Proficient, three for Mastered. `label` is its text alternative. */
export function MasteryBar({ mastery, label }: { mastery: Mastery; label: string }) {
  return (
    <span className={styles.bar} data-level={mastery} role="img" aria-label={label}>
      {[0, 1, 2].map((segment) => <span key={segment} data-filled={segment < FILLED_SEGMENTS[mastery] || undefined} />)}
    </span>
  );
}

/** "X of N units proficient or better". */
export function proficientLine(units: readonly Mastery[]): string {
  const proficient = units.filter((mastery) => mastery === "proficient" || mastery === "mastered").length;
  return `${proficient} of ${units.length} ${units.length === 1 ? "unit" : "units"} proficient or better`;
}

function unitCardId(sectionId: string) {
  return `unit-card-${sectionId}`;
}

/** Brings a unit (or the Paper test) card into view and moves focus to it, so keyboard users land there too. */
function showCard(cardId: string) {
  const card = document.getElementById(cardId);
  card?.scrollIntoView({ block: "start" });
  card?.focus({ preventScroll: true });
}

function capitalized(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A paper as a course: the unit sidebar, one card per unit, then the Paper test. Everything shown comes from `course`. */
export default function CoursePage({ paperId, title, detail, orientation, outlineReviewed, course, paperTestHref, recheckDue }: Props) {
  const headingId = useId();
  const firstUnit = course.units[0];
  const eyebrow = [orientation?.content.field, orientation ? capitalized(orientation.content.difficulty) : null, `${course.units.length} ${course.units.length === 1 ? "unit" : "units"}`];
  // A due re-check comes before any other step; the sidebar marks whatever Up next points at.
  const upNext: UpNextStep | null = recheckDue ? { kind: "paper-recheck" } : course.upNext;
  const currentSectionId = upNext && (upNext.kind === "lesson" || upNext.kind === "check") ? upNext.sectionId : null;
  const paperTestCurrent = upNext?.kind === "paper-test" || upNext?.kind === "paper-recheck";

  return (
    <article className={styles.course} aria-labelledby={headingId}>
      <header className={styles.header}>
        <div className={styles.headerText}>
          <nav className={styles.breadcrumb} aria-label="Breadcrumb"><Link href="/dashboard/papers">Library</Link></nav>
          <p className={styles.eyebrow}>{eyebrow.filter(Boolean).join(" · ")}</p>
          <h1 id={headingId}>{title}</h1>
          <p className={styles.muted}>{[detail, proficientLine(course.summary.units)].filter(Boolean).join(" · ")}</p>
          <Link className={styles.textLink} href={paperSummaryHref(paperId)}>Summary</Link>
        </div>
        <UpNext paperId={paperId} step={upNext} units={course.units} paperTestHref={paperTestHref} />
      </header>
      {!outlineReviewed && firstUnit && (
        <p className={styles.notice}><Link href={unitHref(paperId, firstUnit.sectionId)}>Review the sections first</Link></p>
      )}
      <div className={styles.layout}>
        <UnitNav units={course.units} paperTest={course.paperTest} currentSectionId={currentSectionId} paperTestCurrent={paperTestCurrent} />
        <div className={styles.cards}>
          {course.units.length === 0 && <p className={styles.muted}>This paper has no sections to learn from yet.</p>}
          {course.units.map((unit) => <UnitCard key={unit.sectionId} paperId={paperId} unit={unit} current={unit.sectionId === currentSectionId} />)}
          <PaperTestCard state={course.paperTest} href={paperTestHref} recheckDue={recheckDue} />
        </div>
      </div>
    </article>
  );
}

/** What the header's Up next can point at: a course step, or the delayed re-check once it is due. */
type UpNextStep = CourseStep | { kind: "paper-recheck" };

function UpNext({ paperId, step, units, paperTestHref }: { paperId: string; step: UpNextStep | null; units: readonly CourseUnit[]; paperTestHref: string | null }) {
  if (!step) return null;
  if (step.kind === "paper-test" || step.kind === "paper-recheck") {
    if (!paperTestHref) return null;
    return <Link className={styles.upNext} href={paperTestHref}><span>Up next</span><strong>{step.kind === "paper-recheck" ? "Paper re-check" : "Paper test"}</strong><span aria-hidden="true">→</span></Link>;
  }
  const unit = units.find(({ sectionId }) => sectionId === step.sectionId);
  if (!unit) return null;
  const href = unitHref(paperId, unit.sectionId, { part: step.kind === "check" ? "check" : "lesson" });
  return (
    <Link className={styles.upNext} href={href}>
      <span>Up next</span><strong>Unit {unit.number} {step.kind === "check" ? "check" : "lesson"} · {unit.title}</strong><span aria-hidden="true">→</span>
    </Link>
  );
}

function UnitNav({ units, paperTest, currentSectionId, paperTestCurrent }: { units: readonly CourseUnit[]; paperTest: PaperTestState; currentSectionId: string | null; paperTestCurrent: boolean }) {
  const pickerId = useId();
  function pick(event: ChangeEvent<HTMLSelectElement>) {
    if (event.currentTarget.value) showCard(event.currentTarget.value);
  }
  return (
    <>
      <nav className={styles.sidebar} aria-label="Units">
        <ol>
          {units.map((unit) => (
            <li key={unit.sectionId}>
              <button type="button" aria-current={unit.sectionId === currentSectionId ? "step" : undefined} onClick={() => showCard(unitCardId(unit.sectionId))}>
                <span className={styles.unitNumber}>Unit {unit.number}</span>
                <span className={styles.unitTitle}>{unit.title}</span>
                <MasteryBar mastery={unit.mastery} label={`Unit ${unit.number}: ${MASTERY_LABELS[unit.mastery]}`} />
              </button>
            </li>
          ))}
          <li>
            <button type="button" aria-current={paperTestCurrent ? "step" : undefined} onClick={() => showCard(PAPER_TEST_CARD)}>
              <span className={styles.unitNumber}>Paper test</span>
              <span className={styles.unitTitle}>{PAPER_TEST_LABELS[paperTest]}</span>
            </button>
          </li>
        </ol>
      </nav>
      <div className={styles.picker}>
        <label htmlFor={pickerId}>Jump to a unit</label>
        <select id={pickerId} defaultValue="" onChange={pick}>
          <option value="" disabled>Choose a unit</option>
          {units.map((unit) => <option key={unit.sectionId} value={unitCardId(unit.sectionId)}>Unit {unit.number}: {unit.title} ({MASTERY_LABELS[unit.mastery]})</option>)}
          <option value={PAPER_TEST_CARD}>Paper test ({PAPER_TEST_LABELS[paperTest]})</option>
        </select>
      </div>
    </>
  );
}

function UnitCard({ paperId, unit, current }: { paperId: string; unit: CourseUnit; current: boolean }) {
  const headingId = useId();
  const lessonDone = unit.lesson === "finished";
  return (
    <section id={unitCardId(unit.sectionId)} className={styles.card} data-current={current || undefined} aria-labelledby={headingId} tabIndex={-1}>
      <div className={styles.cardHead}>
        <h2 id={headingId}>Unit {unit.number}: {unit.title}</h2>
        <span className={styles.pill} data-level={unit.mastery}>{MASTERY_LABELS[unit.mastery]}</span>
      </div>
      <div className={styles.columns}>
        <div>
          <h3>Background you&apos;ll need</h3>
          <p className={styles.placeholder}>Background topics arrive in a later update.</p>
        </div>
        <div>
          <h3>From the paper</h3>
          <ul className={styles.items}>
            <li>
              <Link href={unitHref(paperId, unit.sectionId, { part: "lesson" })}>
                <span className={styles.icon} data-done={lessonDone || undefined} aria-hidden="true">▶</span>
                <span>Lesson</span>
                {lessonDone && <span className={styles.visuallyHidden}> (done)</span>}
              </Link>
            </li>
            <li>
              <Link href={unitHref(paperId, unit.sectionId, { part: "check" })}>
                <span className={styles.icon} data-done={unit.check.done || undefined} aria-hidden="true">✎</span>
                <span>Unit check · {unit.check.graded}/{unit.check.total} graded</span>
                {unit.check.done && <span className={styles.visuallyHidden}> (done)</span>}
              </Link>
            </li>
          </ul>
        </div>
      </div>
    </section>
  );
}

/** The Paper test's action for its state; every one opens the same route, where the synthesis or the re-check shows. */
function paperTestAction(state: PaperTestState, recheckDue: boolean): string {
  if (state === "not-started") return "Start";
  if (state === "in-progress") return "Continue";
  return state === "graded" && recheckDue ? "Re-check due" : "Open";
}

function PaperTestCard({ state, href, recheckDue }: { state: PaperTestState; href: string | null; recheckDue: boolean }) {
  const headingId = useId();
  const graded = state === "graded" || state === "recheck-passed";
  return (
    <section id={PAPER_TEST_CARD} className={styles.paperTest} aria-labelledby={headingId} tabIndex={-1}>
      <div>
        <h2 id={headingId}>Paper test</h2>
        <p className={styles.muted}>Explain the problem, approach, result and a limitation in your own words · re-checked a few days later</p>
      </div>
      <div className={styles.paperTestActions}>
        {graded && <span className={styles.pill} data-level={state === "recheck-passed" ? "mastered" : "proficient"}>{PAPER_TEST_LABELS[state]}</span>}
        {href && <Link className={styles.secondary} href={href}>{paperTestAction(state, recheckDue)}</Link>}
      </div>
    </section>
  );
}
