"use client";

import Image from "next/image";
import { animate, stagger } from "animejs";
import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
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
import StreamText from "./motion/stream-text";
import PassageText from "./passage-text";
import { prefersReducedMotion } from "./motion/reduced-motion";
import Composer from "./harness/composer";
import { ToolRow, UserTurn } from "./harness/turns";
import { useFollowTurn } from "./harness/use-follow-turn";
import hx from "./harness/harness.module.css";
import styles from "./reader-questions.module.css";

type Context = ReaderQuestionRequest["context"];
export type FollowUpContext = { kind: "lesson-choice" | "checkpoint"; label: string };
/** Where a question was asked. The saver drops the entry if that paper is no longer open. */
export type ReaderQuestionTarget = { paperId: string; sectionId: string };
type SaveEntry = (entry: ReaderQuestionEntry, target: ReaderQuestionTarget) => void;

const HIGHLIGHT_CONTEXT: NonNullable<Context> = { kind: "highlight", label: "Highlighted passage" };
/** Rough width of the floating button, so it never hangs past the window's right edge. */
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

  async function ask(rawQuestion: string, selection: string | null, context: Context, place?: string): Promise<ReaderQuestionEntry | null> {
    const question = clampReaderQuestion(rawQuestion);
    if (!question || inFlight.current) return null;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const target: ReaderQuestionTarget = { paperId, sectionId: section.id };
      const answer = await askReaderQuestion({ ...target, question, selection, context });
      const entry: ReaderQuestionEntry = { id: crypto.randomUUID(), askedAt: new Date().toISOString(), question, selection, context, answer, ...(place ? { place } : {}) };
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

/**
 * The tutor's answer. While `streaming`, the text writes itself out first; the sources and notes settle in after it,
 * and `onFinished` fires once everything is shown.
 */
function AnswerView({ entry, streaming = false, onFinished }: { entry: ReaderQuestionEntry; streaming?: boolean; onFinished?: () => void }) {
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
    const animation = animate(pieces, { opacity: [0, 1], translateY: [6, 0], duration: 320, delay: stagger(60), ease: "outCubic", onComplete: () => notifyFinished() });
    return () => { animation.pause(); };
  }, [streaming, textDone]);
  const notCovered = figure ? "This section's text doesn't discuss that directly." : "This section doesn't cover that directly.";
  return <div className={styles.answer}>
    {answer.notInSection && <p className={styles.notice}>{answer.paperEvidence.length > 0 ? "This section only partly covers that." : notCovered}</p>}
    {/* Streams as plain words; once written, the answer shows with its math rendered (T0104). */}
    {textDone || !streaming ? <p className={styles.answerText}><PassageText text={answer.answer} /></p>
      : <StreamText className={styles.answerText} text={answer.answer} play onDone={() => setTextDone(true)} />}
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

/** What the tutor looked at before answering, and what it found, as a tool call. */
function readResult({ answer }: ReaderQuestionEntry) {
  const count = answer.paperEvidence.length;
  return count === 0 ? "No passage in this section answers it" : `${count} passage${count === 1 ? "" : "s"} quoted`;
}

/** One exchange: your question, what the tutor read, then its answer with the paper's own words as numbered sources. */
function EntryView({ entry, sectionTitle, streaming = false, onFinished }: { entry: ReaderQuestionEntry; sectionTitle: string; streaming?: boolean; onFinished?: () => void }) {
  return <article className={styles.turn} data-turn={`ask-${entry.id}`} data-entry-id={entry.id} aria-label={`Question: ${entry.question}`}>
    <UserTurn quote={entry.selection} note={contextNote(entry)}>{entry.question}</UserTurn>
    <div className={hx.agentTurn}>
      <ToolRow state="done" name="Read" arg={entry.figure ? `page ${entry.figure.page}, ${sectionTitle}` : sectionTitle} result={readResult(entry)} />
      <AnswerView entry={entry} streaming={streaming} onFinished={onFinished} />
      {!streaming && <AnswerFlag entry={entry} />}
    </div>
  </article>;
}

/** Kept apart from the answer text, so opening it doesn't re-announce the answer. */
function AnswerFlag({ entry }: { entry: ReaderQuestionEntry }) {
  return <div className={styles.flag} aria-live="off"><ContentFlag itemKind="reader_answer" sourceId={entry.id} label="answer" /></div>;
}

