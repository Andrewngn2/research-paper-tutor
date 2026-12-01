"use client";

import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { AnswerGradeSchema } from "../lib/grading";
import { finishLesson, recordChoice, requestLessonHelp, choiceOutcome, explainedIndependently, isHelpRequest, type BeginnerChoice, type BeginnerLesson as Lesson, type BeginnerProgress } from "../lib/beginner-lesson";
import type { SelectedSection } from "../lib/questions";
import { lessonChoiceLabel } from "../lib/reader-questions";
import { notifyAiUsageChanged } from "../lib/usage-events";
import { ContentFlag } from "./content-flag";
import { readApiResponse } from "./use-paper-workspace";
import styles from "./beginner-lesson.module.css";
import UnitLesson from "./unit-lesson";
import PassageText from "./passage-text";

const STEPS: { key: BeginnerProgress["step"]; label: string }[] = [
  { key: "vocabulary", label: "Words" },
  { key: "reading", label: "Read" },
  { key: "practice", label: "Check" },
  { key: "recap", label: "Recap" },
];

type Attempt = BeginnerProgress["attempts"][number];
type Tone = "success" | "help" | "review" | "muted";
const resolved = (attempt: Attempt) => attempt.selection !== null || attempt.review;

function outcomeTone(question: BeginnerChoice, attempt: Attempt): Tone {
  if (attempt.assisted) return "help";
  if (attempt.selection === null) return attempt.review ? "review" : "muted";
  return attempt.selection === question.correctIndex ? "success" : "review";
}

function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={styles.chip} data-tone={tone}>{children}</span>;
}

function Evidence({ quote, label = "Show where the paper says this" }: { quote: string; label?: string }) {
  return <details className={styles.evidence}><summary>{label}</summary><blockquote><PassageText text={quote} /></blockquote></details>;
}

function Check({ question, answer, onSubmit, children }: { question: BeginnerChoice; answer: number | null; onSubmit: (selection: number) => void; children?: ReactNode }) {
  const id = useId();
  const [selected, setSelected] = useState<number | null>(null);
  const [warning, setWarning] = useState(false);
  const shown = answer ?? selected;
  function optionState(index: number) {
    if (answer === null) return shown === index ? "selected" : "idle";
    if (index === question.correctIndex) return "supported";
    return index === answer ? "chosen" : "other";
  }
  return <div className={styles.check}>
    <fieldset disabled={answer !== null}>
      <legend className={styles.question}><PassageText text={question.question} /></legend>
      <div className={styles.options}>
        {question.options.map((option, index) => <label key={index} className={styles.option} data-state={optionState(index)}>
          <input type="radio" name={id} checked={shown === index} onChange={() => { setSelected(index); setWarning(false); }} />
          <span className={styles.optionBody}>
            <span><PassageText text={option.text} /></span>
            {answer !== null && <>
              <span className={styles.optionTag}>{index === question.correctIndex ? "Supported by the passage" : index === answer ? "Your choice · not supported" : "Not supported"}</span>
              <span className={styles.optionExplanation}><PassageText text={option.explanation} /></span>
            </>}
          </span>
        </label>)}
      </div>
    </fieldset>
    {answer !== null && <div role="status" className={styles.feedbackLead}>
      <p>{answer === question.correctIndex ? "That fits the passage." : "Not quite. Here’s how each choice compares with the passage."}</p>
      <Evidence quote={question.sourceEvidence} />
    </div>}
    {warning && <p className={styles.inlineWarning} role="alert">Choose an answer first.</p>}
    <div className={styles.actions}>
      <div className={styles.quietActions}>{children}</div>
      {answer === null && <button type="button" className={styles.primary} onClick={() => { if (selected === null) setWarning(true); else onSubmit(selected); }}>Check answer</button>}
    </div>
  </div>;
}

