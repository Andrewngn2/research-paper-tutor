"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useId, useImperativeHandle, useReducer, useRef, useState, type ReactNode, type Ref } from "react";
import { useStickToBottom } from "../motion/use-stick-to-bottom";
import { MAX_QUESTION_CHARS, type ApiError, type Conversation, type ConversationDetail, type ResearchMessage } from "../../lib/research/contracts";
import { newestAfterRequestedFailure, requestedConversationFor, researchChatHref, researchPaperHref } from "../../lib/paper-threads";
import { notifyAiUsageChanged } from "../../lib/usage-events";
import { answerView, evidenceSource } from "./answer-view";
import { EMPTY_CHAT, chatReducer, isAskActive, type AskState, type EvidenceSummary } from "./ask-state";
import { MessageStreamFormatError } from "./message-stream";
import { isAbortError, pollUntil } from "./polling";
import ResearchAnswer, { type JumpChip } from "./research-answer";
import {
  NETWORK_ERROR, ResearchRequestError, createConversation, fetchConversation, fetchConversations, fetchMessage, fetchOlderMessages,
  postQuestion,
} from "./research-api";
import Composer from "../harness/composer";
import hx from "../harness/harness.module.css";
import { ToolRow, UserTurn } from "../harness/turns";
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

function passageCount(count: number): string {
  return `${count} passage${count === 1 ? "" : "s"}`;
}

/** Where the passages found are, for the search row's result line. */
function passagePlaces(evidence: readonly EvidenceSummary[]): string {
  const places = evidence.map((item) => evidenceSource(item)).filter((place): place is string => place !== null);
  const shown = places.slice(0, 3);
  return `${passageCount(evidence.length)} found${shown.length > 0 ? `: ${shown.join("; ")}` : ""}${places.length > shown.length ? `; and ${places.length - shown.length} more` : ""}`;
}

/** What the tutor is doing for a question, one tool call at a time. The live region says the same in words. */
function AgentSteps({ ask }: { ask: AskState }) {
  const searching = ask.phase === "sending" || (ask.stage !== "generating" && ask.stage !== "validating" && ask.evidence.length === 0);
  if (ask.phase === "recovering") return <div aria-hidden="true"><ToolRow state="running" name="Reconnect" result={liveText(ask)} /></div>;
  return (
    <div className={styles.steps} aria-hidden="true">
      <ToolRow state={searching ? "running" : "done"} name="Search paper" result={searching ? "Looking for passages that answer this…" : ask.evidence.length > 0 ? passagePlaces(ask.evidence) : undefined} />
      {!searching && !ask.answer && ask.stage !== "validating" && <ToolRow state="running" name={ask.stage === "generating" ? "Write answer" : "Read passages"} result={ask.stage === "generating" ? "Using only the passages found…" : `Reading ${passageCount(ask.evidence.length)}…`} />}
      {ask.stage === "validating" && !ask.answer && <><ToolRow state="done" name="Write answer" /><ToolRow state="running" name="Check citations" result="Comparing every quote with the PDF…" /></>}
    </div>
  );
}

/** Starting points for a new conversation. Choosing one fills the box; nothing is sent until you send it. */
const SUGGESTIONS = [
  "What problem does this paper solve?",
  "What are the main results, with page numbers?",
  "Which limitations do the authors admit?",
];

