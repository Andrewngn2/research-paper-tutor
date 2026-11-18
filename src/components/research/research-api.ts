/**
 * Browser calls to the research API (T0044, T0045, T0051). Every response body is parsed with its contract schema
 * before the UI uses it; an error body is read as the shared `ApiError` shape, with a generic message otherwise.
 */
import { z } from "zod";
import {
  ApiErrorSchema, ConversationDetailSchema, ConversationPageSchema, ConversationSchema, IngestionStatusSchema, LibraryPageResponseSchema,
  MessagePageSchema, PaperPdfDeliverySchema, PaperSubmissionSchema, PaperVersionDetailSchema, ResearchMessageSchema,
  type ApiError, type Conversation, type ConversationDetail, type ConversationPage, type IngestionStatus, type LibraryPageResponse,
  type MessageEvent, type MessagePage, type PaperPdfDelivery, type PaperSubmission, type PaperVersionDetail, type ResearchMessage,
} from "../../lib/research/contracts.ts";
import { readMessageEvents } from "./message-stream.ts";
import { isAbortError } from "./polling.ts";

/** A refused or unreadable request. `status` is 0 when the request never got an HTTP response. */
export class ResearchRequestError extends Error {
  readonly status: number;
  readonly apiError: ApiError;

  constructor(status: number, apiError: ApiError) {
    super(apiError.error);
    this.name = "ResearchRequestError";
    this.status = status;
    this.apiError = apiError;
  }

  get code(): string {
    return this.apiError.code;
  }
}

export const NETWORK_ERROR: ApiError = { code: "NETWORK_ERROR", error: "The server could not be reached. Check your connection and try again." };
const UNREADABLE_RESPONSE: ApiError = { code: "UNEXPECTED_RESPONSE", error: "The server's response could not be read. Try again." };


async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(path, { ...init, cache: "no-store", credentials: "same-origin" });
  } catch (error: unknown) {
    if (isAbortError(error)) throw error;
    throw new ResearchRequestError(0, NETWORK_ERROR);
  }
}

async function errorFrom(response: Response): Promise<ResearchRequestError> {
  const body: unknown = await response.json().catch(() => null);
  const parsed = ApiErrorSchema.safeParse(body);
  return new ResearchRequestError(response.status, parsed.success ? parsed.data : UNREADABLE_RESPONSE);
}

async function readJson<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  if (!response.ok) throw await errorFrom(response);
  const body: unknown = await response.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ResearchRequestError(response.status, UNREADABLE_RESPONSE);
  return parsed.data;
}

function getJson<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
  return send(path, { method: "GET", signal }).then((response) => readJson(response, schema));
}

function postJson<T>(path: string, body: unknown, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
  return send(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal }).then((response) => readJson(response, schema));
}

const id = encodeURIComponent;

export function submitPaper(input: string, signal?: AbortSignal): Promise<PaperSubmission> {
  return postJson("/api/research/papers", { input }, PaperSubmissionSchema, signal);
}

export function fetchLibrary(cursor: string | null, signal?: AbortSignal): Promise<LibraryPageResponse> {
  return getJson(`/api/research/papers${cursor ? `?cursor=${id(cursor)}` : ""}`, LibraryPageResponseSchema, signal);
}

export function fetchPaper(paperVersionId: string, signal?: AbortSignal): Promise<PaperVersionDetail> {
  return getJson(`/api/research/papers/${id(paperVersionId)}`, PaperVersionDetailSchema, signal);
}

export function fetchIngestion(jobId: string, signal?: AbortSignal): Promise<IngestionStatus> {
  return getJson(`/api/research/ingestions/${id(jobId)}`, IngestionStatusSchema, signal);
}

export function fetchPdfDelivery(paperVersionId: string, signal?: AbortSignal): Promise<PaperPdfDelivery> {
  return getJson(`/api/research/papers/${id(paperVersionId)}/pdf`, PaperPdfDeliverySchema, signal);
}

export function fetchConversations(paperVersionId: string, signal?: AbortSignal): Promise<ConversationPage> {
  return getJson(`/api/research/conversations?paperVersionId=${id(paperVersionId)}`, ConversationPageSchema, signal);
}

const CreatedConversationSchema = z.strictObject({ conversation: ConversationSchema });

export async function createConversation(paperVersionId: string, signal?: AbortSignal): Promise<Conversation> {
  return (await postJson("/api/research/conversations", { paperVersionIds: [paperVersionId] }, CreatedConversationSchema, signal)).conversation;
}

export function fetchConversation(conversationId: string, signal?: AbortSignal): Promise<ConversationDetail> {
  return getJson(`/api/research/conversations/${id(conversationId)}`, ConversationDetailSchema, signal);
}

export function fetchOlderMessages(conversationId: string, before: number, signal?: AbortSignal): Promise<MessagePage> {
  return getJson(`/api/research/conversations/${id(conversationId)}/messages?before=${before}`, MessagePageSchema, signal);
}

const MessageResponseSchema = z.strictObject({ message: ResearchMessageSchema });

export async function fetchMessage(messageId: string, signal?: AbortSignal): Promise<ResearchMessage> {
  return (await getJson(`/api/research/messages/${id(messageId)}`, MessageResponseSchema, signal)).message;
}

/**
 * Asks a question (`mode: "ask"`, default depth) and calls `onEvent` for each stream event as it arrives. Resolves
 * when the stream ends, whether or not it carried a final event. Rejects with {@link ResearchRequestError} for a
 * refusal before the stream (400/404/409/413/429/503) or a lost connection (`status` 0), with a
 * `MessageStreamFormatError` for a broken stream, and with an `AbortError` when `signal` aborts.
 */
export async function postQuestion(conversationId: string, request: { requestId: string; question: string }, signal: AbortSignal, onEvent: (event: MessageEvent) => void): Promise<void> {
  const response = await send(`/api/research/conversations/${id(conversationId)}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify({ requestId: request.requestId, question: request.question }),
    signal,
  });
  if (!response.ok) throw await errorFrom(response);
  if (!response.body) throw new ResearchRequestError(response.status, UNREADABLE_RESPONSE);
  try {
    await readMessageEvents(response.body, onEvent);
  } catch (error: unknown) {
    // A connection dropped mid-stream surfaces as a TypeError from the reader; the caller recovers by message ID.
    if (error instanceof TypeError) return;
    throw error;
  }
}
