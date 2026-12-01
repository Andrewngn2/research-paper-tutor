"use client";

import { useId, useState, type ReactNode, type RefObject } from "react";
import { backgroundHandled, recordBackgroundChoice, type BackgroundTopic, type BeginnerChoice, type BeginnerLesson, type BeginnerProgress } from "../lib/beginner-lesson";
import type { SelectedSection } from "../lib/questions";
import { ContentFlag } from "./content-flag";
import LessonFigures from "./lesson-figures";
import styles from "./unit-lesson.module.css";
import PassageText from "./passage-text";

export const UNIT_STEPS = ["background", "vocabulary", "reading", "apply", "feedback"] as const;
const STEP_LABELS = ["Background", "Vocabulary", "Paper", "Apply", "Feedback"] as const;
type UnitStep = (typeof UNIT_STEPS)[number];

export function UnitFlowProgress({ step, onSelect }: { step: UnitStep; onSelect: (step: UnitStep) => void }) {
  return <nav className={styles.progress} aria-label="Unit learning steps">
    <ol>{UNIT_STEPS.map((item, index) => <li key={item} data-current={step === item || undefined}>
      <button type="button" aria-current={step === item ? "step" : undefined} onClick={() => onSelect(item)}>
        <span className={styles.stepNumber}>{String(index + 1).padStart(2, "0")}</span><span>{STEP_LABELS[index]}</span>
      </button>
    </li>)}</ol>
  </nav>;
}

function TopicCheck({ question, answer, onAnswer, label }: { question: BeginnerChoice; answer: number | null; onAnswer: (selection: number) => void; label: string }) {
  const name = useId();
  const [selection, setSelection] = useState<number | null>(null);
  const [warning, setWarning] = useState(false);
  return <div className={styles.check}>
    <fieldset disabled={answer !== null}>
      <legend>{label}: <PassageText text={question.question} /></legend>
      {question.options.map((option, index) => <label key={index} data-result={answer === null ? undefined : index === question.correctIndex ? "correct" : index === answer ? "chosen" : undefined}>
        <input type="radio" name={name} checked={(answer ?? selection) === index} onChange={() => { setSelection(index); setWarning(false); }} />
        <span><PassageText text={option.text} />{answer !== null && <small><PassageText text={option.explanation} /></small>}</span>
      </label>)}
    </fieldset>
    {warning && <p role="alert" className={styles.warning}>Choose an answer first.</p>}
    {answer === null ? <button className={styles.primary} type="button" onClick={() => selection === null ? setWarning(true) : onAnswer(selection)}>Check answer</button>
      : <p role="status" className={styles.result}>{answer === question.correctIndex ? "Correct. You can move on." : "This idea is worth a closer look."}</p>}
  </div>;
}

function Topic({ topic, index, progress, onChange }: { topic: BackgroundTopic; index: number; progress: BeginnerProgress; onChange: (update: (current: BeginnerProgress) => BeginnerProgress) => void }) {
  const attempt = progress.backgroundAttempts?.[index];
  const known = attempt?.precheckCorrect === true;
  const taught = attempt?.aftercheckCorrect !== null && attempt?.aftercheckCorrect !== undefined;
  return <article className={styles.topic}>
    <div className={styles.topicHead}><h3>{topic.title}</h3><span>{known ? "Known · passed check" : taught ? "Practiced" : `Idea ${index + 1}`}</span></div>
    <p className={styles.sourceLabel}>Why this paper needs it</p>
    <blockquote><PassageText text={topic.neededFor} /></blockquote>
    {!known && <TopicCheck question={topic.precheck} answer={attempt?.precheck ?? null} label="Quick check" onAnswer={(selection) => onChange((current) => recordBackgroundChoice(current, topic, index, "precheck", selection))} />}
    {attempt?.precheckCorrect === false && <div className={styles.teaching}>
      <p className={styles.sourceLabel}>General background · not a finding of this paper</p>
      <p><PassageText text={topic.explanation} /></p>
      <p><strong>Example.</strong> <PassageText text={topic.example} /></p>
      <p><strong>In this paper.</strong> <PassageText text={topic.paperConnection} /></p>
      <TopicCheck question={topic.aftercheck} answer={attempt.aftercheck} label="Try it again" onAnswer={(selection) => onChange((current) => recordBackgroundChoice(current, topic, index, "aftercheck", selection))} />
    </div>}
  </article>;
}

