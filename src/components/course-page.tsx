"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { COURSE_UNIT_FILTERS, filterCourseUnits, type Course, type CourseStep, type CourseUnit, type CourseUnitFilter, type Mastery, type PaperTestState } from "../lib/course";
import { previewFromGuide, type UnitPreview } from "../lib/course-preview";
import { GenerationHistorySchema } from "../lib/generation-cache";
import type { SavedPaperOrientation } from "../lib/paper-orientation";
import { paperSummaryHref, unitHref } from "../lib/workspace-routes";
import styles from "./course-page.module.css";

export const MASTERY_LABELS: Record<Mastery, string> = { "not-started": "Not started", familiar: "Familiar", proficient: "Proficient", mastered: "Mastered" };
export const PAPER_TEST_LABELS: Record<PaperTestState, string> = { "not-started": "Not started", "in-progress": "In progress", graded: "Graded", "recheck-passed": "Re-check passed" };
const FILLED_SEGMENTS: Record<Mastery, number> = { "not-started": 0, familiar: 1, proficient: 2, mastered: 3 };
const PAPER_TEST_CARD = "paper-test";
const UNITS_PER_PAGE = 6;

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

function previewKey(paperId: string, unit: CourseUnit): string {
  return `${paperId}:${unit.sectionId}:${unit.guideId}`;
}

