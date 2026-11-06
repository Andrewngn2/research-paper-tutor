"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { z } from "zod";
import { DailyUsageSchema, type DailyUsage } from "../lib/ai-usage-policy";
import type { SelectedSection } from "../lib/questions";
import {
  QUESTION_MAX, ReaderAnswerSchema, askableSelection, clampReaderQuestion,
  type ReaderAnswer, type ReaderQuestionEntry, type ReaderQuestionRequest,
} from "../lib/reader-questions";
import { AI_USAGE_EVENT, notifyAiUsageChanged } from "../lib/usage-events";
import { formatResetTime } from "./usage-meter";
import { readApiResponse } from "./use-paper-workspace";
import styles from "./reader-questions.module.css";

type Context = ReaderQuestionRequest["context"];
export type FollowUpContext = { kind: "lesson-choice" | "checkpoint"; label: string };

const RECENT_COUNT = 3;
/** Rough width of the floating button, so it never hangs past the passage's right edge. */
const FLOAT_WIDTH = 136;
const FALLBACK_ERROR = "Your question couldn’t be answered. Try again.";
const AskResponseSchema = z.object({ answer: ReaderAnswerSchema });

/** Sends one reader question. Always tells the usage meter to refresh, whether or not the request succeeded. */
export async function askReaderQuestion(body: ReaderQuestionRequest): Promise<ReaderAnswer> {
  try {
    const response = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    let value: unknown;
    try {
      value = await readApiResponse(response);
    } catch (error) {
      // A response that isn't JSON (for example a gateway timeout page) has no message worth showing.
      throw error instanceof SyntaxError ? new Error(FALLBACK_ERROR) : error;
    }
    const parsed = AskResponseSchema.safeParse(value);
    if (!parsed.success) throw new Error(FALLBACK_ERROR);
    return parsed.data.answer;
  } finally {
    notifyAiUsageChanged();
  }
}

/** Today's allowance, re-read on mount and after every AI request. Null while unknown; the server still enforces the limit. */
function useAiAllowance(): DailyUsage | null {
  const [usage, setUsage] = useState<DailyUsage | null>(null);
  useEffect(() => {
    let inFlight: AbortController | null = null;
    async function load() {
      inFlight?.abort();
      const controller = new AbortController();
      inFlight = controller;
      try {
        const response = await fetch("/api/usage", { cache: "no-store", signal: controller.signal });
        const parsed = response.ok ? DailyUsageSchema.safeParse(await response.json()) : null;
        if (!controller.signal.aborted) setUsage(parsed?.success ? parsed.data : null);
      } catch { /* Keep the last known allowance. */ }
    }
    const refresh = () => { void load(); };
    refresh();
    window.addEventListener(AI_USAGE_EVENT, refresh);
    return () => { inFlight?.abort(); window.removeEventListener(AI_USAGE_EVENT, refresh); };
  }, []);
  return usage;
}

function allowanceMessage(usage: DailyUsage | null): string | null {
  if (usage?.remaining !== 0) return null;
  const time = formatResetTime(usage.resetsAt);
  return `You've used today's AI allowance. It resets at ${time || "midnight Pacific"}.`;
}

/** One question at a time: a second click while a request is pending does nothing. Saves the entry only on success. */
function useAsk(paperId: string, section: SelectedSection, onSave: (entry: ReaderQuestionEntry) => void) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function ask(rawQuestion: string, selection: string | null, context: Context): Promise<ReaderQuestionEntry | null> {
    const question = clampReaderQuestion(rawQuestion);
    if (!question || inFlight.current) return null;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const answer = await askReaderQuestion({ paperId, sectionId: section.id, question, selection, context });
      const entry: ReaderQuestionEntry = { id: crypto.randomUUID(), askedAt: new Date().toISOString(), question, selection, context, answer };
      onSave(entry);
      return entry;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : FALLBACK_ERROR);
      return null;
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return { pending, error, ask };
}

/** Ctrl/Cmd+Enter sends the question; a plain Enter adds a new line. */
function submitOnShortcut(event: KeyboardEvent<HTMLTextAreaElement>, submit: () => void) {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); submit(); }
}

