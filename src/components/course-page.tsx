"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { COURSE_UNIT_FILTERS, filterCourseUnits, unitHasStarted, type Course, type CourseStep, type CourseUnit, type CourseUnitFilter, type Mastery, type PaperTestState } from "../lib/course";
import { previewFromGuide, type UnitPreview } from "../lib/course-preview";
import type { GuideArtifact } from "../lib/generation-cache";
import type { SavedPaperOrientation } from "../lib/paper-orientation";
import { paperSummaryHref, unitHref } from "../lib/workspace-routes";
import styles from "./course-page.module.css";
import { fetchSavedGuides } from "./fetch-saved-guides";
import hx from "./harness/harness.module.css";
import { ToolRow } from "./harness/turns";

export const MASTERY_LABELS: Record<Mastery, string> = { "not-started": "Not started", familiar: "Familiar", proficient: "Proficient", mastered: "Mastered" };
export const PAPER_TEST_LABELS: Record<PaperTestState, string> = { "not-started": "Not started", "in-progress": "In progress", graded: "Graded", "recheck-passed": "Re-check passed" };
const FILTER_LABELS: Record<CourseUnitFilter, string> = { all: "All units", "not-started": "Not started", started: "Started", familiar: "Familiar", proficient: "Proficient", mastered: "Mastered" };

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

/** "X of N units proficient or better". */
export function proficientLine(units: readonly Mastery[]): string {
  const proficient = units.filter((mastery) => mastery === "proficient" || mastery === "mastered").length;
  return `${proficient} of ${units.length} ${units.length === 1 ? "unit" : "units"} proficient or better`;
}

function previewKey(paperId: string, unit: CourseUnit): string {
  return `${paperId}:${unit.sectionId}:${unit.guideId}`;
}

/** A paper as a plan: one line per unit, checked off as you go, with the next step as the one filled button. */
export default function CoursePage({ paperId, title, detail, orientation, outlineReviewed, course, paperTestHref, recheckDue }: Props) {
  const headingId = useId();
  const filterId = useId();
  const [previews, setPreviews] = useState<Record<string, UnitPreview | null>>({});
  const [filter, setFilter] = useState<CourseUnitFilter>("all");
  // A due re-check comes before any other step.
  const upNext: UpNextStep | null = recheckDue ? { kind: "paper-recheck" } : course.upNext;
  const currentSectionId = upNext && (upNext.kind === "lesson" || upNext.kind === "check") ? upNext.sectionId : null;
  const paperTestCurrent = upNext?.kind === "paper-test" || upNext?.kind === "paper-recheck";
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(currentSectionId ? [currentSectionId] : []));
  const filteredUnits = filterCourseUnits(course.units, filter);
  useEffect(() => {
    const targets = course.units.filter((unit): unit is CourseUnit & { guideId: string } => unit.guideId !== null && !(previewKey(paperId, unit) in previews));
    if (targets.length === 0) return;
    const controller = new AbortController();
    // One request for every unit's saved guide (T0126); a unit whose guide is missing or fails shows no preview.
    const previewsFor = (guides: Map<string, GuideArtifact>) => Object.fromEntries(targets.map((unit): [string, UnitPreview | null] => {
      const guide = guides.get(unit.guideId);
      return [previewKey(paperId, unit), guide && guide.sectionId === unit.sectionId ? previewFromGuide(guide.content) : null];
    }));
    void fetchSavedGuides(paperId, targets.map((unit) => unit.guideId), controller.signal)
      .then(previewsFor, () => previewsFor(new Map()))
      .then((entries) => { if (!controller.signal.aborted) setPreviews((current) => ({ ...current, ...entries })); });
    return () => controller.abort();
  }, [paperId, course.units, previews]);
  const toggle = (sectionId: string) => setOpen((current) => {
    const next = new Set(current);
    if (!next.delete(sectionId)) next.add(sectionId);
    return next;
  });
  const firstUnit = course.units[0];
  const facts = [detail, orientation?.content.field, orientation?.content.difficulty].filter(Boolean).join(", ");

  return (
    <article className={styles.course} aria-labelledby={headingId}>
      <header className={styles.header}>
        <h1 id={headingId}>{title}</h1>
        {facts && <p className={styles.muted}>{facts}</p>}
      </header>
      <div>
        <ToolRow state="done" name="Plan paper" arg={`${course.units.length} ${course.units.length === 1 ? "unit" : "units"}`} result={proficientLine(course.summary.units)} />
      </div>
      <div className={hx.actions}>
        <UpNext paperId={paperId} step={upNext} units={course.units} paperTestHref={paperTestHref} />
        <Link className={hx.quiet} href={paperSummaryHref(paperId)}>Summary</Link>
        {!outlineReviewed && firstUnit && <Link className={hx.quiet} href={unitHref(paperId, firstUnit.sectionId)}>Review the sections first</Link>}
      </div>
      <section aria-labelledby={`${headingId}-plan`}>
        <div className={styles.planHead}>
          <h2 id={`${headingId}-plan`}>Plan</h2>
          <div className={styles.filter}><label className={hx.visuallyHidden} htmlFor={filterId}>Show</label><select id={filterId} value={filter} onChange={(event) => { const next = COURSE_UNIT_FILTERS.find((option) => option === event.currentTarget.value); if (next) setFilter(next); }}>
            {COURSE_UNIT_FILTERS.map((option) => <option key={option} value={option}>{FILTER_LABELS[option]} ({filterCourseUnits(course.units, option).length})</option>)}
          </select><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg></div>
        </div>
        <p role="status" className={hx.visuallyHidden}>{filter === "all" ? "" : `${filteredUnits.length} ${filteredUnits.length === 1 ? "unit" : "units"} shown`}</p>
        <ol className={styles.plan}>
          {filteredUnits.map((unit) => <UnitRow key={unit.sectionId} paperId={paperId} unit={unit} current={unit.sectionId === currentSectionId} open={open.has(unit.sectionId)} onToggle={() => toggle(unit.sectionId)} preview={unit.guideId ? previews[previewKey(paperId, unit)] : undefined} />)}
          {filteredUnits.length === 0 && <li className={styles.none}>No units at this level yet.</li>}
          <li className={styles.row} data-state={course.paperTest === "graded" || course.paperTest === "recheck-passed" ? recheckDue ? "current" : "done" : paperTestCurrent ? "current" : "todo"}>
            <Mark done={(course.paperTest === "graded" || course.paperTest === "recheck-passed") && !recheckDue} />
            {paperTestHref ? <Link className={styles.rowTitle} href={paperTestHref}>Paper test</Link> : <span className={styles.rowTitle}>Paper test</span>}
            <span className={styles.rowStatus}>{recheckDue ? "Re-check due" : PAPER_TEST_LABELS[course.paperTest]}</span>
            <p className={styles.rowNote}>Explain the paper’s problem, approach, result and one limitation in your own words.</p>
          </li>
        </ol>
      </section>
    </article>
  );
}

