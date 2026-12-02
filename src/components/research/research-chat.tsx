"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useId, useImperativeHandle, useReducer, useRef, useState, type Ref } from "react";
import { useStreamReplay, type StreamPhase } from "../motion/use-stream-replay";
import { useStickToBottom } from "../motion/use-stick-to-bottom";
import { MAX_QUESTION_CHARS, type ApiError, type Conversation, type ConversationDetail, type ResearchMessage } from "../../lib/research/contracts";
import { newestAfterRequestedFailure, requestedConversationFor, researchChatHref, researchPaperHref } from "../../lib/paper-threads";
import { notifyAiUsageChanged } from "../../lib/usage-events";
import { isImeComposing } from "../../lib/ime-enter";
import { answerView, evidenceSource } from "./answer-view";
import { EMPTY_CHAT, chatReducer, isAskActive, type AskState, type EvidenceSummary } from "./ask-state";
import { MessageStreamFormatError } from "./message-stream";
import { isAbortError, pollUntil } from "./polling";
import ResearchAnswer, { type JumpChip } from "./research-answer";
import {
  NETWORK_ERROR, ResearchRequestError, createConversation, fetchConversation, fetchConversations, fetchMessage, fetchOlderMessages,
  postQuestion,
} from "./research-api";
import ShinyText from "../motion/shiny-text";
import styles from "./research-workspace.module.css";
import { useCommittedSelect } from "../use-committed-select";

/** How long a lost stream is recovered by polling the stored message: past its 180 s lease (T0051), it reads final. */
const RECOVERY_LIMIT_MS = 200_000;

type LoadState = { status: "loading" } | { status: "ready" } | { status: "error"; message: string };

function messageOf(error: unknown): string {
  return error instanceof ResearchRequestError ? error.message : NETWORK_ERROR.error;
}

function retryHint(error: ApiError): string {
  if (error.retryAfterSeconds === undefined) return "";
  const minutes = Math.ceil(error.retryAfterSeconds / 60);
  return minutes <= 1 ? " You can ask again in about a minute." : ` You can ask again in about ${minutes} minutes.`;
}

function liveText(ask: AskState): string {
  switch (ask.phase) {
    case "sending": return "Sending your question…";
    case "recovering": return "The connection dropped. Checking for the saved answer…";
    case "streaming":
      if (ask.stage === "generating") return "Writing the answer from the passages found…";
      if (ask.stage === "validating") return "Checking every citation against the paper…";
      if (ask.evidence.length > 0) return `Reading ${ask.evidence.length} passage${ask.evidence.length === 1 ? "" : "s"}…`;
      return "Searching the paper…";
    case "complete": return "Answer ready.";
    case "interrupted":
    case "failed":
    case "cancelled":
      return ask.error?.error ?? "The question was not answered.";
  }
}

/** The four things the tutor does for every question, in order. */
const STEPS = ["Search the paper", "Read the passages found", "Write the answer", "Check every citation"] as const;

function currentStep(ask: AskState): number {
  if (ask.phase !== "streaming") return 0;
  if (ask.stage === "validating") return 3;
  if (ask.stage === "generating") return 2;
  return ask.evidence.length > 0 ? 1 : 0;
}

/** Shows the tutor's progress through its steps while an answer is on its way. The live region says the same in words. */
function AgentSteps({ ask }: { ask: AskState }) {
  const step = currentStep(ask);
  return (
    <ol className={styles.steps} aria-hidden="true">
      {STEPS.map((label, index) => (
        <li key={label} data-state={index < step ? "done" : index === step ? "current" : undefined}>
          <span className={styles.stepName}>{index === step ? <ShinyText>{index === 1 && ask.evidence.length > 0 ? `Reading ${ask.evidence.length} passage${ask.evidence.length === 1 ? "" : "s"}` : label}</ShinyText> : label}</span>
          {index === 1 && ask.evidence.length > 0 && <PassagesFound evidence={ask.evidence} />}
        </li>
      ))}
    </ol>
  );
}

