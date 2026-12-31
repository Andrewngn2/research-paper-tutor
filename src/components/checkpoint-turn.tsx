"use client";

import { useState } from "react";
import { attemptGradeOfRecord, type SavedAttempt } from "../lib/attempts";
import type { AnswerGrade } from "../lib/grading";
import type { WorkspaceAnswer } from "../lib/paper-workspaces";
import type { Question, SelectedSection } from "../lib/questions";
import { ContentFlag } from "./content-flag";
import { CheckpointRubricEvidence, GradeChallenge, challengeView } from "./grade-challenge";
import hx from "./harness/harness.module.css";
import { ToolRow, UserTurn } from "./harness/turns";
import StreamText from "./motion/stream-text";
import PassageText from "./passage-text";
import styles from "./checkpoint-turn.module.css";

/** An answer as the page works with it: what is saved, plus the requests running for it. */
export type LocalAnswer = Omit<WorkspaceAnswer, "persistence"> & {
  isGrading: boolean; gradingError: string | null; persistenceError: string | null;
  persistence: "idle" | "saving" | "saved" | "failed";
};

/** The current grade, or null while the draft differs from what was graded. */
export function currentGrade(answer: LocalAnswer): AnswerGrade | null {
  return answer.grade !== null && answer.gradedAnswer === answer.draft ? answer.grade : null;
}

/** The grade's feedback. A new grade's feedback writes itself out first; the concept lists follow once it has. */
function AnswerGradeDetails({ grade, stream = false, onStreamed }: { grade: AnswerGrade; stream?: boolean; onStreamed?: () => void }) {
  const [written, setWritten] = useState(!stream);
  const lists = [
    { heading: "What you got", tone: "right", items: grade.correctConcepts },
    { heading: "What was missing", tone: "missing", items: grade.missingConcepts },
    { heading: "What to correct", tone: "wrong", items: grade.misconceptions },
  ].filter(({ items }) => items.length > 0);
  return <>
    {/* Streams as plain words; once written, the feedback shows with its math rendered (T0104). */}
    {written || !stream ? <p><PassageText text={grade.feedback} /></p> : <StreamText text={grade.feedback} play onDone={() => { setWritten(true); onStreamed?.(); }} />}
    {written && lists.map(({ heading, tone, items }) => <div key={heading} className={styles.concepts} data-tone={tone}>
      <h3>{heading}</h3>
      <ul>{items.map((concept, index) => <li key={index}><PassageText text={concept} /></li>)}</ul>
    </div>)}
  </>;
}

/** One checkpoint question as an exchange: the question, your answer, the grading, then the feedback. */
export function CheckpointTurn({ question, index, total, answer, section, attempt, attemptsLoading, questionSourceId, feedbackAttemptId, stream, onStreamed, onEdit, onRetryGrade, onRetrySave, onChallenge }: {
  question: Question; index: number; total: number; answer: LocalAnswer; section: SelectedSection;
  /** The saved attempt behind the current grade; it holds any challenge (T0033). */
  attempt: SavedAttempt | null; attemptsLoading: boolean;
  questionSourceId: string; feedbackAttemptId: string | null;
  stream: boolean; onStreamed: () => void;
  onEdit: () => void; onRetryGrade: () => void; onRetrySave: () => void;
  onChallenge: (attemptId: string, reason: string) => Promise<string | null>;
}) {
  const grade = currentGrade(answer);
  const number = index + 1;
  const challenge = attempt?.challenge?.status === "complete" ? attempt.challenge : null;
  const record = attempt && grade ? attemptGradeOfRecord(attempt) : grade;
  return <>
    <div className={`${hx.agentTurn} ${styles.turn}`}>
      <p className={styles.meta}>Question {number} of {total}, {question.type.toLowerCase()}, {question.difficulty.toLowerCase()}</p>
      <h2 className={styles.question}><PassageText text={question.question} /></h2>
      <div className={styles.aside}>
        {question.hint && <details className={styles.hint}><summary>Show a hint</summary><p><PassageText text={question.hint} /></p></details>}
        <ContentFlag key={`question:${questionSourceId}:${index}`} itemKind="checkpoint_question" sourceId={questionSourceId} itemIndex={index} label="question" />
      </div>
    </div>
    {answer.submitted !== null && <UserTurn turn={`answer-${number}`} note={!answer.isGrading && !grade && answer.draft !== answer.submitted ? "You’re revising this answer" : null}
      actions={!answer.isGrading && <button type="button" className={hx.link} onClick={onEdit}>Edit answer</button>}>{answer.submitted}</UserTurn>}
    {answer.isGrading && <ToolRow state="running" name="Grade answer" arg={`question ${number}, against ${section.title}`} result="Comparing it with the paper…" />}
    {answer.gradingError && <div role="alert"><ToolRow state="failed" name="Grade answer" arg={`question ${number}`} result={answer.gradingError}>
      {answer.submitted !== null && <button type="button" className={hx.quiet} aria-disabled={answer.isGrading || undefined} onClick={onRetryGrade}>Retry grading</button>}
    </ToolRow></div>}
    {grade && record && <section className={`${hx.agentTurn} ${styles.turn}`} aria-label={`Feedback on question ${number}`}>
      <ToolRow state="done" name="Grade answer" arg={`question ${number}, against ${section.title}`} result={<><strong className={styles.score}>{record.score} of {record.maxScore}</strong>{challenge ? ", graded again after your challenge" : ""}{answer.persistence === "saving" ? ", saving…" : answer.persistence === "failed" ? ", not saved" : ""}</>}
        more={{ label: "How it was graded", body: <CheckpointRubricEvidence rubric={question.gradingRubric} section={section} /> }} />
      <AnswerGradeDetails key={`${question.id}:${answer.gradedAnswer}`} grade={record} stream={stream && !challenge} onStreamed={onStreamed} />
      {challenge && <details className={styles.hint}><summary>Original grade: {grade.score} of {grade.maxScore}</summary><AnswerGradeDetails grade={grade} /></details>}
      <div className={styles.record}>
        <GradeChallenge
          key={`${question.id}:${answer.gradedAnswer}`}
          challenge={attempt ? challengeView(attempt.challenge, attempt.grade) : null}
          unavailable={attempt ? null
            : attemptsLoading ? "Loading your saved answers…"
            : answer.persistence === "failed" ? "Save this answer (Retry saving) to be able to challenge its grade."
            : "The grade can be challenged once this answer is saved."}
          onSubmit={(reason) => attempt ? onChallenge(attempt.id, reason) : Promise.resolve("Save this answer before challenging its grade.")}
        />
        {feedbackAttemptId && <ContentFlag key={`feedback:${feedbackAttemptId}`} itemKind="grading_feedback" sourceId={feedbackAttemptId} label="feedback" />}
      </div>
      {answer.persistenceError && <div role="alert"><ToolRow state="failed" name="Save answer" result={answer.persistenceError}>
        <button type="button" className={hx.quiet} aria-disabled={answer.persistence === "saving" || undefined} onClick={onRetrySave}>Retry saving</button>
      </ToolRow></div>}
    </section>}
    <p role="status" className={hx.visuallyHidden}>{answer.isGrading ? `Grading your answer to question ${number} against the paper…` : grade && record ? `Question ${number}: ${record.score} of ${record.maxScore}. ${answer.persistence === "saved" ? "Saved." : ""}` : ""}</p>
  </>;
}
