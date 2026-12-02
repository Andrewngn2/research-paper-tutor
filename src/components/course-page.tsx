"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type Ref } from "react";
import { COURSE_UNIT_FILTERS, filterCourseUnits, type Course, type CourseStep, type CourseUnit, type CourseUnitFilter, type Mastery, type PaperTestState } from "../lib/course";
import { previewFromGuide, type UnitPreview } from "../lib/course-preview";
import { GenerationHistorySchema } from "../lib/generation-cache";
import type { SavedPaperOrientation } from "../lib/paper-orientation";
import { paperSummaryHref, unitHref } from "../lib/workspace-routes";
import styles from "./course-page.module.css";
import { useCommittedSelect } from "./use-committed-select";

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
  const [selection, setSelection] = useState(() => course.upNext?.kind === "paper-test" ? PAPER_TEST_CARD : course.upNext?.sectionId ?? course.units[0]?.sectionId ?? PAPER_TEST_CARD);
  const panelRef = useRef<HTMLElement | null>(null);
  const focusSelection = useRef(false);
  const filteredUnits = filterCourseUnits(course.units, filter);
  const selectedUnit = filteredUnits.find((unit) => unit.sectionId === selection) ?? filteredUnits[0] ?? null;
  const paperTestSelected = selection === PAPER_TEST_CARD;
  const selectedIndex = selectedUnit ? filteredUnits.findIndex((unit) => unit.sectionId === selectedUnit.sectionId) : -1;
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
    if (!focusSelection.current) return;
    panelRef.current?.scrollIntoView({ block: "start" });
    panelRef.current?.focus({ preventScroll: true });
    focusSelection.current = false;
  }, [selection, filter]);
  function selectItem(item: string) {
    focusSelection.current = true;
    setSelection(item);
  }
  function chooseFilter(next: CourseUnitFilter) {
    const matches = filterCourseUnits(course.units, next);
    focusSelection.current = true;
    setFilter(next);
    if (!matches.some((unit) => unit.sectionId === selection)) setSelection(matches[0]?.sectionId ?? "");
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
      <div className={styles.courseToolbar}>
        <label htmlFor={filterId}>Show</label>
        <select id={filterId} value={filter} onChange={(event) => { const next = COURSE_UNIT_FILTERS.find((option) => option === event.currentTarget.value); if (next) chooseFilter(next); }}>
          <option value="all">All units ({course.units.length})</option>
          <option value="not-started">Not started ({filterCourseUnits(course.units, "not-started").length})</option>
          <option value="started">Started ({filterCourseUnits(course.units, "started").length})</option>
          <option value="familiar">Familiar ({filterCourseUnits(course.units, "familiar").length})</option>
          <option value="proficient">Proficient ({filterCourseUnits(course.units, "proficient").length})</option>
          <option value="mastered">Mastered ({filterCourseUnits(course.units, "mastered").length})</option>
        </select>
        <span className={styles.toolbarCount} aria-live="polite">{filteredUnits.length} {filteredUnits.length === 1 ? "unit" : "units"}</span>
      </div>
      <div className={styles.layout}>
        <UnitNav units={filteredUnits} paperTest={course.paperTest} selectedId={paperTestSelected ? PAPER_TEST_CARD : selectedUnit?.sectionId ?? null} currentSectionId={currentSectionId} paperTestCurrent={paperTestCurrent} onSelect={selectItem} />
        <div className={styles.studyArea}>
          {!paperTestSelected && selectedUnit && <nav className={styles.mobileStepper} aria-label="Quick unit navigation">
            <button type="button" aria-label={`Previous unit${filteredUnits[selectedIndex - 1] ? `: ${filteredUnits[selectedIndex - 1].title}` : ""}`} disabled={selectedIndex <= 0} onClick={() => selectItem(filteredUnits[selectedIndex - 1].sectionId)}>←</button>
            <span>{selectedIndex + 1} / {filteredUnits.length} units</span>
            <button type="button" aria-label={`Next unit${filteredUnits[selectedIndex + 1] ? `: ${filteredUnits[selectedIndex + 1].title}` : ""}`} disabled={selectedIndex >= filteredUnits.length - 1} onClick={() => selectItem(filteredUnits[selectedIndex + 1].sectionId)}>→</button>
          </nav>}
          {paperTestSelected ? <PaperTestCard key="paper-test" state={course.paperTest} href={paperTestHref} recheckDue={recheckDue} panelRef={panelRef} />
            : selectedUnit ? <UnitPanel key={selectedUnit.sectionId} paperId={paperId} unit={selectedUnit} total={course.units.length} preview={selectedUnit.guideId ? previews[previewKey(paperId, selectedUnit)] : undefined} panelRef={panelRef} />
            : <section className={styles.emptyFilter} ref={panelRef} tabIndex={-1}><h2>No units here yet</h2><p>There are no units at this level in this paper.</p><button type="button" onClick={() => chooseFilter("all")}>Show all units</button></section>}
          {!paperTestSelected && selectedUnit && <nav className={styles.unitPager} aria-label="Move between units">
            <button type="button" disabled={selectedIndex <= 0} onClick={() => selectItem(filteredUnits[selectedIndex - 1].sectionId)}><span><span aria-hidden="true">←</span> Previous unit</span><strong>{filteredUnits[selectedIndex - 1]?.title ?? ""}</strong></button>
            <span>{selectedIndex + 1} of {filteredUnits.length}</span>
            <button type="button" disabled={selectedIndex >= filteredUnits.length - 1} onClick={() => selectItem(filteredUnits[selectedIndex + 1].sectionId)}><span>Next unit <span aria-hidden="true">→</span></span><strong>{filteredUnits[selectedIndex + 1]?.title ?? ""}</strong></button>
          </nav>}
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

function UnitNav({ units, paperTest, selectedId, currentSectionId, paperTestCurrent, onSelect }: { units: readonly CourseUnit[]; paperTest: PaperTestState; selectedId: string | null; currentSectionId: string | null; paperTestCurrent: boolean; onSelect: (item: string) => void }) {
  const pickerId = useId();
  // Applies on Enter or blur when arrowed through, not on each step (T0112, F147).
  const unitSelect = useCommittedSelect(selectedId ?? "", (value) => { if (value) onSelect(value); });
  const railRef = useRef<HTMLElement | null>(null);
  useEffect(() => { railRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" }); }, [selectedId]);
  return (
    <>
      <nav className={styles.sidebar} ref={railRef} aria-label="Units">
        <div className={styles.railHeading}><span>Contents</span><span>{units.length}</span></div>
        <ol>
          {units.map((unit) => (
            <li key={unit.sectionId}>
              <button type="button" title={unit.title} aria-label={`Unit ${unit.number}: ${unit.title}, ${MASTERY_LABELS[unit.mastery]}${unit.sectionId === currentSectionId ? ", up next" : ""}`} aria-current={unit.sectionId === selectedId ? "true" : undefined} onClick={() => onSelect(unit.sectionId)}>
                <span className={styles.unitNumber}>{String(unit.number).padStart(2, "0")}</span>
                <span className={styles.unitTitle}>{unit.title}</span>
                <span className={styles.railProgress}><MasteryBar mastery={unit.mastery} label={`Unit ${unit.number}: ${MASTERY_LABELS[unit.mastery]}${unit.sectionId === currentSectionId ? ", up next" : ""}`} /></span>
              </button>
            </li>
          ))}
          <li>
            <button type="button" aria-label={`Paper test, ${PAPER_TEST_LABELS[paperTest]}${paperTestCurrent ? ", up next" : ""}`} aria-current={selectedId === PAPER_TEST_CARD ? "true" : undefined} onClick={() => onSelect(PAPER_TEST_CARD)}>
              <span className={styles.unitNumber}>↗</span>
              <span className={styles.unitTitle}>Paper test</span>
              <span className={styles.railTestStatus} aria-label={`${PAPER_TEST_LABELS[paperTest]}${paperTestCurrent ? ", up next" : ""}`}>{paperTest === "not-started" ? "—" : "•"}</span>
            </button>
          </li>
        </ol>
      </nav>
      <div className={styles.picker}>
        <label htmlFor={pickerId}>Jump to a unit</label>
        <select id={pickerId} {...unitSelect}>
          <option value="" disabled>Choose a unit</option>
          {units.map((unit) => <option key={unit.sectionId} value={unit.sectionId}>Unit {unit.number}: {unit.title} ({MASTERY_LABELS[unit.mastery]})</option>)}
          <option value={PAPER_TEST_CARD}>Paper test ({PAPER_TEST_LABELS[paperTest]})</option>
        </select>
      </div>
    </>
  );
}

function UnitPanel({ paperId, unit, total, preview, panelRef }: { paperId: string; unit: CourseUnit; total: number; preview: UnitPreview | null | undefined; panelRef: Ref<HTMLElement> }) {
  const headingId = useId();
  const lessonDone = unit.lesson === "finished";
  const unitDone = lessonDone && unit.check.done;
  const part = lessonDone && !unit.check.done ? "check" : "lesson";
  return (
    <section className={styles.studyPanel} ref={panelRef} aria-labelledby={headingId} tabIndex={-1}>
      <div className={styles.panelMeta}>
        <span>Unit {String(unit.number).padStart(2, "0")} <span className={styles.metaDivider}>/ {String(total).padStart(2, "0")}</span></span>
        <span className={styles.masteryStatus} data-level={unit.mastery}><span aria-hidden="true" />{MASTERY_LABELS[unit.mastery]}</span>
      </div>
      <h2 id={headingId}>{unit.title}</h2>
      {!unit.guideId ? <div className={styles.unprepared}>
        <span className={styles.unpreparedMark} aria-hidden="true">{String(unit.number).padStart(2, "0")}</span>
        <div><h3>Begin with this section</h3><p>Start the unit to generate its background ideas, vocabulary, and a focus for reading the paper.</p></div>
      </div> : preview ? <div className={styles.lessonPreview}>
        <div className={styles.previewPair}>
          <section className={styles.previewSection} aria-label="Background preview">
            <div className={styles.previewHeading}><span>01</span><h3>Background</h3></div>
            {preview.background.length ? <ul>{preview.background.slice(0, 2).map((item, index) => <li key={`${item.label}:${index}`}><strong>{item.label}</strong>{unit.topicStatuses[index] && <span className={styles.topicStatus}> · {unit.topicStatuses[index]}</span>}{item.detail && <p>{item.detail}</p>}</li>)}</ul> : <p>No extra background needed</p>}
            {preview.background.length > 2 && <span className={styles.moreCount}>+{preview.background.length - 2} more ideas in the lesson</span>}
          </section>
          <section className={styles.previewSection} aria-label="Vocabulary preview">
            <div className={styles.previewHeading}><span>02</span><h3>Vocabulary</h3></div>
            {preview.vocabulary.length ? <ul>{preview.vocabulary.slice(0, 2).map((item, index) => <li key={`${item.label}:${index}`}><strong>{item.label}</strong>{item.detail && <p>{item.detail}</p>}</li>)}</ul> : <p>No key terms in this lesson</p>}
            {preview.vocabulary.length > 2 && <span className={styles.moreCount}>+{preview.vocabulary.length - 2} more terms in the lesson</span>}
          </section>
        </div>
        <section className={styles.paperEvidence} aria-label="Paper focus">
          <div className={styles.previewHeading}><span>03</span><h3>Paper focus</h3></div>
          <p>{preview.paper.focus}</p>
          <blockquote>{preview.paper.quote}</blockquote>
        </section>
      </div> : <p className={styles.previewStatus}>{preview === undefined ? "Loading saved lesson…" : "Saved lesson preview unavailable. Open the unit to read it."}</p>}
      <footer className={styles.panelFooter}>
        <Link className={styles.primaryAction} href={unitHref(paperId, unit.sectionId, { part: unit.guideId ? part : "lesson" })}>{!unit.guideId ? unit.check.graded ? "Continue unit" : "Start unit" : unitDone ? "Review unit" : "Continue unit"}<span aria-hidden="true">↗</span></Link>
        {unit.guideId && <span>{unit.check.graded} of {unit.check.total} paper answers graded</span>}
      </footer>
    </section>
  );
}

/** The Paper test's action for its state; every one opens the same route, where the synthesis or the re-check shows. */
function paperTestAction(state: PaperTestState, recheckDue: boolean): string {
  if (state === "not-started") return "Start";
  if (state === "in-progress") return "Continue";
  return state === "graded" && recheckDue ? "Re-check due" : "Open";
}

function PaperTestCard({ state, href, recheckDue, panelRef }: { state: PaperTestState; href: string | null; recheckDue: boolean; panelRef: Ref<HTMLElement> }) {
  const headingId = useId();
  return (
    <section className={styles.studyPanel} ref={panelRef} aria-labelledby={headingId} tabIndex={-1}>
      <div className={styles.panelMeta}><span>After the units</span><span className={styles.masteryStatus}>{PAPER_TEST_LABELS[state]}</span></div>
      <h2 id={headingId}>Paper test</h2>
      <div className={styles.unprepared}><span className={styles.unpreparedMark} aria-hidden="true">↗</span><div><h3>Put the paper together</h3><p>Explain its problem, approach, result, and one limitation in your own words. You can revisit your answers a few days later.</p></div></div>
      {href && <footer className={styles.panelFooter}><Link className={styles.primaryAction} href={href}>{paperTestAction(state, recheckDue)} paper test <span aria-hidden="true">↗</span></Link></footer>}
    </section>
  );
}
