"use client";

import Link from "next/link";
import { useId, useState } from "react";
import type { PaperSummary } from "../lib/paper-workspaces";
import { paperDisplayName } from "../lib/paper-display";
import { SYNTHESIS_ANSWER_MAX, SYNTHESIS_PROMPTS, type SynthesisProgress, type SynthesisRecheck } from "../lib/synthesis";
import {
  RecheckGradeResponseSchema, beginRecheck, dismissRecheck, postponeRecheck, recordRecheckGrade, resumeRecheck, setRecheckDraft,
  type RecheckStatus, type RecheckSummary,
} from "../lib/synthesis-recheck";
import { notifyAiUsageChanged } from "../lib/usage-events";
import { paperHref } from "./paper-library-sidebar";
import { GradeView } from "./paper-synthesis";
import { requireSignedInResponse } from "./use-paper-workspace";
import Composer from "./harness/composer";
import hx from "./harness/harness.module.css";
import { ToolRow, UserTurn } from "./harness/turns";
import synthesisStyles from "./paper-synthesis.module.css";
import styles from "./paper-recheck.module.css";

type RecheckUpdate = (current: SynthesisProgress | undefined) => SynthesisProgress | undefined;
type Props = {
  paperId: string;
  status: RecheckStatus;
  /** Applies an update to the open paper's synthesis; dropped if another paper is open by then. */
  onChange: (update: RecheckUpdate, paperId: string) => void;
  ensureSaved: () => Promise<boolean>;
  /** Called after a grade is recorded, so the comparison stays visible until the learner closes it. */
  onGraded: () => void;
  onDone: () => void;
  /** Shown when the re-check stands in for the synthesis view. */
  onClose?: () => void;
};
type GradeStatus = { kind: "error" | "limited"; message: string };

const FALLBACK_ERROR = "Grading could not be completed. Your answer is kept; try again.";

function errorMessage(body: unknown): string {
  return typeof body === "object" && body !== null && "error" in body && typeof body.error === "string" ? body.error : FALLBACK_ERROR;
}

function formatDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(undefined, { dateStyle: "medium" });
}