/** The search step's result: how many passages it found and where they are, as a tool result line. */
function PassagesFound({ evidence }: { evidence: readonly EvidenceSummary[] }) {
  const places = evidence.map((item) => evidenceSource(item)).filter((place): place is string => place !== null);
  const shown = places.slice(0, 3);
  return (
    <span className={styles.toolResult}>
      {evidence.length} passage{evidence.length === 1 ? "" : "s"} found{shown.length > 0 ? `: ${shown.join("; ")}` : ""}{places.length > shown.length ? `; and ${places.length - shown.length} more` : ""}
    </span>
  );
}

/** Once a live answer is in, the search it came from stays above it as a finished tool call. */
function SearchRecord({ evidence }: { evidence: readonly EvidenceSummary[] }) {
  if (evidence.length === 0) return null;
  return (
    <p className={styles.toolCall} data-state="done">
      <span className={styles.stepName}>Searched the paper</span>
      <PassagesFound evidence={evidence} />
    </p>
  );
}

/** Starting points for a new conversation. Choosing one fills the box; nothing is sent until you send it. */
const SUGGESTIONS = [
  "What problem does this paper solve?",
  "What are the main results, with page numbers?",
  "Which limitations do the authors admit?",
];

function conversationLabel(conversation: Conversation): string {
  return conversation.title ?? `Started ${new Date(conversation.createdAt).toLocaleString()}`;
}

type EntryProps = {
  question: string;
  paperVersionId: string;
  onJump: (chip: JumpChip) => void;
  /** From the conversation replay: waiting entries are not drawn yet; the streaming one writes its answer out. */
  phase: StreamPhase;
  speed: number;
  onFinished: () => void;
};

/** How fast a loaded conversation replays, relative to a new answer. */
const REPLAY_SPEED = 1.5;

/** An entry with nothing to write out (a failure, a pending answer) finishes its turn in the replay at once. */
function useFinishWithoutText(phase: StreamPhase, hasText: boolean, onFinished: () => void) {
  const finish = useEffectEvent(onFinished);
  useEffect(() => { if (phase === "streaming" && !hasText) finish(); }, [phase, hasText]);
}

function StoredEntry({ message, onCheck, ...props }: EntryProps & { message: ResearchMessage; onCheck: (messageId: string) => void }) {
  const hasText = message.status === "complete" && message.answer !== null && message.answer !== undefined;
  useFinishWithoutText(props.phase, hasText, props.onFinished);
  if (props.phase === "waiting") return null;
  return (
    <article className={styles.entry}>
      <p className={styles.question}><span className={styles.visuallyHidden}>You asked: </span>{props.question}</p>
      <div className={styles.agentTurn}>
        <div className={styles.agentBody}>
          {message.status === "complete" && message.answer && <ResearchAnswer view={answerView(message.answer, { paperVersionId: props.paperVersionId, warning: message.warning })} onJump={props.onJump} streaming={props.phase === "streaming"} speed={props.speed} onFinished={props.onFinished} />}
          {message.status === "pending" && <div className={styles.notice}>
            <p>This question was still being answered when the page loaded.</p>
            <button type="button" className={styles.secondary} onClick={() => onCheck(message.id)}>Check again</button>
          </div>}
          {(message.status === "failed" || message.status === "cancelled") && <p className={styles.error}>{message.error?.error ?? "This question was not answered."}</p>}
        </div>
      </div>
    </article>
  );
}

