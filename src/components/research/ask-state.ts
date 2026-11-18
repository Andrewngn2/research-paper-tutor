/**
 * The research chat's state (T0053; plan §8.7, §10.2), as a pure reducer so it can be tested without a browser.
 *
 * `history` holds the stored messages loaded from the conversation. `asked` holds the questions asked in this page
 * view, oldest first; only the last one can be in flight. Each ask has its own `requestId`: a retry after a lost
 * request reuses it (the server replays instead of answering twice), and a new question always gets a new one.
 */
import type { AnswerMessage, ApiError, ConversationDetail, MessageEvent, MessagePage, ResearchMessage } from "../../lib/research/contracts.ts";

export type EvidenceSummary = Extract<MessageEvent, { type: "evidence" }>["items"][number];
export type AskStage = Extract<MessageEvent, { type: "progress" }>["stage"];
export type AnswerWarning = NonNullable<Extract<MessageEvent, { type: "complete" }>["warning"]>;

/**
 * `sending`: the POST is out, nothing accepted yet. `streaming`: accepted, events arriving. `recovering`: the stream
 * ended without a final event, so the stored message is polled by ID. `interrupted`: the request was lost before
 * the server accepted it; retrying with the same `requestId` is safe. The rest are final.
 */
export type AskPhase = "sending" | "streaming" | "recovering" | "interrupted" | "complete" | "failed" | "cancelled";

export type AskState = {
  requestId: string;
  question: string;
  phase: AskPhase;
  messageId: string | null;
  replayed: boolean;
  stage: AskStage | null;
  evidence: EvidenceSummary[];
  answer: AnswerMessage | null;
  warning: AnswerWarning | null;
  error: ApiError | null;
};

export type ChatState = {
  conversationId: string | null;
  history: ResearchMessage[];
  /** `?before=` for the next older page of `history`; null when there is none. */
  nextBefore: number | null;
  asked: AskState[];
};

export type ChatAction =
  | { type: "conversation_loaded"; detail: ConversationDetail }
  | { type: "older_loaded"; page: MessagePage }
  | { type: "conversation_created"; conversationId: string }
  /** Leaves the current conversation; the next question creates a new one. */
  | { type: "new_conversation" }
  /** A stored message re-read by ID (a pending one in `history`). */
  | { type: "history_message"; message: ResearchMessage }
  | { type: "ask_started"; requestId: string; question: string }
  | { type: "ask_retried"; requestId: string }
  | { type: "ask_event"; requestId: string; event: MessageEvent }
  /** The stream closed without `complete` or `error`. */
  | { type: "ask_stream_ended"; requestId: string }
  /** The POST failed before any event: `retryable` for a lost connection (same `requestId`), not for a refusal. */
  | { type: "ask_request_failed"; requestId: string; error: ApiError; retryable: boolean }
  | { type: "ask_cancelled"; requestId: string }
  /** The stored message read by ID while recovering. */
  | { type: "ask_recovered"; requestId: string; message: ResearchMessage }
  /** Recovery gave up while the message was still pending. */
  | { type: "ask_recovery_gave_up"; requestId: string };

export const EMPTY_CHAT: ChatState = { conversationId: null, history: [], nextBefore: null, asked: [] };

const FINAL_PHASES: ReadonlySet<AskPhase> = new Set(["complete", "failed", "cancelled"]);

export const STREAM_LOST_ERROR: ApiError = { code: "STREAM_LOST", error: "The connection was lost before the question reached the server. Try again; it will not be answered twice." };
export const RECOVERY_TIMEOUT_ERROR: ApiError = { code: "STILL_PENDING", error: "The answer is taking longer than expected. Reload the page later to see it." };

/** True while the ask can still change on its own (a request or poll is out). */
export function isAskActive(ask: AskState | undefined): boolean {
  return ask !== undefined && (ask.phase === "sending" || ask.phase === "streaming" || ask.phase === "recovering");
}

export function isAskFinal(ask: AskState): boolean {
  return FINAL_PHASES.has(ask.phase);
}

function newAsk(requestId: string, question: string): AskState {
  return { requestId, question, phase: "sending", messageId: null, replayed: false, stage: null, evidence: [], answer: null, warning: null, error: null };
}

