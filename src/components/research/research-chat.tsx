"use client";

import Link from "next/link";
import { useEffect, useId, useReducer, useRef, useState } from "react";
import { MAX_QUESTION_CHARS, type ApiError, type Conversation, type ResearchMessage } from "../../lib/research/contracts";
import { notifyAiUsageChanged } from "../../lib/usage-events";
import { answerView } from "./answer-view";
import { EMPTY_CHAT, chatReducer, isAskActive, type AskState, type EvidenceSummary } from "./ask-state";
import { MessageStreamFormatError } from "./message-stream";
import { isAbortError, pollUntil } from "./polling";
import ResearchAnswer, { type JumpChip } from "./research-answer";
import {
  NETWORK_ERROR, ResearchRequestError, createConversation, fetchConversation, fetchConversations, fetchMessage, fetchOlderMessages,
  postQuestion,
} from "./research-api";
import styles from "./research-workspace.module.css";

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

function conversationLabel(conversation: Conversation): string {
  return conversation.title ?? `Started ${new Date(conversation.createdAt).toLocaleString()}`;
}

type EntryProps = {
  question: string;
  paperVersionId: string;
  onJump: (chip: JumpChip) => void;
};

function StoredEntry({ message, onCheck, ...props }: EntryProps & { message: ResearchMessage; onCheck: (messageId: string) => void }) {
  return (
    <article className={styles.entry}>
      <p className={styles.question}><span className={styles.visuallyHidden}>You asked: </span>{props.question}</p>
      {message.status === "complete" && message.answer && <ResearchAnswer view={answerView(message.answer, { paperVersionId: props.paperVersionId, warning: message.warning })} onJump={props.onJump} />}
      {message.status === "pending" && <div className={styles.notice}>
        <p>This question was still being answered when the page loaded.</p>
        <button type="button" className={styles.secondary} onClick={() => onCheck(message.id)}>Check again</button>
      </div>}
      {(message.status === "failed" || message.status === "cancelled") && <p className={styles.error}>{message.error?.error ?? "This question was not answered."}</p>}
    </article>
  );
}

function LiveEntry({ ask, onRetry, onAskAgain, ...props }: EntryProps & { ask: AskState; onRetry: () => void; onAskAgain: () => void }) {
  const evidence: readonly EvidenceSummary[] = ask.evidence;
  return (
    <article className={styles.entry} aria-busy={isAskActive(ask) || undefined}>
      <p className={styles.question}><span className={styles.visuallyHidden}>You asked: </span>{props.question}</p>
      {ask.answer && <ResearchAnswer view={answerView(ask.answer, { paperVersionId: props.paperVersionId, warning: ask.warning, evidence })} onJump={props.onJump} />}
      {isAskActive(ask) && <p className={styles.working}>{liveText(ask)}</p>}
      {ask.phase === "interrupted" && <div className={styles.error}>
        <p>{ask.error?.error}</p>
        <button type="button" className={styles.secondary} onClick={onRetry}>Try again</button>
      </div>}
      {(ask.phase === "failed" || ask.phase === "cancelled") && <div className={ask.phase === "cancelled" ? styles.notice : styles.error}>
        <p>{ask.error?.error ?? "The question was not answered."}{ask.error ? retryHint(ask.error) : ""}</p>
        <button type="button" className={styles.secondary} onClick={onAskAgain}>Edit and ask again</button>
      </div>}
    </article>
  );
}

/**
 * The chat panel (T0053; plan §8.7, §10.2). It opens the paper's most recent conversation (or creates one on the
 * first question), asks with a fresh `requestId`, renders the NDJSON stream as it arrives, stops on request
 * (AbortController), and recovers a lost stream by polling the stored message.
 */