function LiveEntry({ ask, onRetry, onAskAgain, ...props }: EntryProps & { ask: AskState; onRetry: () => void; onAskAgain: () => void }) {
  const evidence: readonly EvidenceSummary[] = ask.evidence;
  // Still working: the turn waits for its answer. Ended without one: nothing to write out.
  useFinishWithoutText(props.phase, ask.answer !== null || isAskActive(ask), props.onFinished);
  if (props.phase === "waiting") return null;
  return (
    <article className={styles.entry} aria-busy={isAskActive(ask) || undefined}>
      <p className={styles.question}><span className={styles.visuallyHidden}>You asked: </span>{props.question}</p>
      <div className={styles.agentTurn}>
        <div className={styles.agentBody}>
      {ask.answer && <SearchRecord evidence={evidence} />}
      {isAskActive(ask) && !ask.answer && (ask.phase === "streaming" || ask.phase === "sending" ? <AgentSteps ask={ask} /> : <p className={styles.thinking}><ShinyText>{liveText(ask)}</ShinyText></p>)}
      {ask.answer && <ResearchAnswer view={answerView(ask.answer, { paperVersionId: props.paperVersionId, warning: ask.warning, evidence })} onJump={props.onJump} streaming={props.phase === "streaming"} speed={props.speed} onFinished={props.onFinished} />}
      {isAskActive(ask) && ask.answer && <p className={styles.thinking}><ShinyText>{liveText(ask)}</ShinyText></p>}
      {ask.phase === "interrupted" && <div className={styles.error}>
        <p>{ask.error?.error}</p>
        <button type="button" className={styles.secondary} onClick={onRetry}>Try again</button>
      </div>}
      {(ask.phase === "failed" || ask.phase === "cancelled") && <div className={ask.phase === "cancelled" ? styles.notice : styles.error}>
        <p>{ask.error?.error ?? "The question was not answered."}{ask.error ? retryHint(ask.error) : ""}</p>
        <button type="button" className={styles.secondary} onClick={onAskAgain}>Edit and ask again</button>
      </div>}
        </div>
      </div>
    </article>
  );
}

type ComposerHandle = {
  /** Puts `text` in the box and focuses it. */
  fill: (text: string) => void;
  focus: () => void;
};

/**
 * The question box with its own draft (T0100), so typing re-renders only the box and not the conversation above it.
 * `onAsk` gets the trimmed question and returns true when it was sent, which empties the box.
 */
function Composer({ ref, id, hintId, askable, readable, active, disabled, stopLabel, formError, onClearError, onAsk, onStop }: {
  ref: Ref<ComposerHandle>;
  id: string;
  hintId: string;
  askable: boolean;
  readable: boolean;
  active: boolean;
  disabled: boolean;
  stopLabel: string;
  formError: string | null;
  onClearError: () => void;
  onAsk: (question: string) => boolean;
  onStop: () => void;
}) {
  const [draft, setDraft] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({
    fill(text) { setDraft(text); textareaRef.current?.focus(); },
    focus() { textareaRef.current?.focus(); },
  }), []);

  function submit() {
    if (onAsk(draft.trim())) setDraft("");
  }

  return (
    <form className={styles.askForm} noValidate onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <label className={styles.visuallyHidden} htmlFor={`${id}-question`}>Your question</label>
      <textarea
        ref={textareaRef}
        id={`${id}-question`}
        className={styles.textarea}
        value={draft}
        maxLength={MAX_QUESTION_CHARS}
        disabled={!askable}
        placeholder={askable ? "What does the paper claim about…?" : readable ? "Questions open when indexing finishes" : "Questions open once the paper is processed"}
        aria-describedby={formError ? `${id}-error ${hintId}` : hintId}
        aria-invalid={formError ? true : undefined}
        onChange={(event) => { setDraft(event.currentTarget.value); if (formError !== null) onClearError(); }}
        rows={1}
        onKeyDown={(event) => {
          // Enter sends, as chats do; Shift+Enter adds a line. Never while an IME is composing a word.
          if (event.key === "Enter" && !event.shiftKey && !isImeComposing(event.nativeEvent)) {
            event.preventDefault();
            submit();
          }
        }}
      />
      {formError && <p id={`${id}-error`} className={styles.error} role="alert">{formError}</p>}
      <div className={styles.askActions}>
        <span className={styles.counter} aria-hidden="true"><span>↵ send</span><span>⇧↵ new line</span><span>{draft.length} / {MAX_QUESTION_CHARS}</span></span>
        {active && <button type="button" className={styles.secondary} onClick={onStop}>{stopLabel}</button>}
        <button type="submit" className={styles.send} data-pending={active || undefined} disabled={disabled} aria-label={active ? "Answering" : "Send question"}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" /></svg>
          <span className={styles.sendSpin} aria-hidden="true"><i /></span>
        </button>
      </div>
    </form>
  );
}

