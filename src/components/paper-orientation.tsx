"use client";

import { useId, useRef, useState } from "react";
import { z } from "zod";
import { SavedPaperOrientationSchema, difficultyLabel, type PaperOrientationRequest, type SavedPaperOrientation } from "../lib/paper-orientation";
import { notifyAiUsageChanged } from "../lib/usage-events";
import { requireSignedInResponse } from "./use-paper-workspace";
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
    <header className={styles.header}>
      <p className={styles.kicker}>Before you read</p>
      <h3 id={`${id}-heading`}>{content ? content.field : "Get the big picture first"}</h3>
      {!content && <p>A short orientation from the abstract and introduction: the question the paper asks, the background you may need, and how hard it is likely to feel. It uses one AI request.</p>}
    </header>

    {content && <>
      <div className={styles.block}>
        <h4>The question this paper tries to answer</h4>
        <p className={styles.question}>{content.question}</p>
        <figure className={styles.quote}>
          <blockquote>{content.questionQuote}</blockquote>
          <figcaption>From the paper</figcaption>
        </figure>
      </div>

      <div className={styles.block}>
        <h4>Background you may need</h4>
        <p className={styles.label}>General background — not from the paper</p>
        <dl className={styles.concepts}>
          {content.prerequisites.map((item) => <div key={item.concept}>
            <dt>{item.concept}</dt>
            <dd>{item.explainer}</dd>
          </div>)}
        </dl>
      </div>

      <div className={styles.block}>
        <h4>Difficulty</h4>
        <p><span className={styles.difficulty} data-level={content.difficulty}>{difficultyLabel(content.difficulty)}</span> {content.difficultyReason}</p>
      </div>
    </>}

    <div aria-live="polite">
      {pending && <p className={styles.status}>{pending === "regenerate" ? "Preparing a new orientation…" : "Preparing your orientation…"}</p>}
      {failure && <div className={failure.limited ? styles.limited : styles.error} role="alert">
        {failure.limited && <strong>AI limit reached. </strong>}{failure.message}{content && " Your saved orientation is unchanged."}
      </div>}
    </div>

    <footer className={styles.footer}>
      {!content && <button type="button" className={styles.primary} disabled={busy} onClick={() => void run(false)}>
        {pending === "generate" ? "Preparing…" : failure ? "Try again" : "Show orientation"}
      </button>}
      {content && <button type="button" className={styles.secondary} disabled={busy} onClick={() => void run(true)}>
        {pending === "regenerate" ? "Regenerating…" : failure ? "Try regenerating again" : "Regenerate"}
      </button>}
      {onClose && <button type="button" className={styles.primary} onClick={onClose}>Back to the lesson</button>}
    </footer>
  </section>;
}
