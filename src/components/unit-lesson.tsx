"use client";

import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { recordBackgroundChoice, type BackgroundTopic, type BeginnerChoice, type BeginnerLesson, type BeginnerProgress } from "../lib/beginner-lesson";
import type { SelectedSection } from "../lib/questions";
import { ContentFlag } from "./content-flag";
import hx from "./harness/harness.module.css";
import { ToolRow, UserTurn } from "./harness/turns";
import LessonFigures from "./lesson-figures";
import styles from "./unit-lesson.module.css";
import PassageText from "./passage-text";
import type { ThreadPart } from "./reader-questions";

export const UNIT_STEPS = ["background", "vocabulary", "reading", "apply", "feedback"] as const;
export type UnitStep = (typeof UNIT_STEPS)[number];
const STEP_LABELS: Record<UnitStep, string> = { background: "Background", vocabulary: "Vocabulary", reading: "Read the paper", apply: "Answer", feedback: "Feedback" };

/** The unit's steps as an agent's to-do list, kept above the composer. Choosing one scrolls to it or opens it. */
export function UnitPlan({ step, onSelect, disabled }: { step: UnitStep; onSelect: (step: UnitStep) => void; disabled?: boolean }) {
  const current = UNIT_STEPS.indexOf(step);
  const strip = useRef<HTMLElement>(null);
  // On a narrow screen the strip scrolls sideways; keep the current step in it.
  useEffect(() => {
    const item = strip.current?.querySelector<HTMLElement>("[data-state=current]");
    if (strip.current && item) strip.current.scrollLeft = item.offsetLeft - (strip.current.clientWidth - item.offsetWidth) / 2;
  }, [current]);
  return <nav ref={strip} className={hx.plan} aria-label="Unit plan">
    <ol>{UNIT_STEPS.map((item, index) => {
      const state = index < current ? "done" : index === current ? "current" : "todo";
      return <li key={item} data-state={state}>
        <button type="button" title={STEP_LABELS[item]} disabled={disabled} aria-current={state === "current" ? "step" : undefined} onClick={() => onSelect(item)}>
          <span className={hx.mark} aria-hidden="true">{state === "done" && <svg viewBox="0 0 12 12"><path d="m2.5 6.5 2.5 2.5 4.5-6" /></svg>}</span>
          <span className={hx.planLabel}>{STEP_LABELS[item]}</span>{state === "done" && <span className={hx.visuallyHidden}>, done</span>}
        </button>
      </li>;
    })}</ol>
  </nav>;
}

/** A multiple-choice check, laid out as numbered options the way an agent asks you to pick one. */
function TopicCheck({ question, answer, onAnswer, label }: { question: BeginnerChoice; answer: number | null; onAnswer: (selection: number) => void; label: string }) {
  const name = useId();
  const [selection, setSelection] = useState<number | null>(null);
  const [warning, setWarning] = useState(false);
  return <div className={styles.check}>
    <fieldset disabled={answer !== null}>
      <legend><span className={styles.checkLabel}>{label}</span><PassageText text={question.question} /></legend>
      {question.options.map((option, index) => <label key={index} data-result={answer === null ? undefined : index === question.correctIndex ? "correct" : index === answer ? "chosen" : undefined}>
        <input type="radio" name={name} checked={(answer ?? selection) === index} onChange={() => { setSelection(index); setWarning(false); }} />
        <span className={styles.optionNumber} aria-hidden="true">{index + 1}</span>
        <span><PassageText text={option.text} />{answer !== null && <small><PassageText text={option.explanation} /></small>}</span>
      </label>)}
    </fieldset>
    {warning && <p role="alert" className={styles.warning}>Choose an answer first.</p>}
    {answer === null && <button className={hx.quiet} type="button" onClick={() => selection === null ? setWarning(true) : onAnswer(selection)}>Check answer</button>}
    <p role="status" className={answer === null ? hx.visuallyHidden : styles.result}>{answer === null ? "" : answer === question.correctIndex ? "Correct." : "Not quite. This idea is worth a closer look."}</p>
  </div>;
}

/** True once a topic needs nothing more: known already, or taught and practised. */
function topicHandled(progress: BeginnerProgress, index: number): boolean {
  const attempt = progress.backgroundAttempts?.[index];
  return attempt?.precheckCorrect === true || (attempt?.aftercheckCorrect ?? null) !== null;
}

function Topic({ topic, index, progress, onChange }: { topic: BackgroundTopic; index: number; progress: BeginnerProgress; onChange: (update: (current: BeginnerProgress) => BeginnerProgress) => void }) {
  const attempt = progress.backgroundAttempts?.[index];
  return <article className={styles.topic}>
    <h3>{topic.title}</h3>
    <div className={styles.quoted}>
      <p className={styles.sourceLabel}>Why this paper needs it</p>
      <blockquote><PassageText text={topic.neededFor} /></blockquote>
    </div>
    <TopicCheck question={topic.precheck} answer={attempt?.precheck ?? null} label="Do you know this already?" onAnswer={(selection) => onChange((current) => recordBackgroundChoice(current, topic, index, "precheck", selection))} />
    {attempt?.precheckCorrect === false && <>
      <p><PassageText text={topic.explanation} /></p>
      <p><strong>Example.</strong> <PassageText text={topic.example} /></p>
      <p><strong>In this paper.</strong> <PassageText text={topic.paperConnection} /></p>
      <p className={styles.sourceLabel}>The explanation is general background, not a finding of this paper.</p>
      <TopicCheck question={topic.aftercheck} answer={attempt.aftercheck} label="Try it again" onAnswer={(selection) => onChange((current) => recordBackgroundChoice(current, topic, index, "aftercheck", selection))} />
    </>}
  </article>;
}

