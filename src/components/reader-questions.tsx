"use client";

import Image from "next/image";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref, type RefObject } from "react";
import { z } from "zod";
import { FigureAnswerSchema, inspectPngBase64, toFigureHistoryEntry, type FigureAnswer, type FigureQuestionRequest } from "../lib/figure-questions";
import { DailyUsageSchema, type DailyUsage } from "../lib/ai-usage-policy";
import type { SelectedSection } from "../lib/questions";
import {
  QUESTION_MAX, ReaderAnswerSchema, SELECTION_MAX, askableSelection, clampReaderQuestion,
  type ReaderAnswer, type ReaderQuestionEntry, type ReaderQuestionRequest,
} from "../lib/reader-questions";
import { AI_USAGE_EVENT, notifyAiUsageChanged } from "../lib/usage-events";
import { ContentFlag } from "./content-flag";
import { formatResetTime } from "./usage-meter";
import { readApiResponse } from "./use-paper-workspace";
import styles from "./reader-questions.module.css";

type Context = ReaderQuestionRequest["context"];
export type FollowUpContext = { kind: "lesson-choice" | "checkpoint"; label: string };
/** Where a question was asked. The saver drops the entry if that paper is no longer open. */
export type ReaderQuestionTarget = { paperId: string; sectionId: string };
type SaveEntry = (entry: ReaderQuestionEntry, target: ReaderQuestionTarget) => void;

const RECENT_COUNT = 3;
const HIGHLIGHT_CONTEXT: NonNullable<Context> = { kind: "highlight", label: "Highlighted passage" };
/** Rough width of the floating button, so it never hangs past the passage's right edge. */
const FLOAT_WIDTH = 136;
const FALLBACK_ERROR = "Your question couldn’t be answered. Try again.";
const AskResponseSchema = z.object({ answer: ReaderAnswerSchema });
const FigureResponseSchema = z.object({ answer: FigureAnswerSchema });
/** A PNG region cropped from an original PDF page, as base64 without the data-URL prefix. */
export type FigureCrop = { page: number; image: string; width: number; height: number };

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