function conversationLabel(conversation: Conversation): string {
  return conversation.title ?? `Chat from ${new Date(conversation.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;
}

type EntryProps = { question: string; paperVersionId: string; onJump: (chip: JumpChip) => void };

function StoredEntry({ message, onCheck, question, paperVersionId, onJump }: EntryProps & { message: ResearchMessage; onCheck: (messageId: string) => void }) {
  return (
    <article className={hx.agentTurn}>
      <UserTurn>{question}</UserTurn>
      {message.status === "complete" && message.answer && <ResearchAnswer view={answerView(message.answer, { paperVersionId, warning: message.warning })} onJump={onJump} />}
      {message.status === "pending" && <ToolRow state="running" name="Answer question" result="It was still being answered when this page loaded.">
        <button type="button" className={hx.quiet} onClick={() => onCheck(message.id)}>Check again</button>
      </ToolRow>}
      {(message.status === "failed" || message.status === "cancelled") && <ToolRow state={message.status === "failed" ? "failed" : "stopped"} name="Answer question" result={message.error?.error ?? "This question was not answered."} />}
    </article>
  );
}

function LiveEntry({ ask, onRetry, onAskAgain, question, paperVersionId, onJump }: EntryProps & { ask: AskState; onRetry: () => void; onAskAgain: () => void }) {
  const active = isAskActive(ask);
  return (
    <article className={hx.agentTurn} aria-busy={active || undefined}>
      <UserTurn>{question}</UserTurn>
      {(active || ask.answer) && <AgentSteps ask={ask} />}
      {ask.answer && <ResearchAnswer view={answerView(ask.answer, { paperVersionId, warning: ask.warning, evidence: ask.evidence })} onJump={onJump} streaming checking={active} />}
      {ask.phase === "interrupted" && <ToolRow state="failed" name="Answer question" result={ask.error?.error}>
        <button type="button" className={hx.quiet} onClick={onRetry}>Try again</button>
      </ToolRow>}
      {(ask.phase === "failed" || ask.phase === "cancelled") && <ToolRow state={ask.phase === "cancelled" ? "stopped" : "failed"} name="Answer question" result={`${ask.error?.error ?? "The question was not answered."}${ask.error ? retryHint(ask.error) : ""}`}>
        <button type="button" className={hx.quiet} onClick={onAskAgain}>Edit and ask again</button>
      </ToolRow>}
    </article>
  );
}

type PromptHandle = {
  /** Puts `text` in the box and focuses it. */
  fill: (text: string) => void;
  focus: () => void;
};

/**
 * The question box with its own draft (T0100), so typing re-renders only the box and not the conversation above it.
 * `onAsk` gets the trimmed question and returns true when it was sent, which empties the box.
 */
function Prompt({ ref, id, askable, readable, active, disabled, formError, controls, onClearError, onAsk, onStop }: {
  ref: Ref<PromptHandle>;
  id: string;
  askable: boolean;
  readable: boolean;
  active: boolean;
  disabled: boolean;
  formError: string | null;
  controls: ReactNode;
  onClearError: () => void;
  onAsk: (question: string) => boolean;
  onStop: () => void;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({
    fill(text) { setDraft(text); inputRef.current?.focus(); },
    focus() { inputRef.current?.focus(); },
  }), []);
  return <>
    {formError && <p id={`${id}-error`} className={hx.dockAlert} role="alert">{formError}</p>}
    <Composer
      id={`${id}-question`}
      inputRef={inputRef}
      label="Your question"
      value={draft}
      onChange={(value) => { setDraft(value); if (formError !== null) onClearError(); }}
      onSubmit={() => { if (onAsk(draft.trim())) setDraft(""); }}
      maxLength={MAX_QUESTION_CHARS}
      placeholder={askable ? "Ask about this paper" : readable ? "Questions open when indexing finishes" : "Questions open once the paper is processed"}
      sendLabel="Send question"
      busy={active}
      onStop={onStop}
      canSend={!disabled && draft.trim().length > 0}
      readOnly={!askable}
      describedBy={formError ? `${id}-error ${id}-hint` : `${id}-hint`}
      invalid={formError !== null}
      controls={controls}
    />
  </>;
}

/**
 * The chat panel (T0053; plan §8.7, §10.2). It opens the paper's most recent conversation (or creates one on the
 * first question), asks with a fresh `requestId`, renders the NDJSON stream as it arrives, stops on request
 * (AbortController), and recovers a lost stream by polling the stored message.
 */
export default function ResearchChat({ paperVersionId, initialConversationId = null, askable, readable, onJump, intro }: {
  paperVersionId: string;
  initialConversationId?: string | null;
  askable: boolean;
  readable: boolean;
  onJump: (chip: JumpChip) => void;
  /** Shown first in the thread: what was opened, and how its processing is going. */
  intro: ReactNode;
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
  const promptRef = useRef<PromptHandle>(null);
  // Applies on Enter or blur when arrowed through, not on each step (T0112, F147).
  const conversationSelect = useCommittedSelect(chat.conversationId ?? "", (conversationId) => void openConversation(conversationId));
  const scrollerRef = useRef<HTMLDivElement>(null);
  const last = chat.asked.at(-1);
  const active = isAskActive(last);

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
  useStickToBottom(scrollerRef, load.status === "ready");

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
      promptRef.current?.focus();
      return false;
    }
    if (active || !askable) return false;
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
    promptRef.current?.fill(target.question);
  }

  async function openConversation(conversationId: string) {
    if (active) return;
    if (!conversationId) {
      dispatch({ type: "new_conversation" });
      showInUrl(null);
      promptRef.current?.focus();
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
  return (
    <section className={hx.session} aria-label="Conversation with the tutor">
      <div ref={scrollerRef} className={hx.scroller}><div className={hx.column}>
        {intro}
        {load.status === "loading" && <div role="status"><ToolRow state="running" name="Open conversation" result="Loading your questions…" /></div>}
        {load.status === "error" && <div role="alert"><ToolRow state="failed" name="Open conversation" result={load.message}>
          <button type="button" className={hx.quiet} onClick={() => { setLoad({ status: "loading" }); setLoadAttempt((count) => count + 1); }}>Try again</button>
        </ToolRow></div>}
        {chat.nextBefore !== null && <p className={styles.older}><button type="button" className={hx.link} disabled={loadingOlder} onClick={() => void loadOlder()}>{loadingOlder ? "Loading…" : "Show earlier questions"}</button></p>}
        {load.status === "ready" && empty && askable && <div className={hx.agentTurn}>
          <p className={styles.opening}>Ask anything about the paper. I’ll search it, quote what I find, and link each claim to its place in the PDF.</p>
          <div className={hx.suggestions}>{SUGGESTIONS.map((text) => <button key={text} type="button" className={hx.suggestion} onClick={() => { promptRef.current?.fill(text); setFormError(null); }}>{text}</button>)}</div>
        </div>}
        {chat.history.map((message) => <StoredEntry key={message.id} message={message} question={message.question} paperVersionId={paperVersionId} onJump={onJump} onCheck={(messageId) => void checkStored(messageId)} />)}
        {chat.asked.map((item) => <LiveEntry key={item.requestId} ask={item} question={item.question} paperVersionId={paperVersionId} onJump={onJump} onRetry={() => retry(item)} onAskAgain={() => askAgain(item)} />)}
      </div></div>
      <p className={hx.visuallyHidden} role="status" aria-live="polite">{last ? liveText(last) : ""}</p>
      <div className={hx.dock}>
        <Prompt
          ref={promptRef}
          id={id}
          askable={askable}
          readable={readable}
          active={active}
          disabled={disabled}
          formError={formError}
          controls={conversations.length > 0 && <>
            <label className={hx.visuallyHidden} htmlFor={`${id}-conversation`}>Conversation</label>
            <span className={styles.conversations}><select id={`${id}-conversation`} className={hx.chip} disabled={active || switching} {...conversationSelect}>
              <option value="">New conversation</option>
              {conversations.map((conversation) => <option key={conversation.id} value={conversation.id}>{conversationLabel(conversation)}</option>)}
            </select><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg></span>
          </>}
          onClearError={() => setFormError(null)}
          onAsk={ask}
          onStop={() => abortRef.current?.abort()}
        />
        <p id={`${id}-hint`} className={hx.dockNote}>Your question and the passages found go to Google Gemini, which may use them to improve its products. Don’t include private information. <Link href="/data-handling">Data handling</Link></p>
      </div>
    </section>
  );
}
