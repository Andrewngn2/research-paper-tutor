"use client";

import Image from "next/image";
import { animate, stagger } from "animejs";
import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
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
import AgentMark from "./agent-mark";
import StreamText from "./motion/stream-text";
import PassageText from "./passage-text";
import { useStreamReplay, type StreamPhase } from "./motion/use-stream-replay";
import { useStickToBottom } from "./motion/use-stick-to-bottom";
import ShinyText from "./motion/shiny-text";
import { prefersReducedMotion } from "./motion/reduced-motion";
import styles from "./reader-questions.module.css";

type Context = ReaderQuestionRequest["context"];
export type FollowUpContext = { kind: "lesson-choice" | "checkpoint"; label: string };
/** Where a question was asked. The saver drops the entry if that paper is no longer open. */
export type ReaderQuestionTarget = { paperId: string; sectionId: string };
type SaveEntry = (entry: ReaderQuestionEntry, target: ReaderQuestionTarget) => void;

const RECENT_COUNT = 4;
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

/** The chat box sends on Enter, as chats do; Shift+Enter adds a line. Never while an IME is composing a word. */
function sendOnEnter(event: KeyboardEvent<HTMLTextAreaElement>, submit: () => void) {
  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
  event.preventDefault();
  submit();
}

/** How fast a reloaded conversation replays, relative to a new answer. */
const REPLAY_SPEED = 1.5;

/**
 * The tutor's answer. While `streaming`, the text writes itself out first; the sources and notes settle in after it,
 * and `onFinished` fires once everything is shown.
 */
function AnswerView({ entry, streaming = false, speed = 1, onFinished }: { entry: ReaderQuestionEntry; streaming?: boolean; speed?: number; onFinished?: () => void }) {
  const { answer, figure } = entry;
  const [textDone, setTextDone] = useState(!streaming);
  const restRef = useRef<HTMLDivElement>(null);
  const notifyFinished = useEffectEvent(() => onFinished?.());
  // Once the text is out, the details settle in one after another, then the turn is finished.
  useEffect(() => {
    if (!streaming || !textDone) return;
    const node = restRef.current;
    const pieces = node ? node.querySelectorAll("[data-rise]") : [];
    if (!node || pieces.length === 0 || prefersReducedMotion()) { notifyFinished(); return; }
    const animation = animate(pieces, { opacity: [0, 1], translateY: [6, 0], duration: 320 / speed, delay: stagger(60 / speed), ease: "outCubic", onComplete: () => notifyFinished() });
    return () => { animation.pause(); };
  }, [streaming, textDone, speed]);
  const notCovered = figure ? "This section's text doesn't discuss that directly." : "This section doesn't cover that directly.";
  return <div className={styles.answer}>
    {answer.notInSection && <p className={styles.notice}>{answer.paperEvidence.length > 0 ? "This section only partly covers that." : notCovered}</p>}
    {/* Streams as plain words; once written, the answer shows with its math rendered (T0104). */}
    {textDone || !streaming ? <p className={styles.answerText}><PassageText text={answer.answer} /></p>
      : <StreamText className={styles.answerText} text={answer.answer} play speed={speed} onDone={() => setTextDone(true)} />}
    {textDone && <div ref={restRef} className={styles.answerRest}>
    {figure && <div className={styles.group} data-rise="">
      <p className={styles.kicker}>Read from the figure</p>
      <p><PassageText text={figure.fromImage} /></p>
    </div>}
    {answer.paperEvidence.length > 0 && <div className={styles.sources} data-rise="">
      <p className={styles.kicker}>{answer.paperEvidence.length === 1 ? "Source in the paper" : `${answer.paperEvidence.length} sources in the paper`}</p>
      <ol>
        {answer.paperEvidence.map((item, index) => <li key={index} className={styles.evidence}>
          <span className={styles.sourceIndex} aria-hidden="true">{index + 1}</span>
          <figure>
            <blockquote><PassageText text={item.quote} /></blockquote>
            {item.explanation && <figcaption><PassageText text={item.explanation} /></figcaption>}
          </figure>
        </li>)}
      </ol>
    </div>}
    {answer.background !== null && <div className={styles.background} data-rise="">
      <p className={styles.kicker}>General background, not from the paper</p>
      <p><PassageText text={answer.background} /></p>
    </div>}
    </div>}
  </div>;
}