/** A paper as a course: progress comes from `course`; saved guide artifacts supply the card's lesson preview. */
export default function CoursePage({ paperId, title, detail, orientation, outlineReviewed, course, paperTestHref, recheckDue }: Props) {
  const headingId = useId();
  const filterId = useId();
  const [previews, setPreviews] = useState<Record<string, UnitPreview | null>>({});
  const [filter, setFilter] = useState<CourseUnitFilter>("all");
  const [page, setPage] = useState(0);
  const pendingJump = useRef<string | null>(null);
  const filteredUnits = filterCourseUnits(course.units, filter);
  const pageCount = Math.max(1, Math.ceil(filteredUnits.length / UNITS_PER_PAGE));
  const activePage = Math.min(page, pageCount - 1);
  const visibleUnits = filteredUnits.slice(activePage * UNITS_PER_PAGE, (activePage + 1) * UNITS_PER_PAGE);
  useEffect(() => {
    const targets = course.units.filter((unit): unit is CourseUnit & { guideId: string } => unit.guideId !== null && !(previewKey(paperId, unit) in previews));
    if (targets.length === 0) return;
    const controller = new AbortController();
    void Promise.all(targets.map(async (unit): Promise<[string, UnitPreview | null]> => {
      const key = previewKey(paperId, unit);
      try {
        const query = new URLSearchParams({ paperId, sectionId: unit.sectionId, artifactId: unit.guideId });
        const response = await fetch(`/api/guides?${query}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) return [key, null];
        const history = GenerationHistorySchema.parse(await response.json());
        const artifact = history.artifacts.find((item) => item.kind === "guide" && item.id === unit.guideId);
        return [key, artifact?.kind === "guide" ? previewFromGuide(artifact.content) : null];
      } catch { return [key, null]; }
    })).then((entries) => { if (!controller.signal.aborted) setPreviews((current) => ({ ...current, ...Object.fromEntries(entries) })); });
    return () => controller.abort();
  }, [paperId, course.units, previews]);
  useEffect(() => {
    const target = pendingJump.current;
    if (target && document.getElementById(target)) {
      showCard(target);
      pendingJump.current = null;
    }
  }, [filter, activePage]);
  function jumpToUnit(sectionId: string) {
    const cardId = unitCardId(sectionId);
    if (document.getElementById(cardId)) { showCard(cardId); return; }
    const index = course.units.findIndex((unit) => unit.sectionId === sectionId);
    if (index < 0) return;
    pendingJump.current = cardId;
    setFilter("all");
    setPage(Math.floor(index / UNITS_PER_PAGE));
  }
  function changePage(nextPage: number) {
    const first = filteredUnits[nextPage * UNITS_PER_PAGE];
    if (!first) return;
    pendingJump.current = unitCardId(first.sectionId);
    setPage(nextPage);
  }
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
        <UnitNav units={course.units} paperTest={course.paperTest} currentSectionId={currentSectionId} paperTestCurrent={paperTestCurrent} onJumpUnit={jumpToUnit} />
        <div className={styles.cards}>
          {course.units.length === 0 && <p className={styles.muted}>This paper has no sections to learn from yet.</p>}
          {course.units.length > 0 && <div className={styles.listControls}>
            <label htmlFor={filterId}>Show units</label>
            <select id={filterId} value={filter} onChange={(event) => { const next = COURSE_UNIT_FILTERS.find((option) => option === event.currentTarget.value); if (next) { setFilter(next); setPage(0); } }}>
              <option value="all">All ({course.units.length})</option>
              <option value="not-started">Not started ({filterCourseUnits(course.units, "not-started").length})</option>
              <option value="started">Started ({filterCourseUnits(course.units, "started").length})</option>
              <option value="familiar">Familiar ({filterCourseUnits(course.units, "familiar").length})</option>
              <option value="proficient">Proficient ({filterCourseUnits(course.units, "proficient").length})</option>
              <option value="mastered">Mastered ({filterCourseUnits(course.units, "mastered").length})</option>
            </select>
            <span className={styles.resultCount} aria-live="polite">{filteredUnits.length === 0 ? "0 units" : `${activePage * UNITS_PER_PAGE + 1}–${Math.min((activePage + 1) * UNITS_PER_PAGE, filteredUnits.length)} of ${filteredUnits.length} units`}</span>
          </div>}
          {visibleUnits.some((unit) => unit.guideId === null) && <p className={styles.preparationNote}>Units without a lesson have no details to preview yet. Start one to generate its background, vocabulary, and paper focus.</p>}
          {filteredUnits.length === 0 && course.units.length > 0 && <p className={styles.emptyFilter}>No units match this filter. Choose another status to see more units.</p>}
          {visibleUnits.map((unit) => <UnitCard key={unit.sectionId} paperId={paperId} unit={unit} preview={unit.guideId ? previews[previewKey(paperId, unit)] : undefined} current={unit.sectionId === currentSectionId} />)}
          {pageCount > 1 && <nav className={styles.pagination} aria-label="Unit pages">
            <button type="button" disabled={activePage === 0} onClick={() => changePage(activePage - 1)}>Previous</button>
            <span>Page {activePage + 1} of {pageCount}</span>
            <button type="button" disabled={activePage === pageCount - 1} onClick={() => changePage(activePage + 1)}>Next</button>
          </nav>}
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
      <span>Up next</span><strong>Continue Unit {unit.number} · {unit.title}</strong><span aria-hidden="true">→</span>
    </Link>
  );
}

function UnitNav({ units, paperTest, currentSectionId, paperTestCurrent, onJumpUnit }: { units: readonly CourseUnit[]; paperTest: PaperTestState; currentSectionId: string | null; paperTestCurrent: boolean; onJumpUnit: (sectionId: string) => void }) {
  const pickerId = useId();
  function pick(event: ChangeEvent<HTMLSelectElement>) {
    const value = event.currentTarget.value;
    if (value === PAPER_TEST_CARD) showCard(PAPER_TEST_CARD);
    else if (value) onJumpUnit(value);
    event.currentTarget.value = "";
  }
  return (
    <>
      <nav className={styles.sidebar} aria-label="Units">
        <ol>
          {units.map((unit) => (
            <li key={unit.sectionId}>
              <button type="button" aria-current={unit.sectionId === currentSectionId ? "step" : undefined} onClick={() => onJumpUnit(unit.sectionId)}>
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
          {units.map((unit) => <option key={unit.sectionId} value={unit.sectionId}>Unit {unit.number}: {unit.title} ({MASTERY_LABELS[unit.mastery]})</option>)}
          <option value={PAPER_TEST_CARD}>Paper test ({PAPER_TEST_LABELS[paperTest]})</option>
        </select>
      </div>
    </>
  );
}

function UnitCard({ paperId, unit, preview, current }: { paperId: string; unit: CourseUnit; preview: UnitPreview | null | undefined; current: boolean }) {
  const headingId = useId();
  const lessonDone = unit.lesson === "finished";
  const unitDone = lessonDone && unit.check.done;
  const part = lessonDone && !unit.check.done ? "check" : "lesson";
  if (!unit.guideId) return <section id={unitCardId(unit.sectionId)} className={`${styles.card} ${styles.compactCard}`} data-current={current || undefined} aria-labelledby={headingId} tabIndex={-1}>
    <div className={styles.cardHead}>
      <h2 id={headingId}>Unit {unit.number}: {unit.title}</h2>
      {unit.mastery !== "not-started" && <span className={styles.pill} data-level={unit.mastery}>{MASTERY_LABELS[unit.mastery]}</span>}
    </div>
    <Link className={styles.compactAction} href={unitHref(paperId, unit.sectionId, { part: "lesson" })}>{unit.check.graded ? `Continue unit · ${unit.check.graded}/${unit.check.total} graded` : "Start unit"}<span aria-hidden="true">→</span></Link>
  </section>;
  return (
    <section id={unitCardId(unit.sectionId)} className={styles.card} data-current={current || undefined} aria-labelledby={headingId} tabIndex={-1}>
      <div className={styles.cardHead}>
        <h2 id={headingId}>Unit {unit.number}: {unit.title}</h2>
        <span className={styles.pill} data-level={unit.mastery}>{MASTERY_LABELS[unit.mastery]}</span>
      </div>
      {preview ? <>
        <div className={styles.previewSnapshot}>
          <div><span>Background</span><strong>{preview.background[0]?.label ?? "No extra background"}</strong><p>{preview.background[0]?.detail ?? ""}</p></div>
          <div><span>Vocabulary</span><strong>{preview.vocabulary[0]?.label ?? "No key terms"}</strong><p>{preview.vocabulary[0]?.detail ?? ""}</p></div>
          <div><span>Paper</span><strong>{preview.paper.focus}</strong></div>
        </div>
        <details className={styles.lessonDetails}>
          <summary>View lesson details</summary>
          <div className={styles.previewColumns}>
        <div className={styles.previewColumn}>
          <h3>Background</h3>
          {preview.background.length === 0 ? <p className={styles.placeholder}>No extra background in this lesson.</p>
            : <ul className={styles.previewList}>{preview.background.map((item, index) => <li key={`${item.label}:${index}`}><strong>{item.label}</strong>{unit.topicStatuses[index] && <span className={styles.topicStatus}> · {unit.topicStatuses[index]}</span>}{item.detail && <p>{item.detail}</p>}</li>)}</ul>}
        </div>
        <div className={styles.previewColumn}>
          <h3>Vocabulary</h3>
          {preview.vocabulary.length === 0 ? <p className={styles.placeholder}>No key terms in this lesson.</p>
            : <ul className={styles.previewList}>{preview.vocabulary.slice(0, 3).map((item) => <li key={item.label}><strong>{item.label}</strong><p>{item.detail}</p></li>)}{preview.vocabulary.length > 3 && <li className={styles.moreCount}>+{preview.vocabulary.length - 3} more terms</li>}</ul>}
        </div>
        <div className={styles.previewColumn}>
          <h3>Paper</h3>
          <p className={styles.paperFocus}>{preview.paper.focus}</p><blockquote>{preview.paper.quote}</blockquote>
        </div>
          </div>
        </details>
      </> : <p className={styles.previewStatus}>{preview === undefined ? "Loading saved lesson…" : "Saved lesson preview unavailable. Open the unit to read it."}</p>}
      <ul className={styles.items}><li><Link href={unitHref(paperId, unit.sectionId, { part })}>
        <span className={styles.icon} data-done={unitDone || undefined} aria-hidden="true">▶</span>
        <span>{unitDone ? "Review unit" : "Continue unit"} · {unit.check.graded}/{unit.check.total} paper answers graded</span>
      </Link></li></ul>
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