export default function ResearchChat({ paperVersionId, askable, readable, onJump }: {
  paperVersionId: string;
  askable: boolean;
  readable: boolean;
  onJump: (chip: JumpChip) => void;
}) {
  const id = useId();
  const [chat, dispatch] = useReducer(chatReducer, EMPTY_CHAT);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [switching, setSwitching] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const entriesRef = useRef<HTMLDivElement>(null);
  const last = chat.asked.at(-1);
  const active = isAskActive(last);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const page = await fetchConversations(paperVersionId, controller.signal);
        setConversations(page.items);
        const latest = page.items[0];
        if (latest) dispatch({ type: "conversation_loaded", detail: await fetchConversation(latest.id, controller.signal) });
        setLoad({ status: "ready" });
      } catch (loadError: unknown) {
        if (!isAbortError(loadError)) setLoad({ status: "error", message: messageOf(loadError) });
      }
    })();
    return () => controller.abort();
  }, [paperVersionId, loadAttempt]);

  // Keep the newest question in view when one is asked.
  const askedCount = chat.asked.length;
  useEffect(() => {
    const element = entriesRef.current;
    if (element && askedCount > 0) element.scrollTop = element.scrollHeight;
  }, [askedCount]);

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

  function ask() {
    const question = draft.trim();
    if (!question) {
      setFormError("Type a question first.");
      textareaRef.current?.focus();
      return;
    }
    if (active || !askable) return;
    const requestId = crypto.randomUUID();
    dispatch({ type: "ask_started", requestId, question });
    setDraft("");
    setFormError(null);
    void run(requestId, question);
  }

  function retry(target: AskState) {
    if (active) return;
    dispatch({ type: "ask_retried", requestId: target.requestId });
    void run(target.requestId, target.question);
  }

  function askAgain(target: AskState) {
    setDraft(target.question);
    textareaRef.current?.focus();
  }

  async function openConversation(conversationId: string) {
    if (active) return;
    if (!conversationId) {
      dispatch({ type: "new_conversation" });
      textareaRef.current?.focus();
      return;
    }
    setSwitching(true);
    try {
      dispatch({ type: "conversation_loaded", detail: await fetchConversation(conversationId) });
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
        <h2 id={`${id}-heading`} className={styles.sectionTitle}>Ask about this paper</h2>
        {conversations.length > 0 && <>
          <label className={styles.visuallyHidden} htmlFor={`${id}-conversation`}>Conversation</label>
          <select id={`${id}-conversation`} className={styles.select} value={chat.conversationId ?? ""} disabled={active || switching} onChange={(event) => void openConversation(event.currentTarget.value)}>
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
        {load.status === "ready" && empty && <p className={styles.empty}>
          {askable ? "Ask anything about the paper. Answers quote the paper and link each claim to its place in the PDF." : "Questions open when the paper finishes indexing."}
        </p>}
        {chat.history.map((message) => <StoredEntry key={message.id} message={message} question={message.question} paperVersionId={paperVersionId} onJump={onJump} onCheck={(messageId) => void checkStored(messageId)} />)}
        {chat.asked.map((item) => <LiveEntry key={item.requestId} ask={item} question={item.question} paperVersionId={paperVersionId} onJump={onJump} onRetry={() => retry(item)} onAskAgain={() => askAgain(item)} />)}
      </div>
      <p className={styles.visuallyHidden} role="status" aria-live="polite">{last ? liveText(last) : ""}</p>

      <form className={styles.askForm} noValidate onSubmit={(event) => { event.preventDefault(); ask(); }}>
        <label className={styles.label} htmlFor={`${id}-question`}>Your question</label>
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
          onChange={(event) => { setDraft(event.currentTarget.value); setFormError(null); }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              ask();
            }
          }}
        />
        {formError && <p id={`${id}-error`} className={styles.error} role="alert">{formError}</p>}
        <div className={styles.askActions}>
          <button type="submit" className={styles.primary} disabled={disabled}>Ask</button>
          {active && <button type="button" className={styles.secondary} onClick={() => abortRef.current?.abort()}>{last?.phase === "recovering" ? "Stop waiting" : "Stop"}</button>}
          <span className={styles.counter} aria-hidden="true">{draft.length} / {MAX_QUESTION_CHARS}</span>
        </div>
        <p id={hintId} className={styles.note}>
          Ctrl or ⌘ + Enter sends. Your question and the passages found for it are sent to Google&apos;s Gemini API on its unpaid tier, where Google may use them to improve its products and people may review them. Don&apos;t include confidential or personal information. <Link href="/data-handling">How your data is handled</Link>
        </p>
      </form>
    </section>
  );
}