function contextNote(entry: ReaderQuestionEntry) {
  if (entry.figure) return `About a region of PDF page ${entry.figure.page}`;
  if (!entry.context) return null;
  return entry.context.kind === "lesson-choice" ? "After a lesson question" : entry.context.kind === "checkpoint" ? "After checkpoint feedback" : null;
}

/** Your message: what you asked, with the highlighted text it was about. */
function UserTurn({ question, selection, note }: { question: string; selection: string | null; note: string | null }) {
  return <div className={styles.userTurn}>
    {note && <p className={styles.turnNote}>{note}</p>}
    {selection && <blockquote className={styles.selection}>{selection}</blockquote>}
    <p className={styles.bubble}>{question}</p>
  </div>;
}

/**
 * One exchange: your question, then the tutor's answer with the paper's own words as numbered sources.
 * `phase` comes from the conversation's replay: waiting turns are not drawn yet, the streaming one writes itself out.
 */
function EntryView({ entry, phase = "done", speed = 1, onFinished }: { entry: ReaderQuestionEntry; phase?: StreamPhase; speed?: number; onFinished?: () => void }) {
  if (phase === "waiting") return null;
  const streaming = phase === "streaming";
  return <article className={styles.turn} data-entry-id={entry.id} data-streaming={streaming || undefined} aria-label={`Question: ${entry.question}`}>
    <UserTurn question={entry.question} selection={entry.selection} note={contextNote(entry)} />
    <div className={styles.agentTurn}>
      <AgentMark />
      <div className={styles.agentBody}>
        <AnswerView entry={entry} streaming={streaming} speed={speed} onFinished={onFinished} />
        {!streaming && <AnswerFlag entry={entry} />}
      </div>
    </div>
  </article>;
}

/** Kept apart from the answer text, so opening it doesn't re-announce the answer. */
function AnswerFlag({ entry }: { entry: ReaderQuestionEntry }) {
  return <div className={styles.flag} aria-live="off"><ContentFlag itemKind="reader_answer" sourceId={entry.id} label="answer" /></div>;
}

/** Shown while the tutor reads the section to answer. */
function PendingTurn({ question, selection, sectionTitle }: { question: string; selection: string | null; sectionTitle: string }) {
  return <div className={styles.turn}>
    <UserTurn question={question} selection={selection} note={null} />
    <div className={styles.agentTurn}>
      <AgentMark />
      <p className={styles.thinking} role="status"><ShinyText>{`Reading “${sectionTitle}”…`}</ShinyText></p>
    </div>
  </div>;
}

/** Starting points for an empty conversation. Choosing one fills the box; nothing is sent until you send it. */
const SUGGESTIONS = [
  "Summarize this section in two sentences.",
  "Explain the hardest term here in plain words.",
  "What evidence supports the main claim?",
];

type RememberedSelection = { text: string; range: Range };
type LiveSelection = { text: string; position: { top: number; left: number } | null };
/** Marks the controls that use the remembered selection (`data-uses-selection`), so pressing them doesn't dismiss it. */
const USES_SELECTION = "[data-uses-selection]";

/**
 * The selected passage text as stored (T0101). Rendered formulas carry their stored source in `data-source`;
 * `toString()` would give KaTeX's MathML and HTML text instead, which the server's `selectionInSection` check
 * can't find in the section. A selection that starts or ends inside a formula takes the whole formula.
 */
function selectedPassageText(selection: Selection): string {
  const range = selection.getRangeAt(0);
  const container = range.commonAncestorContainer;
  const inFormula = (container instanceof Element ? container : container.parentElement)?.closest("[data-source]");
  if (inFormula) return inFormula.getAttribute("data-source") ?? "";
  const fragment = range.cloneContents();
  for (const formula of fragment.querySelectorAll("[data-source]")) formula.replaceWith(formula.getAttribute("data-source") ?? "");
  return fragment.textContent ?? "";
}

/** True when the passage has a selection inside it that is longer than a question can carry. */
function isSelectionTooLong(passage: HTMLElement): boolean {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return false;
  if (!selection.anchorNode || !selection.focusNode || !passage.contains(selection.anchorNode) || !passage.contains(selection.focusNode)) return false;
  return selectedPassageText(selection).trim().length > SELECTION_MAX;
}