/** The delayed synthesis re-check (T0036): offer, answer without the earlier answer, then the side-by-side comparison. */
export default function PaperRecheck({ paperId, status, onChange, ensureSaved, onGraded, onDone, onClose }: Props) {
  const id = useId();
  const [started, setStarted] = useState(false);
  const [pending, setPending] = useState(false);
  const [gradeStatus, setGradeStatus] = useState<GradeStatus | null>(null);
  if (status.kind === "not-due" || status.kind === "dismissed") return null;
  const back = onClose && <button type="button" className={hx.quiet} onClick={onClose}>Back to lessons</button>;

  if (status.kind === "answered") return <Comparison recheck={status.recheck} onDone={onDone} />;

  const { part } = status;
  const draft = status.recheck?.draft ?? "";
  const later = <button type="button" className={hx.quiet} disabled={pending} onClick={() => onChange((current) => postponeRecheck(current, new Date()), paperId)}>Remind me tomorrow</button>;
  const dismiss = <button type="button" className={hx.quiet} disabled={pending} onClick={() => onChange((current) => dismissRecheck(current, new Date()), paperId)}>Don’t re-check this paper</button>;

  async function grade() {
    const submitted = draft;
    if (!submitted.trim() || pending) return;
    setPending(true);
    setGradeStatus(null);
    try {
      // The server reads the re-check's part from saved progress, so the record is saved before grading.
      onChange((current) => beginRecheck(current, new Date()), paperId);
      if (!await ensureSaved()) {
        setGradeStatus({ kind: "error", message: "Your re-check could not be saved yet. Resolve the save problem shown above, then try again." });
        return;
      }
      const response = await fetch("/api/synthesis/recheck", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paperId, answer: submitted }),
      });
      requireSignedInResponse(response);
      let body: unknown = null;
      try { body = await response.json(); } catch { /* A non-JSON gateway error has no message worth showing. */ }
      if (!response.ok) {
        const closed = typeof body === "object" && body !== null && "code" in body && body.code === "RECHECK_CLOSED";
        setGradeStatus({ kind: response.status === 429 ? "limited" : "error", message: closed ? "This paper’s re-check was already finished in another tab. Reload the paper to see it." : errorMessage(body) });
        return;
      }
      const parsed = RecheckGradeResponseSchema.safeParse(body);
      if (!parsed.success) { setGradeStatus({ kind: "error", message: FALLBACK_ERROR }); return; }
      onChange((current) => recordRecheckGrade(current, { submitted, response: parsed.data }), paperId);
      onGraded();
      void ensureSaved();
    } catch (error: unknown) {
      setGradeStatus({ kind: "error", message: error instanceof Error && error.message.startsWith("Log in") ? error.message : FALLBACK_ERROR });
    } finally {
      setPending(false);
      notifyAiUsageChanged();
    }
  }

  const heading = <>
    <h2 id={`${id}-heading`} className={hx.visuallyHidden}>Paper re-check</h2>
    <ToolRow state="done" name="Schedule re-check" arg="1 question" result={status.kind === "postponed" ? `Postponed until ${formatDate(status.recheck?.postponedUntil ?? null)}` : "Due now"} />
  </>;

  if (status.kind === "postponed") {
    return <section className={`${hx.agentTurn} ${synthesisStyles.text}`} aria-labelledby={`${id}-heading`}>
      {heading}
      <p>Your earlier paper-test answers stay hidden until you take the re-check or choose not to.</p>
      <div className={hx.actions}>
        <button type="button" className={hx.next} onClick={() => onChange((current) => resumeRecheck(current, new Date()), paperId)}>Take it now</button>
        {dismiss}{back}
      </div>
    </section>;
  }

  if (!started && !draft) {
    return <section className={`${hx.agentTurn} ${synthesisStyles.text}`} aria-labelledby={`${id}-heading`}>
      {heading}
      <p>It’s been a few days since your paper test. Answer one of its questions again from memory. Your earlier answer stays hidden until this one is graded, then you’ll see both.</p>
      <div className={hx.actions}>
        <button type="button" className={hx.next} onClick={() => { setStarted(true); onChange((current) => beginRecheck(current, new Date()), paperId); }}>Start re-check</button>
        {later}{dismiss}{back}
      </div>
    </section>;
  }

  return <section className={`${hx.agentTurn} ${synthesisStyles.text}`} aria-labelledby={`${id}-heading`}>
    {heading}
    <p className={synthesisStyles.label}>From memory, {SYNTHESIS_PROMPTS[part].label.toLowerCase()}</p>
    <h3 className={synthesisStyles.question}>{SYNTHESIS_PROMPTS[part].prompt}</h3>
    {pending && <>
      <UserTurn>{draft}</UserTurn>
      <div role="status"><ToolRow state="running" name="Grade answer" arg={SYNTHESIS_PROMPTS[part].label.toLowerCase()} result="Using the same rubric as before…" /></div>
    </>}
    {gradeStatus && <div role="alert"><ToolRow state="failed" name="Grade answer" result={gradeStatus.kind === "limited" ? `You’ve reached the AI limit for now. ${gradeStatus.message} Your answer is kept.` : gradeStatus.message}>
      <button type="button" className={hx.quiet} disabled={pending} onClick={() => void grade()}>Retry grading</button>
    </ToolRow></div>}
    {!pending && <Composer
      id={`${id}-answer`}
      label={SYNTHESIS_PROMPTS[part].prompt}
      value={draft}
      onChange={(value) => onChange((current) => setRecheckDraft(current, value, new Date()), paperId)}
      onSubmit={() => void grade()}
      placeholder="Answer from memory"
      sendLabel="Submit answer for grading"
      maxLength={SYNTHESIS_ANSWER_MAX}
      canSend={draft.trim().length > 0}
      tone="answer"
    />}
    <div className={hx.actions}>{later}{dismiss}{back}</div>
  </section>;
}

type ComparedAnswer = RecheckResult["previous"];

