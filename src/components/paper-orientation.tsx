"use client";

import { useId, useRef, useState } from "react";
import { z } from "zod";
import { SavedPaperOrientationSchema, difficultyLabel, type PaperOrientationRequest, type SavedPaperOrientation } from "../lib/paper-orientation";
import { notifyAiUsageChanged } from "../lib/usage-events";
import { requireSignedInResponse } from "./use-paper-workspace";
import hx from "./harness/harness.module.css";
import { ToolRow } from "./harness/turns";
import styles from "./paper-orientation.module.css";

type Props = {
  paperId: string;
  orientation: SavedPaperOrientation | undefined;
  /** Stores the orientation in the workspace progress; the saver drops it if another paper is open by then. */
  onSave: (orientation: SavedPaperOrientation, paperId: string) => void;
  /** Given when the card was opened from the toolbar, to return to the lesson. */
  onClose?: () => void;
  disabled: boolean;
};

type RequestFailure = { message: string; limited: boolean };
const FALLBACK_ERROR = "The orientation couldn’t be prepared. Try again.";
const ResponseSchema = z.object({ orientation: SavedPaperOrientationSchema });
const ErrorSchema = z.object({ code: z.string().optional(), error: z.string() });

class OrientationRequestError extends Error {
  readonly limited: boolean;
  constructor(message: string, limited: boolean) {
    super(message);
    this.name = "OrientationRequestError";
    this.limited = limited;
  }
}

/** Requests the orientation. Always tells the usage meter to refresh, whether or not the request succeeded. */
async function requestPaperOrientation(body: PaperOrientationRequest): Promise<SavedPaperOrientation> {
  try {
    const response = await fetch("/api/orientation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    requireSignedInResponse(response);
    let value: unknown;
    try { value = await response.json(); } catch { throw new OrientationRequestError(FALLBACK_ERROR, false); }
    if (!response.ok) {
      const failure = ErrorSchema.safeParse(value);
      throw new OrientationRequestError(failure.success ? failure.data.error : FALLBACK_ERROR, response.status === 429 || failure.data?.code === "AI_USAGE_LIMIT_REACHED");
    }
    const parsed = ResponseSchema.safeParse(value);
    if (!parsed.success) throw new OrientationRequestError(FALLBACK_ERROR, false);
    return parsed.data.orientation;
  } finally {
    notifyAiUsageChanged();
  }
}

/**
 * "Before you read": the field, the paper's question with a verbatim quote, background concepts and a difficulty rating.
 * Generated only when the learner asks, saved with the paper, and replaced only by an explicit "Regenerate".
 */
export default function PaperOrientationCard({ paperId, orientation, onSave, onClose, disabled }: Props) {
  const id = useId();
  const [pending, setPending] = useState<"generate" | "regenerate" | null>(null);
  const [failure, setFailure] = useState<RequestFailure | null>(null);
  const inFlight = useRef(false);

  async function run(regenerate: boolean) {
    if (inFlight.current) return;
    if (regenerate && !window.confirm("Replace this orientation with a new one? This uses one AI request.")) return;
    inFlight.current = true;
    setPending(regenerate ? "regenerate" : "generate");
    setFailure(null);
    try {
      onSave(await requestPaperOrientation({ paperId, regenerate }), paperId);
    } catch (reason) {
      setFailure(reason instanceof OrientationRequestError ? { message: reason.message, limited: reason.limited } : { message: reason instanceof Error ? reason.message : FALLBACK_ERROR, limited: false });
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  const content = orientation?.content;
  const busy = disabled || pending !== null;

  return <section className={styles.card} aria-labelledby={`${id}-heading`} aria-busy={pending !== null}>
    <h2 id={`${id}-heading`} className={hx.visuallyHidden}>Before you read</h2>
    {!content && !pending && !failure && <p>Want the big picture first? I’ll read the abstract and introduction and tell you what the paper asks, what background helps, and how hard it is. It uses one AI request.</p>}

    <div className={styles.status} aria-live="polite">
      {pending ? <ToolRow state="running" name="Read introduction" arg="abstract, introduction" result={pending === "regenerate" ? "Writing a new orientation…" : "Writing your orientation…"} />
        : failure ? <ToolRow state="failed" name="Read introduction" result={<>{failure.limited && <strong>AI limit reached. </strong>}{failure.message}{content && " Your saved orientation is unchanged."}</>} />
          : content && <ToolRow state="done" name="Read introduction" arg={content.field} result={difficultyLabel(content.difficulty)} />}
    </div>

    {content && <>
      <div className={styles.block}>
        <h3>The question this paper tries to answer</h3>
        <p>{content.question}</p>
        <figure className={styles.quote}>
          <blockquote>{content.questionQuote}</blockquote>
          <figcaption>From the paper</figcaption>
        </figure>
      </div>
      <div className={styles.block}>
        <h3>Background that helps</h3>
        <p className={styles.label}>General background, not from the paper</p>
        <dl className={styles.concepts}>
          {content.prerequisites.map((item) => <div key={item.concept}>
            <dt>{item.concept}</dt>
            <dd>{item.explainer}</dd>
          </div>)}
        </dl>
      </div>
      <div className={styles.block}>
        <h3>How hard it is</h3>
        <p>{content.difficultyReason}</p>
      </div>
    </>}

    <div className={hx.actions}>
      {onClose && <button type="button" className={hx.next} onClick={onClose}>Back to the lesson</button>}
      {!content && <button type="button" className={hx.quiet} disabled={busy} onClick={() => void run(false)}>{pending === "generate" ? "Reading…" : failure ? "Try again" : "Give me the big picture"}</button>}
      {content && <button type="button" className={hx.link} disabled={busy} onClick={() => void run(true)}>{pending === "regenerate" ? "Regenerating…" : failure ? "Try regenerating again" : "Regenerate"}</button>}
    </div>
  </section>;
}