/**
 * The chat panel (T0053; plan §8.7, §10.2). It opens the paper's most recent conversation (or creates one on the
 * first question), asks with a fresh `requestId`, renders the NDJSON stream as it arrives, stops on request
 * (AbortController), and recovers a lost stream by polling the stored message.
 */
export default function ResearchChat({ paperVersionId, initialConversationId = null, askable, readable, onJump }: {
  paperVersionId: string;
  initialConversationId?: string | null;
  askable: boolean;
  readable: boolean;
  onJump: (chip: JumpChip) => void;
}) {
  const id = useId();
  const router = useRouter();
  const [chat, dispatch] = useReducer(chatReducer, EMPTY_CHAT);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [switching, setSwitching] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const composerRef = useRef<ComposerHandle>(null);
  // Applies on Enter or blur when arrowed through, not on each step (T0112, F147).
  const conversationSelect = useCommittedSelect(chat.conversationId ?? "", (conversationId) => void openConversation(conversationId));
  const entriesRef = useRef<HTMLDivElement>(null);
  const last = chat.asked.at(-1);
  const active = isAskActive(last);
  // Loading or switching a conversation replays it, message by message; questions asked now stream at full pace.
  const replay = useStreamReplay([...chat.history.map(({ id: messageId }) => messageId), ...chat.asked.map(({ requestId }) => requestId)], chat.conversationId ?? "new");

  useEffect(() => () => abortRef.current?.abort(), []);

  // A `?conversation=` that names the chat already shown (the picker keeps the URL in step) needs no reload.
  const alreadyShown = useEffectEvent((requestedId: string | null) => load.status === "ready" && requestedId === chat.conversationId);

  const showFallbackInUrl = useEffectEvent((conversationId: string | null) => showInUrl(conversationId));

  useEffect(() => {
    if (alreadyShown(initialConversationId)) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const page = await fetchConversations(paperVersionId, controller.signal);
        setConversations(page.items);
        // A linked chat opens first when it belongs to this paper; a missing or foreign one quietly opens the newest chat.
        let requested: ConversationDetail | null = null;
        if (initialConversationId) {
          try {
            requested = await fetchConversation(initialConversationId, controller.signal);
          } catch (requestError: unknown) {
            if (!(requestError instanceof ResearchRequestError && newestAfterRequestedFailure(requestError.status))) throw requestError;
          }
        }
        const latest = page.items[0];
        const opensRequested = requested !== null && requestedConversationFor(requested, paperVersionId) !== null;
        if (requested && opensRequested) dispatch({ type: "conversation_loaded", detail: requested });
        else if (latest) dispatch({ type: "conversation_loaded", detail: await fetchConversation(latest.id, controller.signal) });
        setLoad({ status: "ready" });
        // A missing or foreign link opened the newest chat (or none): the address names what is open instead.
        if (initialConversationId && !opensRequested) showFallbackInUrl(latest?.id ?? null);
      } catch (loadError: unknown) {
        if (!isAbortError(loadError)) setLoad({ status: "error", message: messageOf(loadError) });
      }
    })();
    return () => controller.abort();
  }, [paperVersionId, initialConversationId, loadAttempt]);

  /** Keeps `?conversation=` naming the open chat, so a sidebar link to another chat opens it and a reload reopens this one. */
  function showInUrl(conversationId: string | null) {
    router.replace(conversationId ? researchChatHref(paperVersionId, conversationId) : researchPaperHref(paperVersionId), { scroll: false });
  }

  // Follow the newest message as it arrives and as answers write themselves out, unless you scroll up to read.
  useStickToBottom(entriesRef, load.status === "ready");

  async function recover(messageId: string, requestId: string, signal: AbortSignal) {
    const message = await pollUntil({ poll: (pollSignal) => fetchMessage(messageId, pollSignal), isDone: (stored) => stored.status !== "pending", signal, limitMs: RECOVERY_LIMIT_MS });
    dispatch(message ? { type: "ask_recovered", requestId, message } : { type: "ask_recovery_gave_up", requestId });
  }

  async function run(requestId: string, question: string) {
    const controller = new AbortController();
    abortRef.current = controller;
    const seen: { messageId: string | null; final: boolean } = { messageId: null, final: false };
    try {
      let conversationId = chat.conversationId;
      if (!conversationId) {
        const conversation = await createConversation(paperVersionId, controller.signal);
        conversationId = conversation.id;
        dispatch({ type: "conversation_created", conversationId });
        setConversations((current) => [conversation, ...current.filter((item) => item.id !== conversation.id)]);
        showInUrl(conversationId);
      }
      try {
        await postQuestion(conversationId, { requestId, question }, controller.signal, (event) => {
          if (event.type === "accepted") seen.messageId = event.messageId;
          if (event.type === "complete" || event.type === "error") seen.final = true;
          dispatch({ type: "ask_event", requestId, event });
        });
      } catch (streamError: unknown) {
        // A broken stream after acceptance is recovered by message ID like a dropped one.
        if (!(streamError instanceof MessageStreamFormatError) || !seen.messageId) throw streamError;
      }
      if (!seen.final) {
        dispatch({ type: "ask_stream_ended", requestId });
        if (seen.messageId) await recover(seen.messageId, requestId, controller.signal);
      }
    } catch (askError: unknown) {
      if (isAbortError(askError)) dispatch({ type: "ask_cancelled", requestId });
      else if (askError instanceof ResearchRequestError) dispatch({ type: "ask_request_failed", requestId, error: askError.apiError, retryable: askError.status === 0 || askError.status >= 500 });
      else dispatch({ type: "ask_request_failed", requestId, error: { code: "STREAM_UNREADABLE", error: "The answer could not be read. Try again; it will not be answered twice." }, retryable: true });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      notifyAiUsageChanged();
    }
  }

  /** Returns true when the question was sent, so the composer empties its box. */
  function ask(question: string): boolean {
    if (!question) {
      setFormError("Type a question first.");
      composerRef.current?.focus();
      return false;
    }
    if (active || !askable) return false;
    // A new question finishes any replay at once, so the new exchange is the one that streams.
    replay.skip();
    const requestId = crypto.randomUUID();
    dispatch({ type: "ask_started", requestId, question });
    setFormError(null);
    void run(requestId, question);
    return true;
  }

  function retry(target: AskState) {
    if (active) return;
    dispatch({ type: "ask_retried", requestId: target.requestId });
    void run(target.requestId, target.question);
  }

  function askAgain(target: AskState) {
    composerRef.current?.fill(target.question);
  }

  async function openConversation(conversationId: string) {
    if (active) return;
    if (!conversationId) {
      dispatch({ type: "new_conversation" });
      showInUrl(null);
      composerRef.current?.focus();
      return;
    }
    setSwitching(true);
    try {
      dispatch({ type: "conversation_loaded", detail: await fetchConversation(conversationId) });
      showInUrl(conversationId);
    } catch (switchError: unknown) {
      setFormError(messageOf(switchError));
    } finally {
      setSwitching(false);
    }
  }

  async function loadOlder() {
    if (!chat.conversationId || chat.nextBefore === null) return;
    setLoadingOlder(true);
    try {
      dispatch({ type: "older_loaded", page: await fetchOlderMessages(chat.conversationId, chat.nextBefore) });
    } catch (olderError: unknown) {
      setFormError(messageOf(olderError));
    } finally {
      setLoadingOlder(false);
    }
  }

  async function checkStored(messageId: string) {
    try {
      dispatch({ type: "history_message", message: await fetchMessage(messageId) });
    } catch (checkError: unknown) {
      setFormError(messageOf(checkError));
    }
  }

  const empty = chat.history.length === 0 && chat.asked.length === 0;
  const disabled = !askable || active || load.status !== "ready" || switching;
  const hintId = `${id}-hint`;
  return (
    <section className={styles.chat} aria-labelledby={`${id}-heading`}>
      <div className={styles.chatHeader}>
        <h2 id={`${id}-heading`} className={styles.sectionTitle}>Ask the tutor</h2>
        {conversations.length > 0 && <>
          <label className={styles.visuallyHidden} htmlFor={`${id}-conversation`}>Conversation</label>
          <select id={`${id}-conversation`} className={styles.select} disabled={active || switching} {...conversationSelect}>
            <option value="">New conversation</option>
            {conversations.map((conversation) => <option key={conversation.id} value={conversation.id}>{conversationLabel(conversation)}</option>)}
          </select>
        </>}
      </div>

      <div ref={entriesRef} className={styles.entries}>
        {load.status === "loading" && <p className={styles.working} role="status">Loading your conversation…</p>}
        {load.status === "error" && <div className={styles.error} role="alert">
          <p>{load.message}</p>
          <button type="button" className={styles.secondary} onClick={() => { setLoad({ status: "loading" }); setLoadAttempt((count) => count + 1); }}>Try again</button>
        </div>}
        {chat.nextBefore !== null && <p><button type="button" className={styles.textButton} disabled={loadingOlder} onClick={() => void loadOlder()}>{loadingOlder ? "Loading…" : "Show earlier questions"}</button></p>}
        {load.status === "ready" && empty && <div className={styles.empty}>
          <p>{askable ? "Ask anything about the paper. Answers quote the paper and link each claim to its place in the PDF." : "Questions open when the paper finishes indexing."}</p>
          {askable && <div className={styles.suggestions}>{SUGGESTIONS.map((text) => <button key={text} type="button" className={styles.suggestion} onClick={() => { composerRef.current?.fill(text); setFormError(null); }}>{text}</button>)}</div>}
        </div>}
        {replay.replaying && chat.history.length > 1 && <button type="button" className={styles.skipReplay} onClick={replay.skip}>Show all</button>}
        {chat.history.map((message) => <StoredEntry key={message.id} message={message} question={message.question} paperVersionId={paperVersionId} onJump={onJump} onCheck={(messageId) => void checkStored(messageId)} phase={replay.phaseOf(message.id)} speed={REPLAY_SPEED} onFinished={() => replay.finish(message.id)} />)}
        {chat.asked.map((item) => <LiveEntry key={item.requestId} ask={item} question={item.question} paperVersionId={paperVersionId} onJump={onJump} onRetry={() => retry(item)} onAskAgain={() => askAgain(item)} phase={replay.phaseOf(item.requestId)} speed={1} onFinished={() => replay.finish(item.requestId)} />)}
      </div>
      <p className={styles.visuallyHidden} role="status" aria-live="polite">{last ? liveText(last) : ""}</p>

      <Composer
        ref={composerRef}
        id={id}
        hintId={hintId}
        askable={askable}
        readable={readable}
        active={active}
        disabled={disabled}
        stopLabel={last?.phase === "recovering" ? "Stop waiting" : "Stop"}
        formError={formError}
        onClearError={() => setFormError(null)}
        onAsk={ask}
        onStop={() => abortRef.current?.abort()}
      />
      <p id={hintId} className={styles.note}>
          Enter sends, Shift+Enter adds a line. Your question and the passages found for it are sent to Google&apos;s Gemini API on its unpaid tier, where Google may use them to improve its products and people may review them. Don&apos;t include confidential or personal information. <Link href="/data-handling">How your data is handled</Link>
      </p>
    </section>
  );
}