type Props = {
  lesson: BeginnerLesson; section: SelectedSection; progress: BeginnerProgress;
  onChange: (update: (current: BeginnerProgress) => BeginnerProgress) => void;
  onApply: (finishedReading: boolean) => void; onContinue: () => void; passageInPane: boolean;
  passageRef?: RefObject<HTMLDivElement | null>; passageExtras?: ReactNode; flagSourceId?: string;
};

export default function UnitLesson({ lesson, section, progress, onChange, onApply, onContinue, passageInPane, passageRef, passageExtras, flagSourceId }: Props) {
  const step = progress.unitStep === "vocabulary" || progress.unitStep === "reading" ? progress.unitStep : "background";
  const topics = lesson.backgroundTopics ?? [];
  const setStep = (next: "background" | "vocabulary" | "reading") => onChange((current) => ({ ...current, unitStep: next }));
  const selectStep = (next: UnitStep) => next === "apply" || next === "feedback" ? onApply(false) : setStep(next);
  if (!lesson.suitable) return <section className={styles.unit}><div className={styles.card}><h2>Nothing to practice in this section</h2><p><PassageText text={lesson.reason} /></p><div className={styles.passage}><PassageText text={section.content} /></div><button className={styles.primary} type="button" onClick={onContinue}>Choose another section</button></div></section>;
  return <section className={styles.unit} aria-label={`Unit lesson for ${section.title}`}>
    <UnitFlowProgress step={step} onSelect={selectStep} />
    {step === "background" && <div className={styles.card}>
      <div className={styles.intro}><p className={styles.eyebrow}>01 / BACKGROUND</p><h2>Get the ideas this section builds on.</h2><p>These are general ideas that help you read the paper. Pass a quick check to skip an explanation you already know.</p></div>
      {topics.length ? topics.map((topic, index) => <Topic key={`${topic.title}:${index}`} topic={topic} index={index} progress={progress} onChange={onChange} />) : <p>This section needs no extra background before you read it.</p>}
      {!backgroundHandled(progress) && <p className={styles.note}>You can continue now and return to unfinished ideas later.</p>}
      <button className={styles.primary} type="button" onClick={() => setStep("vocabulary")}>Continue to vocabulary →</button>
    </div>}
    {step === "vocabulary" && <div className={styles.card}>
      <div className={styles.intro}><p className={styles.eyebrow}>02 / VOCABULARY</p><h2>Words you will meet in the paper.</h2><p>Plain meanings for the words used here. These definitions are general background.</p></div>
      {lesson.essentialTerms.length === 0 && <p>No special terms are needed for this section.</p>}
      {[...lesson.essentialTerms, ...lesson.moreTerms].map((term, index) => <article key={term.term} className={styles.term}>
        <h3><PassageText text={term.term} /></h3><p><PassageText text={term.definition} /></p>{term.example && <p><strong>Example.</strong> <PassageText text={term.example} /></p>}
        <details><summary>Where it appears in the paper</summary><blockquote><PassageText text={term.sourceEvidence} /></blockquote></details>
        {flagSourceId && <ContentFlag itemKind="lesson_term" sourceId={flagSourceId} itemIndex={index} label="word explanation" />}
      </article>)}
      <button className={styles.primary} type="button" onClick={() => setStep("reading")}>Continue to paper →</button>
    </div>}
    {step === "reading" && <div className={styles.card}>
      <div className={styles.intro}><p className={styles.eyebrow}>03 / PAPER</p><h2>Read the section itself.</h2><p>Look for how the ideas and words you just learned are used in this passage.</p></div>
      <blockquote className={styles.mainIdea}><PassageText text={lesson.mainIdea} /></blockquote>
      {lesson.figures && <LessonFigures figures={lesson.figures} />}
      {passageInPane ? <p className={styles.note}>The passage is open beside this lesson.</p> : <><div ref={passageRef} tabIndex={0} aria-label={`Passage: ${section.title}`} className={styles.passage}><PassageText text={section.content} /></div>{passageExtras}</>}
      <button className={styles.primary} type="button" onClick={() => onApply(true)}>Apply what you read →</button>
    </div>}
  </section>;
}