function countOf(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

type Props = {
  lesson: BeginnerLesson; section: SelectedSection; progress: BeginnerProgress;
  /** The furthest step reached; everything up to it stays in the thread. */
  reached: UnitStep;
  onChange: (update: (current: BeginnerProgress) => BeginnerProgress) => void;
  passageInPane: boolean; onOpenPassage: () => void;
  passageRef: RefObject<HTMLDivElement | null>; flagSourceId: string;
  /** Shown first, above the lesson: what was opened and prepared. */
  opening: ReactNode;
};

/** The lesson as parts of the unit's thread, one per step reached so far. */
export function unitLessonParts({ lesson, section, progress, reached, onChange, passageInPane, onOpenPassage, passageRef, flagSourceId, opening }: Props): ThreadPart[] {
  if (!lesson.suitable) return [{ place: "background", content: <div className={`${hx.agentTurn} ${styles.lesson}`}>
    {opening}
    <p>There is nothing to practise in this section. <PassageText text={lesson.reason} /></p>
    <div ref={passageRef} className={styles.passage} tabIndex={0} role="region" aria-label={`Passage: ${section.title}`}><PassageText text={section.content} /></div>
  </div> }];
  const last = UNIT_STEPS.indexOf(reached);
  const topics = lesson.backgroundTopics ?? [];
  // Topics arrive one at a time: the next one shows once the one before it is known or practised.
  const open = topics.findIndex((_, index) => !topicHandled(progress, index));
  const shown = open === -1 ? topics : topics.slice(0, open + 1);
  const terms = [...lesson.essentialTerms, ...lesson.moreTerms];
  const parts: ThreadPart[] = [{ place: "background", content: <div className={`${hx.agentTurn} ${styles.lesson}`}>
    {opening}
    <p>{topics.length ? `Before you read “${section.title}”, check ${topics.length === 1 ? "one idea" : `${topics.length} ideas`} it builds on. If you know one already, a quick check skips its explanation.` : `“${section.title}” needs no extra background, so you can go straight to its vocabulary.`}</p>
    {shown.map((topic, index) => <Topic key={`${topic.title}:${index}`} topic={topic} index={index} progress={progress} onChange={onChange} />)}
  </div> }];
  if (last >= 1) parts.push({ place: "vocabulary", content: <>
    <UserTurn>Continue to vocabulary</UserTurn>
    <div className={`${hx.agentTurn} ${styles.lesson}`}>
      <ToolRow state="done" name="Look up terms" arg={section.title} result={terms.length ? `${countOf(terms.length, "word")} you will meet` : "No special terms needed"} />
      {terms.length > 0 && <p>These are the words the section uses, in plain language. The definitions are general background.</p>}
      {terms.length > 0 && <dl className={styles.terms}>{terms.map((term, index) => <div key={term.term} className={styles.term}>
        <dt><PassageText text={term.term} /></dt>
        <dd>
          <p><PassageText text={term.definition} /></p>
          {term.example && <p className={styles.example}><PassageText text={term.example} /></p>}
          <details><summary>Where it appears in the paper</summary><blockquote><PassageText text={term.sourceEvidence} /></blockquote></details>
          <ContentFlag itemKind="lesson_term" sourceId={flagSourceId} itemIndex={index} label="word explanation" />
        </dd>
      </div>)}</dl>}
    </div>
  </> });
  if (last >= 2) parts.push({ place: "reading", content: <>
    <UserTurn>Continue to the paper</UserTurn>
    <div className={`${hx.agentTurn} ${styles.lesson}`}>
      <ToolRow state="done" name="Open passage" arg={section.title} result={passageInPane ? "Showing in the side panel" : "Showing below"} />
      <p>Now read the section itself, and look for how those ideas and words are used. This is its main idea:</p>
      <p className={styles.mainIdea}><PassageText text={lesson.mainIdea} /></p>
      {lesson.figures && <LessonFigures figures={lesson.figures} />}
      {!passageInPane && <>
        <div ref={passageRef} tabIndex={0} role="region" aria-label={`Passage: ${section.title}`} className={styles.passage}><PassageText text={section.content} /></div>
        <button type="button" className={hx.link} onClick={onOpenPassage}>Open the passage in the side panel</button>
      </>}
      <p className={styles.sourceLabel}>Highlight any words in the passage to ask about them.</p>
    </div>
  </> });
  return parts;
}

/** What the lesson holds, for the "Prepare lesson" tool call. */
export function lessonContents(lesson: BeginnerLesson): string {
  if (!lesson.suitable) return "Nothing to practise here";
  return `${countOf(lesson.backgroundTopics?.length ?? 0, "idea")}, ${countOf(lesson.essentialTerms.length + lesson.moreTerms.length, "word")}, 1 passage`;
}
