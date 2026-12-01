"use client";

import { useId, useState } from "react";
import { CHALLENGE_REASON_MAX, type ChallengeDecision } from "../lib/grade-challenge";
import styles from "./grade-challenge.module.css";
import PassageText from "./passage-text";

const REGRADING_STATUS = "Re-grading against the same rubric and paper text…";

/** What the challenge control shows, independent of the grade's shape (checkpoint or synthesis). */
export type ChallengeView =
  | { status: "pending"; reason: string }
  | { status: "complete"; reason: string; decision: ChallengeDecision; explanation: string; originalScore: number; regradeScore: number; maxScore: number };

type StoredChallenge =
  | { status: "pending"; reason: string }
  | { status: "complete"; reason: string; decision: ChallengeDecision; explanation: string; regrade: { score: number; maxScore: number } };

export function challengeView(challenge: StoredChallenge | null | undefined, original: { score: number; maxScore: number }): ChallengeView | null {
  if (!challenge) return null;
  if (challenge.status === "pending") return { status: "pending", reason: challenge.reason };
  return {
    status: "complete", reason: challenge.reason, decision: challenge.decision, explanation: challenge.explanation,
    originalScore: original.score, regradeScore: challenge.regrade.score, maxScore: original.maxScore,
  };
}

/** Reads a public error message from a failed API response body. */
export function challengeErrorMessage(body: unknown): string {
  return typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
    ? body.error : "The challenge could not be completed. It was not used; try again.";
}

type Props = {
  challenge: ChallengeView | null;
  /** Why the grade cannot be challenged yet (for example, its attempt is still saving); null when it can. */
  unavailable: string | null;
  /** Sends the challenge; resolves to an error message, or null on success. */
  onSubmit: (reason: string) => Promise<string | null>;
};

/** "Challenge this grade": one challenge per graded answer, with a short reason, then the re-grade's decision. */
export function GradeChallenge({ challenge, unavailable, onSubmit }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (challenge?.status === "complete") {
    const revised = challenge.decision === "revised";
    return <section className={styles.challenge} aria-labelledby={`${id}-outcome`} data-decision={challenge.decision}>
      <h3 id={`${id}-outcome`}>{revised
        ? `Challenge accepted: score raised from ${challenge.originalScore} to ${challenge.regradeScore} / ${challenge.maxScore}`
        : `Challenge reviewed: grade upheld at ${challenge.originalScore} / ${challenge.maxScore}`}</h3>
      <p><PassageText text={challenge.explanation} /></p>
      <p className={styles.note}><strong>Your reason:</strong> {challenge.reason}</p>
      <p className={styles.note}>{revised ? "The re-grade is now the score of record; the original grade is kept below for reference." : "The re-grade kept the original score. This answer’s challenge has been used."}</p>
    </section>;
  }

  if (challenge?.status === "pending") {
    return <section className={styles.challenge} aria-label="Grade challenge">
      <p role="status" className={styles.note}>Your challenge is being re-graded. Reload in a minute to see the decision.</p>
      <p className={styles.note}><strong>Your reason:</strong> {challenge.reason}</p>
    </section>;
  }

  if (unavailable) return <p className={styles.note}>{unavailable}</p>;

  if (!open) {
    return <div className={styles.offer}>
      <button type="button" className={styles.secondary} onClick={() => setOpen(true)}>Challenge this grade</button>
      <span className={styles.note}>Think the grade missed something? You can challenge each graded answer once.</span>
    </div>;
  }

  async function submit() {
    const trimmed = reason.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setError(null);
    const failure = await onSubmit(trimmed);
    setSubmitting(false);
    setError(failure);
  }

  return <form className={styles.challenge} aria-label="Challenge this grade" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
    <label htmlFor={`${id}-reason`} className={styles.label}>Why should this grade change?</label>
    <p className={styles.note}>Point to what your answer says and the rubric idea or paper text it matches. The answer is re-graded once, with the same rubric and paper text; the score can rise or stay the same.</p>
    <textarea
      id={`${id}-reason`}
      className={styles.reason}
      value={reason}
      rows={3}
      maxLength={CHALLENGE_REASON_MAX}
      disabled={submitting}
      required
      onChange={(event) => setReason(event.currentTarget.value)}
    />
    <div className={styles.actions}>
      <span className={styles.count}>{reason.length} / {CHALLENGE_REASON_MAX}</span>
      <span className={styles.buttons}>
        <button type="button" className={styles.secondary} disabled={submitting} onClick={() => { setOpen(false); setError(null); }}>Cancel</button>
        <button type="submit" className={styles.primary} disabled={submitting || !reason.trim()}>{submitting ? "Re-grading…" : "Submit challenge"}</button>
      </span>
    </div>
    {/* Stays mounted while the form is open, so the re-grade is announced when it starts; the visible copy is hidden from it. */}
    <p role="status" className={styles.visuallyHidden}>{submitting ? REGRADING_STATUS : ""}</p>
    {submitting && <p className={styles.note} aria-hidden="true">{REGRADING_STATUS}</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </form>;
}

/** The checkpoint rubric and the section text the grade was based on. */
export function CheckpointRubricEvidence({ rubric, section }: { rubric: readonly string[]; section: { title: string; content: string } }) {
  return <section className={styles.evidence} aria-label="Rubric and paper text">
    <h3>Rubric used for this grade</h3>
    <ol>{rubric.map((criterion, index) => <li key={`criterion-${index}`}><PassageText text={criterion} /></li>)}</ol>
    <details>
      <summary>Paper text used for grading · {section.title}</summary>
      <div className={styles.passage} tabIndex={0}><PassageText text={section.content} /></div>
    </details>
  </section>;
}

/** A synthesis part's rubric, each criterion with the verbatim paper quote that grounds it. */
export function SynthesisRubricEvidence({ criteria }: { criteria: readonly { criterion: string; sourceQuote: string }[] }) {
  return <section className={styles.evidence} aria-label="Rubric and paper support">
    <h3>Rubric used for this grade</h3>
    <ol>{criteria.map(({ criterion, sourceQuote }, index) => <li key={`criterion-${index}`}>
      <PassageText text={criterion} />
      <blockquote><PassageText text={sourceQuote} /></blockquote>
    </li>)}</ol>
  </section>;
}