function AnswerView({ entry }: { entry: ReaderQuestionEntry }) {
  const { answer } = entry;
  return <div className={styles.answer}>
    <p>{answer.answer}</p>
    {answer.notInSection && <p className={styles.notice}>{"This section doesn't cover that directly."}</p>}
    {answer.paperEvidence.length > 0 && <div className={styles.group}>
      <p className={styles.kicker}>From the paper</p>
      {answer.paperEvidence.map((item, index) => <figure key={index} className={styles.evidence}>
        <blockquote>{item.quote}</blockquote>
        {item.explanation && <figcaption>{item.explanation}</figcaption>}
      </figure>)}
    </div>}
    {answer.background !== null && <div className={styles.background}>
      <p className={styles.kicker}>General background — not from the paper</p>
      <p>{answer.background}</p>
    </div>}
  </div>;
}

function EntryView({ entry }: { entry: ReaderQuestionEntry }) {
  return <article className={styles.entry}>
    <p className={styles.entryQuestion}>{entry.question}</p>
    {entry.context && <p className={styles.note}>{entry.context.kind === "lesson-choice" ? "Asked after a lesson question" : entry.context.kind === "checkpoint" ? "Asked after checkpoint feedback" : "Asked about highlighted text"}</p>}
    {entry.selection && <blockquote className={styles.selection}>{entry.selection}</blockquote>}
    <AnswerView entry={entry} />
  </article>;
}

function History({ entries }: { entries: ReaderQuestionEntry[] }) {
  const id = useId();
  const recent = entries.slice(0, RECENT_COUNT);
  const earlier = entries.slice(RECENT_COUNT);
  return <section className={styles.history} aria-labelledby={`${id}-history`}>
    <h4 id={`${id}-history`} className={styles.title}>Your questions</h4>
    <ol className={styles.entries}>{recent.map((entry) => <li key={entry.id}><EntryView entry={entry} /></li>)}</ol>
    {earlier.length > 0 && <details className={styles.earlier}>
      <summary>Show earlier questions ({earlier.length})</summary>
      <ol className={styles.entries}>{earlier.map((entry) => <li key={entry.id}><EntryView entry={entry} /></li>)}</ol>
    </details>}
  </section>;
}

type LiveSelection = { text: string; position: { top: number; left: number } | null };

/** The passage selection, when both ends are inside the passage and its length can be asked about. */
function readLiveSelection(passage: HTMLElement, root: HTMLElement): LiveSelection | null {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  if (!selection.anchorNode || !selection.focusNode || !passage.contains(selection.anchorNode) || !passage.contains(selection.focusNode)) return null;
  const text = askableSelection(selection.toString());
  if (!text) return null;
  const range = selection.getRangeAt(0);
  const rects = range.getClientRects();
  const end = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
  const bounds = passage.getBoundingClientRect();
  // Scrolled out of the passage's visible area: keep the text usable, but don't float a button over nothing.
  if (end.bottom <= bounds.top || end.top >= bounds.bottom) return { text, position: null };
  const box = root.getBoundingClientRect();
  const left = Math.max(0, Math.min(end.right - box.left - FLOAT_WIDTH / 2, box.width - FLOAT_WIDTH));
  return { text, position: { top: Math.min(end.bottom, bounds.bottom) - box.top + 6, left } };
}