/** Sends one figure question. The image is re-checked here before sending; the server checks it again. */
export async function askFigureQuestion(body: FigureQuestionRequest): Promise<FigureAnswer> {
  const check = inspectPngBase64(body.image);
  if (!check.ok) throw new Error(check.message);
  try {
    const response = await fetch("/api/ask/figure", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    let value: unknown;
    try {
      value = await readApiResponse(response);
    } catch (error) {
      throw error instanceof SyntaxError ? new Error(FALLBACK_ERROR) : error;
    }
    const parsed = FigureResponseSchema.safeParse(value);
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
function useAsk(paperId: string, section: SelectedSection, onSave: SaveEntry) {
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
      const target: ReaderQuestionTarget = { paperId, sectionId: section.id };
      const answer = await askReaderQuestion({ ...target, question, selection, context });
      const entry: ReaderQuestionEntry = { id: crypto.randomUUID(), askedAt: new Date().toISOString(), question, selection, context, answer };
      onSave(entry, target);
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
  const { answer, figure } = entry;
  const notCovered = figure ? "This section's text doesn't discuss that directly." : "This section doesn't cover that directly.";
  return <div className={styles.answer}>
    {answer.notInSection && <p className={styles.notice}>{answer.paperEvidence.length > 0 ? "This section only partly covers that." : notCovered}</p>}
    <p>{answer.answer}</p>
    {figure && <div className={styles.group}>
      <p className={styles.kicker}>Read from the figure</p>
      <p>{figure.fromImage}</p>
    </div>}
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

function EntryView({ entry, articleRef }: { entry: ReaderQuestionEntry; articleRef?: Ref<HTMLElement> }) {
  return <article ref={articleRef} tabIndex={articleRef ? -1 : undefined} className={styles.entry}>
    <p className={styles.entryQuestion}>{entry.question}</p>
    {entry.figure && <p className={styles.note}>{`Asked about a region of PDF page ${entry.figure.page}`}</p>}
    {entry.context && <p className={styles.note}>{entry.context.kind === "lesson-choice" ? "Asked after a lesson question" : entry.context.kind === "checkpoint" ? "Asked after checkpoint feedback" : "Asked about highlighted text"}</p>}
    {entry.selection && <blockquote className={styles.selection}>{entry.selection}</blockquote>}
    <AnswerView entry={entry} />
  </article>;
}

/** Kept outside the answer's article and any live region, so opening it doesn't re-announce the answer. */
function AnswerFlag({ entry }: { entry: ReaderQuestionEntry }) {
  return <div className={styles.flag}><ContentFlag itemKind="reader_answer" sourceId={entry.id} label="answer" /></div>;
}

function History({ entries, firstRef }: { entries: ReaderQuestionEntry[]; firstRef?: Ref<HTMLElement> }) {
  const id = useId();
  const recent = entries.slice(0, RECENT_COUNT);
  const earlier = entries.slice(RECENT_COUNT);
  return <section className={styles.history} aria-labelledby={`${id}-history`}>
    <h4 id={`${id}-history`} className={styles.title}>Your questions</h4>
    <ol className={styles.entries}>{recent.map((entry, index) => <li key={entry.id}><EntryView entry={entry} articleRef={index === 0 ? firstRef : undefined} /><AnswerFlag entry={entry} /></li>)}</ol>
    {earlier.length > 0 && <details className={styles.earlier}>
      <summary>Show earlier questions ({earlier.length})</summary>
      <ol className={styles.entries}>{earlier.map((entry) => <li key={entry.id}><EntryView entry={entry} /><AnswerFlag entry={entry} /></li>)}</ol>
    </details>}
  </section>;
}

type RememberedSelection = { text: string; range: Range };
type LiveSelection = { text: string; position: { top: number; left: number } | null };
/** Marks the controls that use the remembered selection (`data-uses-selection`), so pressing them doesn't dismiss it. */
const USES_SELECTION = "[data-uses-selection]";

/** True when the passage has a selection inside it that is longer than a question can carry. */
function isSelectionTooLong(passage: HTMLElement): boolean {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return false;
  if (!selection.anchorNode || !selection.focusNode || !passage.contains(selection.anchorNode) || !passage.contains(selection.focusNode)) return false;
  return selection.toString().trim().length > SELECTION_MAX;
}

/** The current passage selection, when both ends are inside the passage and its length can be asked about. */
function readPassageSelection(passage: HTMLElement): RememberedSelection | null {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  if (!selection.anchorNode || !selection.focusNode || !passage.contains(selection.anchorNode) || !passage.contains(selection.focusNode)) return null;
  const text = askableSelection(selection.toString());
  return text ? { text, range: selection.getRangeAt(0).cloneRange() } : null;
}

/** Where to float "Ask about this": under the end of the remembered range, or nowhere when it is scrolled out of the passage. */
function floatPosition(remembered: RememberedSelection, passage: HTMLElement, root: HTMLElement): LiveSelection["position"] {
  const rects = remembered.range.getClientRects();
  const end = rects.length ? rects[rects.length - 1] : remembered.range.getBoundingClientRect();
  const bounds = passage.getBoundingClientRect();
  if (end.bottom <= bounds.top || end.top >= bounds.bottom) return null;
  const box = root.getBoundingClientRect();
  const left = Math.max(0, Math.min(end.right - box.left - FLOAT_WIDTH / 2, box.width - FLOAT_WIDTH));
  return { top: Math.min(end.bottom, bounds.bottom) - box.top + 6, left };
}

/** Keeps a press on the control from clearing the native selection (mouse and touch). */
function keepSelection(event: { preventDefault: () => void }) { event.preventDefault(); }

/** Ask about the section, or about text highlighted in its passage, plus the section's saved questions. */
export function ReaderQuestions({ paperId, section, history, onSave, passageRef, collapsible = false }: {
  paperId: string; section: SelectedSection; history: ReaderQuestionEntry[]; onSave: SaveEntry; passageRef: RefObject<HTMLElement | null>;
  /** In the side-by-side pane: start as a compact bar so the passage keeps most of the height. */
  collapsible?: boolean;
}) {
  const id = useId();
  const rootRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // The last valid passage selection. A touch tap on a button can clear the native selection before `click`, so the ask uses this.
  const remembered = useRef<RememberedSelection | null>(null);
  const [question, setQuestion] = useState("");
  const [attached, setAttached] = useState<string | null>(null);
  const [live, setLive] = useState<LiveSelection | null>(null);
  const [open, setOpen] = useState(!collapsible);
  const [focusRequest, setFocusRequest] = useState(0);
  const [tooLong, setTooLong] = useState(false);
  const [added, setAdded] = useState("");
  // After a successful ask, focus moves to the new first history entry once it has rendered.
  const focusEntryId = useRef<string | null>(null);
  const firstEntryRef = useRef<HTMLElement>(null);
  const usage = useAiAllowance();
  const { pending, error, ask } = useAsk(paperId, section, onSave);
  const exhausted = allowanceMessage(usage);

  useEffect(() => {
    const passage = passageRef.current;
    const root = rootRef.current;
    if (!passage || !root) return;
    const show = () => {
      const current = remembered.current;
      setLive(current ? { text: current.text, position: floatPosition(current, passage, root) } : null);
    };
    // Only a new valid selection replaces the remembered one; a collapsed or outside selection keeps it.
    const onSelectionChange = () => {
      const next = readPassageSelection(passage);
      if (next) remembered.current = next;
      setTooLong(isSelectionTooLong(passage));
      show();
    };
    const dismiss = () => { remembered.current = null; setTooLong(false); show(); };
    const onPointerDown = (event: PointerEvent) => {
      if (!remembered.current) return;
      if (event.target instanceof Element && event.target.closest(USES_SELECTION)) return;
      dismiss();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape" && remembered.current) dismiss(); };
    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    passage.addEventListener("scroll", show, { passive: true });
    // Covers window resizes and dragging the split divider, which both move the highlighted text.
    const observer = new ResizeObserver(show);
    observer.observe(passage);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      passage.removeEventListener("scroll", show);
      observer.disconnect();
    };
  }, [passageRef]);

  // Focus after the box has rendered, since attaching can first expand it.
  useEffect(() => { if (focusRequest) inputRef.current?.focus(); }, [focusRequest]);

  useEffect(() => {
    if (focusEntryId.current && history[0]?.id === focusEntryId.current) {
      firstEntryRef.current?.focus();
      focusEntryId.current = null;
    }
    // `added` changes on success, so this re-runs even if the history rendered first.
  }, [added, history]);

  async function submit() {
    if (exhausted) return;
    setAdded("");
    const entry = await ask(question, attached, attached ? HIGHLIGHT_CONTEXT : null);
    // Show the new answer, or the error, even if the box was collapsed while waiting.
    setOpen(true);
    if (entry) {
      setQuestion("");
      setAttached(null);
      setAdded("Answer added to Your questions.");
      focusEntryId.current = entry.id;
    }
  }

  /** Attaches the remembered selection, then forgets it so the floating button goes away. */
  function attachRemembered() {
    const current = remembered.current;
    if (!current) return;
    remembered.current = null;
    setLive(null);
    setAttached(current.text);
    setOpen(true);
    setFocusRequest((count) => count + 1);
  }

  const selectedChip = live && live.text !== attached
    ? <button type="button" className={styles.chip} data-uses-selection="" onPointerDown={keepSelection} onMouseDown={keepSelection} onClick={attachRemembered}>Use selected text</button>
    : null;

  return <section ref={rootRef} className={`${styles.root} ${collapsible ? styles.inPane : ""}`} data-open={open || undefined} aria-labelledby={`${id}-title`}>
    {tooLong && <p className={styles.note}>{`Select a shorter passage (up to ${SELECTION_MAX.toLocaleString("en-US")} characters) to ask about it.`}</p>}
    {live?.position && <button
      type="button"
      className={styles.float}
      style={{ top: live.position.top, left: live.position.left }}
      data-uses-selection=""
      onPointerDown={keepSelection}
      onMouseDown={keepSelection}
      onClick={attachRemembered}
    >Ask about this</button>}
    {collapsible && <div className={styles.bar}>
      <button type="button" className={styles.barToggle} aria-expanded={open} aria-controls={open ? `${id}-body` : undefined} onClick={() => setOpen((value) => !value)}>
        <span id={`${id}-title`}>Ask a question</span>
        {history.length > 0 && <span className={styles.barCount}> · {history.length} saved</span>}
        <span className={styles.chevron} aria-hidden="true" />
      </button>
      {!open && selectedChip}
    </div>}
    {open && <div id={`${id}-body`} className={styles.body}>
      <div className={styles.card}>
        {!collapsible && <h4 id={`${id}-title`} className={styles.title}>Ask about this section</h4>}
        <p className={styles.note}>Highlight words in the passage to ask about them, or type any question about this section.</p>
        {attached && <div className={styles.attached}>
          <blockquote className={styles.selection}>{attached}</blockquote>
          <button type="button" className={styles.quiet} aria-label="Remove the highlighted text from your question" onClick={() => setAttached(null)}>Remove</button>
        </div>}
        {selectedChip}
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
      <p className={styles.visuallyHidden} role="status">{added}</p>
      {history.length > 0 && <History entries={history} firstRef={firstEntryRef} />}
    </div>}
  </section>;
}

/** A short question box shown after a wrong lesson choice or imperfect checkpoint feedback. It never changes the outcome. */
export function AskFollowUp({ paperId, section, context, onSave }: {
  paperId: string; section: SelectedSection; context: FollowUpContext; onSave: SaveEntry;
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

  // Not a <form>: it renders after the checkpoint article or lesson step, and a nested form would be invalid there.
  return <div className={`${styles.root} ${styles.followUp}`}>
    <label htmlFor={`${id}-follow-up`} className={styles.fieldLabel}>Still unsure? Ask your own question</label>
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
    {latest && <AnswerFlag entry={latest} />}
  </div>;
}

/**
 * Ask one question about a region cropped from an original PDF page. The answer is saved to the section's
 * "Your questions" with the page number; the image itself is not saved.
 */
export function FigureQuestion({ paperId, section, crop, onSave, onClose }: {
  paperId: string; section: SelectedSection; crop: FigureCrop; onSave: SaveEntry; onClose: () => void;
}) {
  const id = useId();
  const [question, setQuestion] = useState("");
  const [latest, setLatest] = useState<ReaderQuestionEntry | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const usage = useAiAllowance();
  const exhausted = allowanceMessage(usage);

  async function submit() {
    const text = clampReaderQuestion(question);
    if (exhausted || !text || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const target: ReaderQuestionTarget = { paperId, sectionId: section.id };
      const answer = await askFigureQuestion({ ...target, question: text, page: crop.page, image: crop.image });
      const entry = toFigureHistoryEntry({ id: crypto.randomUUID(), askedAt: new Date().toISOString(), question: text, page: crop.page, answer });
      onSave(entry, target);
      setQuestion("");
      setLatest(entry);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : FALLBACK_ERROR);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return <section className={styles.root} aria-labelledby={`${id}-title`}>
    <div className={styles.card}>
      <h4 id={`${id}-title`} className={styles.title}>{`Ask about this region of page ${crop.page}`}</h4>
      <Image className={styles.figurePreview} src={`data:image/png;base64,${crop.image}`} alt={`Selected region of PDF page ${crop.page}`} width={crop.width} height={crop.height} unoptimized />
      <p className={styles.note}>{`The answer uses this image and the text of “${section.title}”. Only the page number is saved with your question, not the image.`}</p>
      <label htmlFor={`${id}-question`} className={styles.fieldLabel}>Your question</label>
      <textarea
        id={`${id}-question`}
        className={styles.textarea}
        rows={3}
        maxLength={QUESTION_MAX}
        placeholder="For example: what does the dashed line show?"
        value={question}
        readOnly={pending}
        onChange={(event) => setQuestion(event.target.value)}
        onKeyDown={(event) => submitOnShortcut(event, () => void submit())}
      />
      {error && <p className={styles.error} role="alert">{error}</p>}
      {exhausted && <p className={styles.note} role="status">{exhausted}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.quiet} onClick={onClose}>Close</button>
        <button type="button" className={styles.primary} disabled={pending || !clampReaderQuestion(question) || exhausted !== null} onClick={() => void submit()}>{pending ? "Asking…" : "Ask"}</button>
      </div>
    </div>
    {latest && <div role="status">
      <p className={styles.note}>{`Saved to Your questions for “${section.title}”.`}</p>
      <EntryView entry={latest} />
    </div>}
  </section>;
}