/** The current passage selection, when both ends are inside the passage and its length can be asked about. */
function readPassageSelection(passage: HTMLElement): RememberedSelection | null {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  if (!selection.anchorNode || !selection.focusNode || !passage.contains(selection.anchorNode) || !passage.contains(selection.focusNode)) return null;
  const text = askableSelection(selectedPassageText(selection));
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

/**
 * A conversation with the tutor about this section. Earlier questions read top to bottom like a chat, the box to
 * ask stays at the foot, and text highlighted in the passage can be attached to a question.
 */
export function ReaderQuestions({ paperId, section, history, onSave, passageRef, collapsible = false, focusEntryId = null }: {
  paperId: string; section: SelectedSection; history: ReaderQuestionEntry[]; onSave: SaveEntry; passageRef: RefObject<HTMLElement | null>;
  /** In the side-by-side pane: start as a compact bar so the passage keeps most of the height. */
  collapsible?: boolean;
  /** A saved question to open on (from a link): the panel opens, shows it even if it is older than the recent ones, and scrolls to it once. */
  focusEntryId?: string | null;
}) {
  const id = useId();
  const rootRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  // The last valid passage selection. A touch tap on a button can clear the native selection before `click`, so the ask uses this.
  const remembered = useRef<RememberedSelection | null>(null);
  const [question, setQuestion] = useState("");
  const [attached, setAttached] = useState<string | null>(null);
  const [live, setLive] = useState<LiveSelection | null>(null);
  const [open, setOpen] = useState(!collapsible);
  const [focusRequest, setFocusRequest] = useState(0);
  const [tooLong, setTooLong] = useState(false);
  const [asking, setAsking] = useState<{ question: string; selection: string | null } | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  // Every opening of the conversation replays it, as a chat does when it loads.
  const [openings, setOpenings] = useState(0);
  const usage = useAiAllowance();
  const { pending, error, ask } = useAsk(paperId, section, onSave);
  const exhausted = allowanceMessage(usage);
  // History arrives newest first; a conversation reads oldest first.
  const thread = [...history].reverse();
  const hidden = showEarlier ? 0 : Math.max(0, thread.length - RECENT_COUNT);
  const visible = thread.slice(hidden);
  const replay = useStreamReplay(visible.map(({ id }) => id), openings);
  // A linked question opens the panel already shown in full, so it is on screen to scroll to rather than waiting to replay.
  const focusIndex = focusEntryId && focusEntryId !== focusedId ? thread.findIndex(({ id: entryId }) => entryId === focusEntryId) : -1;
  if (focusIndex >= 0) {
    setFocusedId(focusEntryId);
    setOpen(true);
    if (focusIndex < hidden) setShowEarlier(true);
    replay.markShown(thread.map(({ id: entryId }) => entryId));
  }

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


  // While text streams in, stay pinned to the bottom, unless you have scrolled up to read something earlier.
  useStickToBottom(threadRef, open);
  // Runs after the pin above, so the linked question, not the newest one, ends up in view.
  useEffect(() => {
    if (focusedId) threadRef.current?.querySelector(`[data-entry-id="${CSS.escape(focusedId)}"]`)?.scrollIntoView({ block: "start" });
  }, [focusedId]);

  async function submit() {
    const text = clampReaderQuestion(question);
    if (exhausted || !text || pending) return;
    const selection = attached;
    // A new question finishes any replay at once, so the new exchange is the one that streams.
    replay.skip();
    setAsking({ question: text, selection });
    setQuestion("");
    setAttached(null);
    const entry = await ask(text, selection, selection ? HIGHLIGHT_CONTEXT : null);
    setAsking(null);
    setOpen(true);
    if (entry) setFreshId(entry.id);
    else { setQuestion(text); setAttached(selection); }
    inputRef.current?.focus();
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

  function suggest(text: string) {
    setQuestion(text);
    setFocusRequest((count) => count + 1);
  }

  const selectedChip = live && live.text !== attached
    ? <button type="button" className={styles.chip} data-uses-selection="" onPointerDown={keepSelection} onMouseDown={keepSelection} onClick={attachRemembered}>Use selected text</button>
    : null;
  const empty = thread.length === 0 && !asking;

  return <section ref={rootRef} className={`${styles.root} ${styles.chat} ${collapsible ? styles.inPane : ""}`} data-open={open || undefined} aria-labelledby={`${id}-title`}>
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
      <button type="button" className={styles.barToggle} aria-expanded={open} aria-controls={open ? `${id}-body` : undefined} onClick={() => { if (!open) setOpenings((count) => count + 1); setOpen((value) => !value); }}>
        <AgentMark />
        <span id={`${id}-title`}>Ask the tutor</span>
        {history.length > 0 && <span className={styles.barCount}>{history.length} question{history.length === 1 ? "" : "s"}</span>}
        <span className={styles.chevron} aria-hidden="true" />
      </button>
      {!open && selectedChip}
    </div>}
    {open && <div id={`${id}-body`} className={styles.body}>
      {!collapsible && <header className={styles.chatHead}>
        <AgentMark />
        <div>
          <h4 id={`${id}-title`} className={styles.title}>Ask the tutor</h4>
          <p className={styles.note}>{`Answers come from “${section.title}” and quote it.`}</p>
        </div>
      </header>}
      <div ref={threadRef} className={styles.thread} role="log" aria-label={`Conversation about ${section.title}`}>
        {replay.replaying && visible.length > 1 && <button type="button" className={styles.skipReplay} onClick={replay.skip}>Show all</button>}
        {hidden > 0 && <button type="button" className={styles.earlierButton} onClick={() => { replay.markShown(thread.slice(0, hidden).map(({ id: entryId }) => entryId)); setShowEarlier(true); }}>{`Show ${hidden} earlier question${hidden === 1 ? "" : "s"}`}</button>}
        {empty && <div className={styles.empty}>
          <p>Ask anything about this section, or highlight words in the passage and ask about them.</p>
          <div className={styles.suggestions}>{SUGGESTIONS.map((text) => <button key={text} type="button" className={styles.suggestion} onClick={() => suggest(text)}>{text}</button>)}</div>
        </div>}
        {visible.map((entry) => <EntryView key={entry.id} entry={entry} phase={replay.phaseOf(entry.id)} speed={entry.id === freshId ? 1 : REPLAY_SPEED} onFinished={() => replay.finish(entry.id)} />)}
        {asking && <PendingTurn question={asking.question} selection={asking.selection} sectionTitle={section.title} />}
      </div>
      {tooLong && <p className={styles.note}>{`Select a shorter passage (up to ${SELECTION_MAX.toLocaleString("en-US")} characters) to ask about it.`}</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {exhausted && <p className={styles.note} role="status">{exhausted}</p>}
      <form className={styles.composer} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        {attached && <div className={styles.attached}>
          <blockquote className={styles.selection}>{attached}</blockquote>
          <button type="button" className={styles.quiet} aria-label="Remove the highlighted text from your question" onClick={() => setAttached(null)}>Remove</button>
        </div>}
        {selectedChip}
        <label htmlFor={`${id}-question`} className={styles.visuallyHidden}>Your question</label>
        <textarea
          id={`${id}-question`}
          ref={inputRef}
          className={styles.composerInput}
          rows={1}
          maxLength={QUESTION_MAX}
          placeholder={attached ? "What would you like to know about this text?" : "Ask about this section"}
          value={question}
          readOnly={pending}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => sendOnEnter(event, () => void submit())}
        />
        <div className={styles.composerFoot}>
          <span className={styles.hint} aria-hidden="true">↵ send · ⇧↵ new line</span>
          <button type="submit" className={styles.send} data-pending={pending || undefined} aria-label={pending ? "Asking" : "Send question"} disabled={pending || !clampReaderQuestion(question) || exhausted !== null}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" /></svg>
            <span className={styles.sendSpin} aria-hidden="true"><i /></span>
          </button>
        </div>
      </form>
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
  const [latestShown, setLatestShown] = useState(false);
  const usage = useAiAllowance();
  const { pending, error, ask } = useAsk(paperId, section, onSave);
  const exhausted = allowanceMessage(usage);

  async function submit() {
    if (exhausted) return;
    const entry = await ask(question, null, context);
    if (entry) { setQuestion(""); setLatestShown(false); setLatest(entry); }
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
    {latest && <div role="status"><EntryView key={latest.id} entry={latest} phase={latestShown ? "done" : "streaming"} onFinished={() => setLatestShown(true)} /></div>}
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
  const [latestShown, setLatestShown] = useState(false);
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
      setLatestShown(false);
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
      <EntryView key={latest.id} entry={latest} phase={latestShown ? "done" : "streaming"} onFinished={() => setLatestShown(true)} />
    </div>}
  </section>;
}