type Props = { lesson: Lesson; section: SelectedSection; progress: BeginnerProgress; onChange: (update: (current: BeginnerProgress) => BeginnerProgress) => void; onContinue: () => void; onApply: (finishedReading: boolean) => void; hasNext: boolean; onFinish: () => Promise<void>;
  /** True when the passage is already shown in the side-by-side pane, so the lesson does not repeat it. */
  passageInPane: boolean;
  /** Attached to the Read step's passage, so highlighted text there can be asked about. */
  passageRef?: RefObject<HTMLDivElement | null>;
  /** Rendered directly under the Read step's passage. */
  passageExtras?: ReactNode;
  /** Rendered inside a practice question's card after a wrong choice. Never changes the outcome. */
  renderFollowUp?: (context: { kind: "lesson-choice"; label: string }) => ReactNode;
  /** The lesson's saved generation version ID. With it, each term and practice question can be flagged as wrong or confusing. */
  flagSourceId?: string };
export default function BeginnerLesson({ lesson, section, progress, onChange, onContinue, onApply, hasNext, onFinish, passageInPane, passageRef, passageExtras, renderFollowUp, flagSourceId }: Props) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  // Which practice card is on screen (0, 1, or the optional writing card). View state only; never saved.
  const [page, setPage] = useState<0 | 1 | 2>(() => !resolved(progress.attempts[0]) ? 0 : !resolved(progress.attempts[1]) ? 1 : 2);
  const helpRef = useRef<HTMLElement>(null);
  const helpOpen = progress.helpOpen && Boolean(lesson.help);
  // Bring help into view only when it opens during this visit, not when saved progress reopens it.
  const helpWasOpen = useRef(helpOpen);
  useEffect(() => {
    const opened = helpOpen && !helpWasOpen.current;
    helpWasOpen.current = helpOpen;
    if (!opened || !helpRef.current) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    helpRef.current.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
    helpRef.current.focus({ preventScroll: true });
  }, [helpOpen]);

  const help = () => onChange(requestLessonHelp);
  const setStep = (step: BeginnerProgress["step"]) => onChange((p) => ({ ...p, step }));
  const updateAttempt = (index: number, selection: number | null) => onChange((current) => recordChoice(current, lesson, index, selection));
  const ready = progress.attempts.every(resolved);
  const firstOpen: 0 | 1 | 2 = !resolved(progress.attempts[0]) ? 0 : !resolved(progress.attempts[1]) ? 1 : 2;
  // Never show a card the saved progress can't reach yet (for example after progress is reset elsewhere).
  const shownPage = (page === 2 && !ready) || (page === 1 && !resolved(progress.attempts[0])) ? firstOpen : page;
  // Keep the fallback once chosen, so answering a question shows its feedback instead of jumping ahead.
  if (shownPage !== page) setPage(shownPage);

  async function submitWriting() {
    if (isHelpRequest(progress.writing)) { help(); return; }
    if (!lesson.writing || !progress.writing.trim() || busy) return;
    setBusy(true); setError(null);
    const answer = progress.writing.trim();
    const assisted = progress.helpUsed;
    try {
      const result = await readApiResponse(await fetch("/api/grade", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: lesson.writing.question, gradingRubric: lesson.writing.rubric, sourceSection: section, answer }),
      }));
      const grade = AnswerGradeSchema.parse(result);
      if (grade.maxScore !== lesson.writing.rubric.length) throw new Error("Feedback could not be read. Retry or skip writing.");
      onChange((current) => ({ ...current, submittedWriting: answer, writingAssisted: assisted, writingGrade: grade, writingReview: grade.score < grade.maxScore || grade.misconceptions.length > 0 }));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Feedback is unavailable. Retry or skip writing."); }
    finally { notifyAiUsageChanged(); setBusy(false); }
  }

  const helpLink = (label = "Need a simpler explanation?") => lesson.help ? <button type="button" className={styles.quiet} aria-expanded={helpOpen} aria-controls={`${id}-help`} onClick={help}>{label}</button> : null;
  const passageElement = (ref?: RefObject<HTMLDivElement | null>) => <div ref={ref} className={styles.passage} tabIndex={0} aria-label={`Passage: ${section.title}`}><PassageText text={section.content} /></div>;
  const passage = passageElement();

  if (lesson.version === 2) return <UnitLesson lesson={lesson} section={section} progress={progress} onChange={onChange} onApply={onApply} onContinue={onContinue} passageInPane={passageInPane} passageRef={passageRef} passageExtras={passageExtras} flagSourceId={flagSourceId} />;

  if (!lesson.suitable) {
    return <section className={styles.lesson} aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`} className={styles.visuallyHidden}>Lesson for {section.title}</h3>
      <div className={styles.card}>
        <h4 className={styles.stepTitle}>Nothing to practice in this section</h4>
        <p className={styles.lead}><PassageText text={lesson.reason} /></p>
        <p className={styles.note}>You can still read it. There’s no quiz here.</p>
        {passage}
        <div className={styles.actions}><span /><button type="button" className={styles.primary} onClick={onContinue}>{hasNext ? "Go to the next section" : "Choose another section"}</button></div>
      </div>
    </section>;
  }

  const current = STEPS.findIndex(({ key }) => key === progress.step);
  // Flags number terms across both lists: essential terms first, then the extra terms (`offset`).
  const termList = (terms: Lesson["essentialTerms"], withEvidence: boolean, offset = 0) => <ul className={styles.terms}>{terms.map((term, index) => <li key={term.term} className={styles.term}>
    <p className={styles.termName}><PassageText text={term.term} /></p>
    <p><PassageText text={term.definition} /></p>
    {term.example && <p className={styles.example}><span>Example</span><PassageText text={term.example} /></p>}
    {withEvidence && <Evidence quote={term.sourceEvidence} label="Where it appears" />}
    {withEvidence && flagSourceId && <div><ContentFlag itemKind="lesson_term" sourceId={flagSourceId} itemIndex={offset + index} label="word explanation" /></div>}
  </li>)}</ul>;

  return <section className={styles.lesson} aria-labelledby={`${id}-heading`}>
    <h3 id={`${id}-heading`} className={styles.visuallyHidden}>Lesson for {section.title}</h3>
    <div className={styles.top}>
      <ol className={styles.steps} aria-label="Lesson steps">
        {STEPS.map(({ key, label }, index) => {
          const state = index < current ? "done" : index === current ? "current" : "upcoming";
          return <li key={key} data-state={state} aria-current={state === "current" ? "step" : undefined}>
            {state === "done"
              ? <button type="button" onClick={() => setStep(key)}><span className={styles.bar} /><span className={styles.stepLabel}><span aria-hidden="true">✓</span> {label}<span className={styles.visuallyHidden}> (completed, go back)</span></span></button>
              : <span className={styles.stepStatic}><span className={styles.bar} /><span className={styles.stepLabel}>{label}</span></span>}
          </li>;
        })}
      </ol>
      <p className={styles.duration}>About 5–10 minutes</p>
    </div>

    {helpOpen && lesson.help && <aside id={`${id}-help`} ref={helpRef} tabIndex={-1} className={styles.help} aria-labelledby={`${id}-help-heading`}>
      <div className={styles.helpHeader}>
        <h4 id={`${id}-help-heading`}>A simpler way in</h4>
        <button type="button" className={styles.close} aria-label="Close help" onClick={() => onChange((p) => ({ ...p, helpOpen: false }))}>×</button>
      </div>
      <p className={styles.note}>General background to help you get started. It isn’t a finding from the paper.</p>
      <p><PassageText text={lesson.help.background} /></p>
      <p><strong>Example.</strong> <PassageText text={lesson.help.example} /></p>
      <p className={styles.note}><strong>Where the example falls short.</strong> <PassageText text={lesson.help.limits} /></p>
      <blockquote className={styles.quote}><PassageText text={lesson.help.check.sourceEvidence} /></blockquote>
      <p className={styles.helpCheckLabel}>Try an easier question. This is practice with help, not a test.</p>
      <Check question={lesson.help.check} answer={progress.helpSelection} onSubmit={(selection) => onChange((p) => ({ ...p, helpSelection: selection }))} />
      <div className={styles.helpReturn}>
        <button type="button" className={styles.secondary} onClick={() => onChange((p) => ({ ...p, helpOpen: false, step: "reading" }))}>Back to the passage</button>
        <button type="button" className={styles.secondary} onClick={() => onChange((p) => ({ ...p, helpOpen: false, step: "practice" }))}>Back to the questions</button>
      </div>
    </aside>}

    {progress.step === "vocabulary" && <div className={styles.card}>
      <h4 className={styles.stepTitle}>Words to know first</h4>
      <p className={styles.lead}>Plain meanings for the words that matter most in this passage. They’re general background, not findings from the paper.</p>
      {lesson.essentialTerms.length ? termList(lesson.essentialTerms, true) : <p className={styles.note}>This passage doesn’t need any special vocabulary.</p>}
      {lesson.moreTerms.length > 0 && <details className={styles.more}><summary>More words in this section ({lesson.moreTerms.length})</summary>{termList(lesson.moreTerms, true, lesson.essentialTerms.length)}</details>}
      <div className={styles.actions}><div className={styles.quietActions}>{helpLink()}</div><button type="button" className={styles.primary} onClick={() => setStep("reading")}>Read the passage</button></div>
    </div>}

    {progress.step === "reading" && <div className={styles.card}>
      <h4 className={styles.stepTitle}>Read the passage</h4>
      <p className={styles.lead}>Take your time. The words you just learned are below if you need them.</p>
      {passageInPane ? <p className={styles.note}>The passage is open on the left.</p> : <>{passageElement(passageRef)}{passageExtras}</>}
      {lesson.essentialTerms.length > 0 && <details className={styles.more}><summary>Key words</summary>{termList(lesson.essentialTerms, false)}</details>}
      <div className={styles.actions}><div className={styles.quietActions}>{helpLink()}</div><button type="button" className={styles.primary} onClick={() => setStep("practice")}>Answer two questions</button></div>
    </div>}

    {progress.step === "practice" && <>
      <div className={styles.pager} role="group" aria-label="Questions">
        {lesson.questions.map((question, index) => {
          const reachable = index === 0 || resolved(progress.attempts[0]);
          return <button key={index} type="button" aria-pressed={shownPage === index} disabled={!reachable} onClick={() => setPage(index === 0 ? 0 : 1)}>
            Question {index + 1}{resolved(progress.attempts[index]) && <span aria-hidden="true"> ✓</span>}
          </button>;
        })}
        {lesson.writing && <button type="button" aria-pressed={shownPage === 2} disabled={!ready} onClick={() => setPage(2)}>Your words <span className={styles.optional}>optional</span></button>}
      </div>

      {shownPage < 2 && (() => {
        const index = shownPage;
        const question = lesson.questions[index];
        const attempt = progress.attempts[index];
        return <div className={styles.card} key={index}>
          <Check question={question} answer={attempt.selection} onSubmit={(selection) => updateAttempt(index, selection)}>
            {flagSourceId && <ContentFlag itemKind="lesson_question" sourceId={flagSourceId} itemIndex={index} label="question" />}
            {!resolved(attempt) && <>{helpLink("Not sure? Get a simpler explanation")}<button type="button" className={styles.quiet} onClick={() => updateAttempt(index, null)}>Skip for now</button></>}
            {resolved(attempt) && <>
              <Chip tone={outcomeTone(question, attempt)}>{choiceOutcome(question, attempt)}</Chip>
              {attempt.review && <Chip tone="review">Marked for review</Chip>}
              {attempt.selection !== null && attempt.selection !== question.correctIndex && helpLink("Try a smaller step with help")}
            </>}
          </Check>
          {renderFollowUp && attempt.selection !== null && attempt.selection !== question.correctIndex
            && renderFollowUp({ kind: "lesson-choice", label: lessonChoiceLabel(question.question, question.options[attempt.selection].text) })}
          {resolved(attempt) && <div className={styles.actions}>
            <p className={styles.note}>A single choice doesn’t show full understanding.</p>
            {index === 0
              ? <button type="button" className={styles.primary} onClick={() => setPage(1)}>Next question</button>
              : lesson.writing
                ? <button type="button" className={styles.primary} onClick={() => setPage(2)}>Continue</button>
                : <button type="button" className={styles.primary} onClick={() => onChange(finishLesson)}>See your recap</button>}
          </div>}
        </div>;
      })()}

      {shownPage === 2 && ready && lesson.writing && <div className={styles.card}>
        <p className={styles.kicker}>Optional</p>
        <h4 className={styles.stepTitle}>Put it in your own words</h4>
        <p className={styles.lead}><PassageText text={lesson.writing.question} /> One sentence is enough.</p>
        <label htmlFor={`${id}-writing`} className={styles.fieldLabel}>Your sentence</label>
        <textarea id={`${id}-writing`} className={styles.textarea} rows={3} maxLength={1200} placeholder={lesson.writing.starter} value={progress.writing} disabled={busy || progress.submittedWriting !== null} onChange={(event) => { const writing = event.target.value; onChange((p) => ({ ...p, writing })); }} />
        {error && <p className={styles.errorText} role="alert">{error}</p>}
        {progress.writingGrade && <div role="status" className={styles.writingFeedback}>
          <p><PassageText text={progress.writingGrade.feedback} /></p>
          <Evidence quote={lesson.writing.sourceEvidence} />
          {progress.writingReview && <p className={styles.note}>Marked for review. You can try a smaller step or finish for now.</p>}
        </div>}
        <div className={styles.actions}>
          <div className={styles.quietActions}>
            {!progress.submittedWriting && <button type="button" className={styles.secondary} disabled={busy || !progress.writing.trim()} onClick={() => void submitWriting()}>{busy ? "Reading your sentence…" : "Get feedback"}</button>}
            {!progress.submittedWriting && helpLink("Help me get started")}
            {progress.writingReview && helpLink("Try the smaller step")}
          </div>
          <button type="button" className={styles.primary} disabled={busy} onClick={() => onChange(finishLesson)}>{progress.submittedWriting ? "Finish lesson" : "Skip and finish"}</button>
        </div>
      </div>}

      {!passageInPane && <details className={styles.more}><summary>Reread the passage</summary>{passage}</details>}
    </>}

    {progress.step === "recap" && <div className={styles.card}>
      <h4 className={styles.stepTitle}>What you covered</h4>
      <div className={styles.idea}>
        <p className={styles.kicker}>The idea</p>
        <p className={styles.ideaText}><PassageText text={lesson.mainIdea} /></p>
        <Evidence quote={lesson.sourceEvidence} />
      </div>
      <ul className={styles.outcomes}>
        {lesson.questions.map((question, index) => <li key={index}>
          <span>Question {index + 1}</span>
          <span className={styles.chips}><Chip tone={outcomeTone(question, progress.attempts[index])}>{choiceOutcome(question, progress.attempts[index])}</Chip>{progress.attempts[index].review && <Chip tone="review">Marked for review</Chip>}</span>
        </li>)}
        <li>
          <span>Your words</span>
          <span className={styles.chips}>
            <Chip tone={explainedIndependently(progress) ? "success" : progress.submittedWriting ? progress.writingAssisted ? "help" : "review" : "muted"}>{explainedIndependently(progress) ? "Explained on your own" : progress.submittedWriting ? progress.writingAssisted ? "Written with help" : "Tried on your own; see feedback" : "Skipped; not assessed"}</Chip>
            {progress.writingReview && <Chip tone="review">Marked for review</Chip>}
          </span>
        </li>
      </ul>
      <p className={styles.note}>{explainedIndependently(progress) ? "Your sentence met this section’s rubric without help, according to automated feedback. " : ""}Words introduced: {lesson.essentialTerms.map((t) => t.term).join(", ") || "none needed"}. Seeing a definition isn’t the same as understanding it.</p>
      <div className={styles.nextStep}>
        <p className={styles.kicker}>Next step</p>
        <p>{progress.attempts.some((a) => a.review) || progress.writingReview ? "Reread the quoted passages for anything marked for review, then explain the idea aloud in one sentence." : hasNext ? "Read the next section and look for how it builds on this idea." : "Pick another section from the section menu to keep exploring."}</p>
      </div>
      <div className={styles.actions}>
        <div className={styles.quietActions}>
          <button type="button" className={styles.secondary} onClick={() => { setPage(0); setStep("practice"); }}>Review answers</button>
          <button type="button" className={styles.secondary} disabled={finishing} onClick={async () => { setFinishing(true); try { await onFinish(); } finally { setFinishing(false); } }}>{finishing ? "Saving…" : "Finish for now"}</button>
        </div>
        <button type="button" className={styles.primary} onClick={onContinue}>{hasNext ? "Next section" : "Back to reading"}</button>
      </div>
    </div>}
  </section>;
}