/** The earlier answer and the re-check answer side by side, each with its score and date. */
function AnswerColumns({ previous, recheck }: { previous: ComparedAnswer; recheck: ComparedAnswer }) {
  return <div className={styles.comparison}>
    {([["Earlier answer", previous], ["Re-check answer", recheck]] as const).map(([title, { answer, score, maxScore, gradedAt }]) => <div key={title} className={styles.column}>
      <h3>{title}</h3>
      <p className={styles.columnScore}><strong>{score} of {maxScore}</strong>{gradedAt ? `, ${formatDate(gradedAt)}` : ""}</p>
      <p className={styles.answerText}>{answer}</p>
    </div>)}
  </div>;
}

function Comparison({ recheck, onDone }: { recheck: SynthesisRecheck; onDone: () => void }) {
  const id = useId();
  if (!recheck.grade || !recheck.previous) return null;
  const label = SYNTHESIS_PROMPTS[recheck.part].label.toLowerCase();
  return <section className={`${hx.agentTurn} ${synthesisStyles.text}`} aria-labelledby={`${id}-heading`}>
    <h2 id={`${id}-heading`} className={hx.visuallyHidden}>Paper re-check: {label}</h2>
    <h3 className={synthesisStyles.question}>{SYNTHESIS_PROMPTS[recheck.part].prompt}</h3>
    <AnswerColumns
      previous={{ answer: recheck.previous.answer, score: recheck.previous.grade.score, maxScore: recheck.previous.grade.maxScore, gradedAt: recheck.previous.gradedAt }}
      recheck={{ answer: recheck.answer ?? "", score: recheck.grade.score, maxScore: recheck.grade.maxScore, gradedAt: recheck.gradedAt }}
    />
    <GradeView label={label} grade={recheck.grade} original={null} gradedAt={recheck.gradedAt} stale={false} />
    <p className={synthesisStyles.label}>That was the paper’s only re-check. You can see it again in Results.</p>
    <div className={hx.actions}><button type="button" className={hx.next} onClick={onDone}>Done</button></div>
  </section>;
}

/** Home: papers whose re-check is due, linking to the paper where it is offered. */
export function RecheckHomePrompt({ papers }: { papers: readonly PaperSummary[] }) {
  const due = papers.filter((paper) => paper.recheck?.due);
  if (due.length === 0) return null;
  return <section className={styles.home} aria-labelledby="recheck-home-heading">
    <h2 id="recheck-home-heading">Ready for a re-check</h2>
    <p>A few days have passed since you finished {due.length === 1 ? "this paper’s test" : "these papers’ tests"}. Answer one question again from memory and compare it with your earlier answer.</p>
    <ul>
      {due.map((paper) => <li key={paper.id}>
        <Link href={paperHref(paper.id)}>{paperDisplayName(paper.filename).title}</Link>
      </li>)}
    </ul>
  </section>;
}

type RecheckResult = NonNullable<RecheckSummary["result"]>;

/** Results: each finished re-check beside the earlier synthesis answer and grade. */
export function RecheckResults({ papers }: { papers: readonly PaperSummary[] }) {
  const finished = papers.flatMap((paper) => paper.recheck?.result ? [{ paper, result: paper.recheck.result }] : []);
  if (finished.length === 0) return null;
  return <section className={styles.results} aria-labelledby="recheck-results-heading">
    <h2 id="recheck-results-heading">Paper re-checks</h2>
    {finished.map(({ paper, result }) => <RecheckResultRow key={paper.id} paper={paper} result={result} />)}
  </section>;
}

function RecheckResultRow({ paper, result }: { paper: PaperSummary; result: RecheckResult }) {
  const change = result.recheck.score / result.recheck.maxScore - result.previous.score / result.previous.maxScore;
  const trend = change > 0 ? "Improved" : change < 0 ? "Lower than before" : "Same as before";
  return <article className={styles.resultRow}>
    <h3><Link href={paperHref(paper.id)}>{paperDisplayName(paper.filename).title}</Link></h3>
    <p className={styles.resultMeta}>{SYNTHESIS_PROMPTS[result.part].label}: {trend.toLowerCase()}</p>
    <AnswerColumns previous={result.previous} recheck={result.recheck} />
  </article>;
}