/** Starting points for an empty conversation. Choosing one fills the box; nothing is sent until you send it. */
const SUGGESTIONS = [
  { label: "Summarize", text: "Summarize this section in two sentences." },
  { label: "Hardest term", text: "Explain the hardest term here in plain words." },
  { label: "Main evidence", text: "What evidence supports the main claim?" },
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

/** Where to float "Ask about this": under the end of the remembered range, or nowhere once it is scrolled out of the passage. */
function floatPosition(remembered: RememberedSelection, passage: HTMLElement): LiveSelection["position"] {
  const rects = remembered.range.getClientRects();
  const end = rects.length ? rects[rects.length - 1] : remembered.range.getBoundingClientRect();
  const bounds = passage.getBoundingClientRect();
  if (end.bottom <= bounds.top || end.top >= bounds.bottom) return null;
  return { top: Math.min(end.bottom, bounds.bottom) + 6, left: Math.max(8, Math.min(end.right - FLOAT_WIDTH / 2, window.innerWidth - FLOAT_WIDTH - 8)) };
}

/** Keeps a press on the control from clearing the native selection (mouse and touch). */
function keepSelection(event: { preventDefault: () => void }) { event.preventDefault(); }

/** The checkpoint question the composer can answer. The composer writes to the saved draft, so nothing typed is lost. */
export type AnswerDraft = {
  /** Changes with the question, so a mode chosen for one question doesn't carry over to the next. */
  id: string; label: string; value: string; maxLength: number; grading: boolean; graded: boolean; editing: boolean;
  onChange: (value: string) => void; onSubmit: () => void;
};

/** Part of the thread. Questions asked at `place` show right after it. */
export type ThreadPart = { place: string; content: ReactNode };

/**
 * A unit as one session: the lesson, your questions and your graded answers in a single thread, with one composer
 * under it. The composer answers the open checkpoint question or asks the tutor about the section, and text
 * highlighted in the passage can be attached to a question.
 */
export function UnitSession({ paperId, section, history, onSave, passageRef, focusEntryId = null, parts, end, place, turn, turnRequest, answer, askContext = null, plan, disabled = false, onAttach }: {
  paperId: string; section: SelectedSection; history: ReaderQuestionEntry[]; onSave: SaveEntry; passageRef: RefObject<HTMLElement | null>;
  /** A saved question to open on (from a link); the thread scrolls to it once. */
  focusEntryId?: string | null;
  parts: ThreadPart[];
  /** Always last in the thread: the next step. */
  end?: ReactNode;
  /** Where a question asked now belongs. */
  place: string;
  /** The `data-turn` to bring into view, and a counter that asks for it again. */
  turn: string | null; turnRequest: number;
  answer: AnswerDraft | null;
  /** Sent with a question that has no highlighted text, for example the feedback just shown. */
  askContext?: FollowUpContext | null;
  plan?: ReactNode;
  /** While the lesson is still being prepared there is nothing to ask about yet. */
  disabled?: boolean;
  /** Highlighted text was attached, so a panel covering the composer can close. */
  onAttach?: () => void;
}) {
  const id = useId();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // The last valid passage selection. A touch tap on a button can clear the native selection before `click`, so the ask uses this.
  const remembered = useRef<RememberedSelection | null>(null);
  const [question, setQuestion] = useState("");
  const [attached, setAttached] = useState<string | null>(null);
  const [live, setLive] = useState<LiveSelection | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const [tooLong, setTooLong] = useState(false);
  const [asking, setAsking] = useState<{ question: string; selection: string | null; place: string } | null>(null);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [modeChoice, setModeChoice] = useState<{ id: string; mode: "answer" | "ask" } | null>(null);
  const usage = useAiAllowance();
  const { pending, error, ask } = useAsk(paperId, section, onSave);
  const exhausted = allowanceMessage(usage);
  const chosen = answer && modeChoice?.id === answer.id ? modeChoice.mode : null;
  const mode = !answer ? "ask" : chosen ?? (answer.graded && !answer.editing ? "ask" : "answer");

  // The turn on screen: whichever was asked for last, the lesson's current step or a question of yours.
  const wanted = `${turn}:${turnRequest}`;
  const [follow, setFollow] = useState({ turn: focusEntryId ? `ask-${focusEntryId}` : turn, count: 0 });
  const [lastWanted, setLastWanted] = useState(wanted);
  const [lastFocusEntry, setLastFocusEntry] = useState(focusEntryId);
  if (wanted !== lastWanted) { setLastWanted(wanted); setFollow((current) => ({ turn, count: current.count + 1 })); }
  if (focusEntryId !== lastFocusEntry) {
    setLastFocusEntry(focusEntryId);
    if (focusEntryId) setFollow((current) => ({ turn: `ask-${focusEntryId}`, count: current.count + 1 }));
  }
  useFollowTurn(scrollerRef, follow.turn, follow.count);

  useEffect(() => {
    // The passage opens and closes with the side panel, so each event reads the one on screen.
    const show = () => {
      const current = remembered.current;
      const passage = passageRef.current;
      setLive(current && passage ? { text: current.text, position: floatPosition(current, passage) } : null);
    };
    // Only a new valid selection replaces the remembered one; a collapsed or outside selection keeps it.
    const onSelectionChange = () => {
      const passage = passageRef.current;
      if (!passage) return;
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
    const onMove = () => { if (remembered.current) show(); };
    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    // Capture, so scrolling the passage or the thread moves the button with the text it belongs to.
    document.addEventListener("scroll", onMove, { capture: true, passive: true });
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", onMove, { capture: true });
      window.removeEventListener("resize", onMove);
    };
  }, [passageRef]);

  useEffect(() => { if (focusRequest) inputRef.current?.focus(); }, [focusRequest]);
  // A new question, or "Edit answer", puts the cursor in the composer. "Next question" is gone by then, so focus has
  // dropped to the page; focus that is anywhere else is left alone.
  const answerId = answer?.id ?? null;
  const editingAnswer = answer?.editing ?? false;
  const lastAnswerId = useRef(answerId);
  useEffect(() => {
    const moved = lastAnswerId.current !== answerId;
    lastAnswerId.current = answerId;
    const input = inputRef.current;
    if (!input || !answerId || !(editingAnswer || (moved && document.activeElement === document.body))) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }, [answerId, editingAnswer]);

  async function submitQuestion() {
    const text = clampReaderQuestion(question);
    if (exhausted || !text || pending || disabled) return;
    const selection = attached;
    setStreamingId(null);
    setAsking({ question: text, selection, place });
    setFollow((current) => ({ turn: "asking", count: current.count + 1 }));
    setQuestion("");
    setAttached(null);
    const entry = await ask(text, selection, selection ? HIGHLIGHT_CONTEXT : askContext, place);
    setAsking(null);
    if (entry) { setStreamingId(entry.id); setFollow((current) => ({ turn: `ask-${entry.id}`, count: current.count + 1 })); }
    // Anything typed while waiting stays; otherwise the failed question comes back to be sent again.
    else { setQuestion((current) => current || text); setAttached((current) => current ?? selection); }
  }

  function chooseMode(next: "answer" | "ask") {
    if (answer) setModeChoice({ id: answer.id, mode: next });
    setFocusRequest((count) => count + 1);
  }

  /** Attaches the remembered selection, then forgets it so the floating button goes away. */
  function attachRemembered() {
    const current = remembered.current;
    if (!current) return;
    remembered.current = null;
    setLive(null);
    setAttached(current.text);
    onAttach?.();
    chooseMode("ask");
  }

  // History arrives newest first; a thread reads oldest first. A question whose place isn't shown goes to the last part.
  const lessonPlaces = parts.filter(({ place: name }) => !name.startsWith("question-"));
  const entriesAt = (name: string, isLast: boolean) => [...history].reverse().filter((entry) => {
    const at = entry.place ?? lessonPlaces.at(-1)?.place ?? parts.at(-1)?.place;
    return at === name || (isLast && !parts.some((part) => part.place === at));
  });
  const empty = history.length === 0 && !asking;
  const answering = mode === "answer" && answer !== null;

  return <div className={hx.session}>
    {live?.position && <button
      type="button"
      className={hx.float}
      style={{ top: live.position.top, left: live.position.left }}
      data-uses-selection=""
      onPointerDown={keepSelection}
      onMouseDown={keepSelection}
      onClick={attachRemembered}
    >Ask about this</button>}
    <div ref={scrollerRef} className={hx.scroller}>
      <div className={hx.column}>
        {parts.map((part, index) => <div key={part.place} className={styles.part} data-turn={part.place}>
          {part.content}
          {entriesAt(part.place, index === parts.length - 1).map((entry) => <EntryView key={entry.id} entry={entry} sectionTitle={section.title} streaming={entry.id === streamingId} onFinished={() => setStreamingId(null)} />)}
          {asking && (asking.place === part.place || (index === parts.length - 1 && !parts.some(({ place: name }) => name === asking.place))) && <div className={styles.turn} data-turn="asking">
            <UserTurn quote={asking.selection}>{asking.question}</UserTurn>
            <ToolRow state="running" name="Read" arg={section.title} result="Looking for what the paper says…" />
          </div>}
        </div>)}
        {end}
        <p role="status" className={hx.visuallyHidden}>{asking ? "The tutor is reading the section…" : streamingId ? "The tutor answered." : ""}</p>
      </div>
    </div>
    <div className={hx.dock}>
      {plan}
      {tooLong && <p className={hx.dockInfo}>{`Select a shorter passage (up to ${SELECTION_MAX.toLocaleString("en-US")} characters) to ask about it.`}</p>}
      {error && !pending && <p className={hx.dockAlert} role="alert">{error}</p>}
      {exhausted && <p className={hx.dockInfo} role="status">{exhausted}</p>}
      <Composer
        id={`${id}-composer`}
        inputRef={inputRef}
        label={answering ? answer.label : "Ask the tutor about this section"}
        value={answering ? answer.grading ? "" : answer.value : question}
        onChange={answering ? answer.onChange : setQuestion}
        onSubmit={answering ? answer.onSubmit : () => void submitQuestion()}
        maxLength={answering ? answer.maxLength : QUESTION_MAX}
        placeholder={answering ? answer.grading ? "Grading your answer…" : "Answer in your own words" : attached ? "What would you like to know about this text?" : askContext ? "Still unsure? Ask about this feedback" : "Ask about this section"}
        sendLabel={answering ? "Submit answer for grading" : "Send question"}
        busy={answering ? answer.grading : pending}
        readOnly={answering ? answer.grading : false}
        canSend={answering ? answer.value.trim().length > 0 && !answer.graded : !disabled && clampReaderQuestion(question).length > 0 && exhausted === null}
        tone={answering ? "answer" : undefined}
        attached={!answering && attached ? <div className={hx.attached}>
          <blockquote className={hx.userQuote}>{attached}</blockquote>
          <button type="button" className={hx.link} aria-label="Remove the highlighted text from your question" onClick={() => setAttached(null)}>Remove</button>
        </div> : null}
        controls={<>
          {answer && (!answer.graded || answer.editing) && <span role="group" aria-label="What the composer does" className={hx.controlsStart}>
            <button type="button" className={hx.chip} aria-pressed={answering} onClick={() => chooseMode("answer")}>{answer.label}</button>
            <button type="button" className={hx.chip} aria-pressed={!answering} onClick={() => chooseMode("ask")}>Ask the tutor</button>
          </span>}
          {!answer && !disabled && empty && !question && SUGGESTIONS.map(({ label, text }) => <button key={label} type="button" className={hx.chip} onClick={() => { setQuestion(text); setFocusRequest((count) => count + 1); }}>{label}</button>)}
          {live && live.text !== attached && <button type="button" className={hx.chip} data-uses-selection="" onPointerDown={keepSelection} onMouseDown={keepSelection} onClick={attachRemembered}>Use selected text</button>}
        </>}
      />
    </div>
  </div>;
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
    {latest && <div role="status"><EntryView key={latest.id} entry={latest} sectionTitle={section.title} streaming={!latestShown} onFinished={() => setLatestShown(true)} /></div>}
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
      <h3 id={`${id}-title`} className={styles.title}>{`Ask about this region of page ${crop.page}`}</h3>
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
      <EntryView key={latest.id} entry={latest} sectionTitle={section.title} streaming={!latestShown} onFinished={() => setLatestShown(true)} />
    </div>}
  </section>;
}