/** What the next step can be: a course step, or the delayed re-check once it is due. */
type UpNextStep = CourseStep | { kind: "paper-recheck" };

function UpNext({ paperId, step, units, paperTestHref }: { paperId: string; step: UpNextStep | null; units: readonly CourseUnit[]; paperTestHref: string | null }) {
  if (!step) return null;
  if (step.kind === "paper-test" || step.kind === "paper-recheck") {
    return paperTestHref ? <Link className={hx.next} href={paperTestHref}>{step.kind === "paper-recheck" ? "Take the paper re-check" : "Continue to the paper test"}</Link> : null;
  }
  const unit = units.find(({ sectionId }) => sectionId === step.sectionId);
  if (!unit) return null;
  return <Link className={hx.next} href={unitHref(paperId, unit.sectionId, { part: step.kind === "check" ? "check" : "lesson" })}><span className={styles.nextTitle}>{unitHasStarted(unit) ? "Continue" : "Start"} {unit.title}</span></Link>;
}

function Mark({ done }: { done: boolean }) {
  return <span className={hx.mark} aria-hidden="true">{done && <svg viewBox="0 0 12 12"><path d="m2.5 6.5 2.5 2.5 4.5-6" /></svg>}</span>;
}

/** One line of the plan. Its title opens the unit; the arrow shows what the prepared lesson holds. */
function UnitRow({ paperId, unit, current, open, onToggle, preview }: { paperId: string; unit: CourseUnit; current: boolean; open: boolean; onToggle: () => void; preview: UnitPreview | null | undefined }) {
  const detailId = useId();
  const done = unit.lesson === "finished" && unit.check.done;
  const part = unit.lesson === "finished" && !unit.check.done ? "check" : "lesson";
  return <li className={styles.row} data-state={done ? "done" : current ? "current" : "todo"}>
    <Mark done={done} />
    <Link className={styles.rowTitle} href={unitHref(paperId, unit.sectionId, { part })} aria-current={current ? "step" : undefined}>{unit.title}</Link>
    <span className={unit.mastery === "not-started" && unit.check.graded === 0 ? hx.visuallyHidden : styles.rowStatus} data-level={unit.mastery}>{MASTERY_LABELS[unit.mastery]}{unit.check.graded > 0 && !done ? `, ${unit.check.graded}/${unit.check.total}` : ""}</span>
    {unit.guideId && <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={open ? detailId : undefined} aria-label={`What is in ${unit.title}`} onClick={onToggle}>
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" /></svg>
    </button>}
    {unit.guideId && open && <div id={detailId} className={styles.preview}>
      {preview ? <>
        <p>{preview.paper.focus}</p>
        {preview.background.length > 0 && <p><strong>Background</strong> {preview.background.map(({ label }, index) => `${label}${unit.topicStatuses[index] ? ` (${unit.topicStatuses[index]})` : ""}`).join(", ")}</p>}
        {preview.vocabulary.length > 0 && <p><strong>Vocabulary</strong> {preview.vocabulary.map(({ label }) => label).join(", ")}</p>}
        <blockquote>{preview.paper.quote}</blockquote>
      </> : <p>{preview === undefined ? "Loading the saved lesson…" : "The saved lesson’s preview isn’t available. Open the unit to read it."}</p>}
    </div>}
  </li>;
}