/** Applies one stream event. Events after a final one are ignored. */
export function applyMessageEvent(ask: AskState, event: MessageEvent): AskState {
  if (isAskFinal(ask)) return ask;
  switch (event.type) {
    case "accepted":
      return { ...ask, phase: "streaming", messageId: event.messageId, replayed: event.replayed };
    case "progress":
      return { ...ask, phase: "streaming", stage: event.stage };
    case "evidence":
      return { ...ask, phase: "streaming", evidence: event.items };
    case "complete":
      return { ...ask, phase: "complete", stage: null, answer: event.message, warning: event.warning ?? null, error: null };
    case "error": {
      const error: ApiError = { code: event.code, error: event.error, ...(event.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: event.retryAfterSeconds }) };
      return { ...ask, phase: event.code === "CANCELLED" ? "cancelled" : "failed", stage: null, error };
    }
  }
}

/** Applies a stored message (read by ID). A pending message leaves the ask unchanged. */
export function applyStoredMessage(ask: AskState, message: ResearchMessage): AskState {
  if (isAskFinal(ask) || message.status === "pending") return ask;
  if (message.status === "complete") return { ...ask, phase: "complete", stage: null, messageId: message.id, answer: message.answer, warning: message.warning ?? null, error: null };
  return { ...ask, phase: message.status, stage: null, messageId: message.id, error: message.error };
}

function streamEnded(ask: AskState): AskState {
  if (isAskFinal(ask)) return ask;
  if (ask.messageId) return { ...ask, phase: "recovering" };
  return { ...ask, phase: "interrupted", error: STREAM_LOST_ERROR };
}

/** What stopping means depends on how far the question got (plan §8.7: a reserved AI request stays used). */
function cancelledError(ask: AskState): ApiError {
  if (ask.phase === "recovering") return { code: "STOPPED_WAITING", error: "You stopped waiting. If the server finishes the answer, it appears when you reopen this conversation." };
  if (ask.messageId) return { code: "CANCELLED", error: "You stopped this question. Any AI request already reserved for it stays used." };
  return { code: "CANCELLED", error: "You stopped this question before the server accepted it." };
}

function updateAsk(state: ChatState, requestId: string, update: (ask: AskState) => AskState): ChatState {
  const index = state.asked.findIndex((ask) => ask.requestId === requestId);
  if (index === -1) return state;
  const next = update(state.asked[index]);
  if (next === state.asked[index]) return state;
  const asked = [...state.asked];
  asked[index] = next;
  return { ...state, asked };
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "conversation_loaded":
      return { conversationId: action.detail.conversation.id, history: action.detail.messages, nextBefore: action.detail.nextBefore, asked: [] };
    case "older_loaded": {
      const known = new Set(state.history.map((message) => message.id));
      const older = action.page.messages.filter((message) => !known.has(message.id));
      return { ...state, history: [...older, ...state.history], nextBefore: action.page.nextBefore };
    }
    case "conversation_created":
      return { ...state, conversationId: action.conversationId };
    case "new_conversation":
      return isAskActive(state.asked.at(-1)) ? state : EMPTY_CHAT;
    case "history_message":
      return { ...state, history: state.history.map((message) => (message.id === action.message.id ? action.message : message)) };
    case "ask_started":
      if (isAskActive(state.asked.at(-1))) return state;
      return { ...state, asked: [...state.asked, newAsk(action.requestId, action.question)] };
    case "ask_retried":
      return updateAsk(state, action.requestId, (ask) => (ask.phase === "interrupted" ? { ...ask, phase: "sending", error: null } : ask));
    case "ask_event":
      return updateAsk(state, action.requestId, (ask) => applyMessageEvent(ask, action.event));
    case "ask_stream_ended":
      return updateAsk(state, action.requestId, streamEnded);
    case "ask_request_failed":
      return updateAsk(state, action.requestId, (ask) => (isAskFinal(ask) ? ask : { ...ask, phase: action.retryable ? "interrupted" : "failed", stage: null, error: action.error }));
    case "ask_cancelled":
      return updateAsk(state, action.requestId, (ask) => (isAskFinal(ask) ? ask : { ...ask, phase: "cancelled", stage: null, error: cancelledError(ask) }));
    case "ask_recovered":
      return updateAsk(state, action.requestId, (ask) => applyStoredMessage(ask, action.message));
    case "ask_recovery_gave_up":
      return updateAsk(state, action.requestId, (ask) => (ask.phase === "recovering" ? { ...ask, phase: "failed", error: RECOVERY_TIMEOUT_ERROR } : ask));
  }
}