/** Ask about the section, or about text highlighted in its passage, plus the section's saved questions. */
export function ReaderQuestions({ paperId, section, history, onSave, passageRef }: {
  paperId: string; section: SelectedSection; history: ReaderQuestionEntry[]; onSave: (entry: ReaderQuestionEntry) => void; passageRef: RefObject<HTMLElement | null>;
}) {
  const id = useId();
  const rootRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [question, setQuestion] = useState("");
  const [attached, setAttached] = useState<string | null>(null);
  const [live, setLive] = useState<LiveSelection | null>(null);
  const usage = useAiAllowance();
  const { pending, error, ask } = useAsk(paperId, section, onSave);
  const exhausted = allowanceMessage(usage);

  useEffect(() => {
    const passage = passageRef.current;
    const root = rootRef.current;
    if (!passage || !root) return;
    const update = () => setLive(readLiveSelection(passage, root));
    document.addEventListener("selectionchange", update);
    passage.addEventListener("scroll", update, { passive: true });
    // Covers window resizes and dragging the split divider, which both move the highlighted text.
    const observer = new ResizeObserver(update);
    observer.observe(passage);
    return () => {
      document.removeEventListener("selectionchange", update);
      passage.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [passageRef]);

  async function submit() {
    if (exhausted) return;
    const entry = await ask(question, attached, null);
    if (entry) { setQuestion(""); setAttached(null); }
  }

  function attach(text: string) {
    setAttached(text);
    inputRef.current?.focus();
  }

  return <section ref={rootRef} className={styles.root} aria-labelledby={`${id}-title`}>
    {live?.position && <button
      type="button"
      className={styles.float}
      style={{ top: live.position.top, left: live.position.left }}
      // Keep the highlighted text selected while the button is pressed.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => attach(live.text)}
    >Ask about this</button>}
    <div className={styles.card}>
      <h4 id={`${id}-title`} className={styles.title}>Ask about this section</h4>
      <p className={styles.note}>Highlight words in the passage to ask about them, or type any question about this section.</p>
      {attached && <div className={styles.attached}>
        <blockquote className={styles.selection}>{attached}</blockquote>
        <button type="button" className={styles.quiet} aria-label="Remove the highlighted text from your question" onClick={() => setAttached(null)}>Remove</button>
      </div>}
      {live && live.text !== attached && <button type="button" className={styles.chip} onMouseDown={(event) => event.preventDefault()} onClick={() => attach(live.text)}>Use selected text</button>}
      <label htmlFor={`${id}-question`} className={styles.fieldLabel}>Your question</label>
      <textarea
        id={`${id}-question`}
        ref={inputRef}
        className={styles.textarea}
        rows={3}
        maxLength={QUESTION_MAX}
        placeholder={attached ? "What would you like to know about this text?" : "What would you like to know?"}
        value={question}
        readOnly={pending}
        onChange={(event) => setQuestion(event.target.value)}
        onKeyDown={(event) => submitOnShortcut(event, () => void submit())}
      />
      {error && <p className={styles.error} role="alert">{error}</p>}
      {exhausted && <p className={styles.note} role="status">{exhausted}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={pending || !clampReaderQuestion(question) || exhausted !== null} onClick={() => void submit()}>{pending ? "Asking…" : "Ask"}</button>
      </div>
    </div>
    {history.length > 0 && <History entries={history} />}
  </section>;
}

/** A short question box shown after a wrong lesson choice or imperfect checkpoint feedback. It never changes the outcome. */
export function AskFollowUp({ paperId, section, context, onSave }: {
  paperId: string; section: SelectedSection; context: FollowUpContext; onSave: (entry: ReaderQuestionEntry) => void;
}) {
  const id = useId();
  const [question, setQuestion] = useState("");
  const [latest, setLatest] = useState<ReaderQuestionEntry | null>(null);
  const usage = useAiAllowance();
  const { pending, error, ask } = useAsk(paperId, section, onSave);
  const exhausted = allowanceMessage(usage);

  async function submit() {
    if (exhausted) return;
    const entry = await ask(question, null, context);
    if (entry) { setQuestion(""); setLatest(entry); }
  }

  // Not a <form>: the checkpoint renders this inside its answer form.
  return <div className={`${styles.root} ${styles.followUp}`}>
    <label htmlFor={`${id}-follow-up`} className={styles.fieldLabel}>Still unsure? Ask about this</label>
    <textarea
      id={`${id}-follow-up`}
      className={styles.textarea}
      rows={2}
      maxLength={QUESTION_MAX}
      placeholder="For example: why doesn’t my answer fit the passage?"
      value={question}
      readOnly={pending}
      onChange={(event) => setQuestion(event.target.value)}
      onKeyDown={(event) => submitOnShortcut(event, () => void submit())}
    />
    {error && <p className={styles.error} role="alert">{error}</p>}
    {exhausted && <p className={styles.note} role="status">{exhausted}</p>}
    <div className={styles.actions}>
      <button type="button" className={styles.primary} disabled={pending || !clampReaderQuestion(question) || exhausted !== null} onClick={() => void submit()}>{pending ? "Asking…" : "Ask"}</button>
    </div>
    {latest && <div role="status"><EntryView entry={latest} /></div>}
  </div>;
}
