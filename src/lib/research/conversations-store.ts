/**
 * Research conversations and their messages (T0051; plan §8.7, §9.3–9.4, §10–10.2).
 *
 * Server-only in use: every function takes the service-role client and an account ID the route has already verified
 * with `requireApiUser()` (the client is a parameter so tests can pass a fake). The owner filters, the idempotent
 * claim, the lease and the one-transaction completion live in the SQL functions of migration
 * `20261118160000_research_conversations.sql`; this module validates inputs, maps rows to the contract types and
 * builds the read routes' results. Anything the caller does not own, including malformed IDs, is a 404.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { WorkspaceError } from "../paper-workspaces-http.ts";
import {
  AnswerMessageSchema, AnswerWarningSchema, ConversationSchema, CreateConversationRequestSchema, MessageStatusSchema,
  ResearchAnswerDepthSchema, ResearchMessageSchema, ResearchModeSchema, UuidSchema,
  type ApiError, type CitationResult, type Conversation, type ConversationDetail, type ConversationPage, type MessagePage,
  type ResearchMessage,
} from "./contracts.ts";
import type { RouteResult } from "./submission.ts";

export const CONVERSATION_PAGE_SIZE = 20;
export const MESSAGE_PAGE_SIZE = 30;
/** `POST /api/research/conversations` bodies are small: five UUIDs and a title. */
export const MAX_CONVERSATION_BODY_BYTES = 2048;

const conversationNotFound = () => new WorkspaceError("CONVERSATION_NOT_FOUND", "This conversation could not be found.", 404);
const messageNotFound = () => new WorkspaceError("MESSAGE_NOT_FOUND", "This message could not be found.", 404);
const versionNotFound = () => new WorkspaceError("PAPER_VERSION_NOT_FOUND", "This paper could not be found.", 404);

// ---------------------------------------------------------------------------------------------------------------
// Stored error codes → safe messages
// ---------------------------------------------------------------------------------------------------------------

/**
 * Messages store only an error code; the text shown is chosen here, so a replay or a history read shows the same
 * safe message as the stream did. Unknown codes get a generic message.
 */
const MESSAGE_ERROR_TEXT: Readonly<Record<string, string>> = {
  CANCELLED: "The question was cancelled before it was answered.",
  INTERRUPTED: "The answer was interrupted. Ask the question again.",
  ANSWER_TIMED_OUT: "The answer took too long and was stopped. Ask the question again.",
  PAPER_NOT_READY: "This paper isn't ready for questions yet. Try again shortly.",
  PAPER_VERSION_NOT_FOUND: "This paper could not be found.",
  AI_USAGE_LIMIT_REACHED: "AI use is temporarily limited. Ask again in a little while.",
  AI_USAGE_UNAVAILABLE: "AI requests are temporarily unavailable. Try again later.",
  GEMINI_NOT_CONFIGURED: "Answers are unavailable because Gemini is not configured on the server.",
  GEMINI_INVALID_RESPONSE: "The answer could not be validated. Ask the question again.",
  GEMINI_AUTHENTICATION_FAILED: "Answers could not connect to Gemini. Check the server configuration.",
  GEMINI_BILLING_REQUIRED: "Answers are unavailable because the site's AI service has no available credits. Contact the site owner.",
  GEMINI_RATE_LIMITED: "Gemini's request limit was reached. Ask again later.",
  GEMINI_UNAVAILABLE: "Gemini is temporarily unavailable. Ask again later.",
  GEMINI_REQUEST_FAILED: "The answer could not be generated. Ask the question again.",
  GEMINI_REQUEST_TIMED_OUT: "Gemini took too long to answer. Ask the question again.",
  ANSWER_UNAVAILABLE: "The answer could not be completed. Ask the question again.",
};

export function messageError(code: string, retryAfterSeconds?: number): ApiError {
  return {
    code,
    error: MESSAGE_ERROR_TEXT[code] ?? MESSAGE_ERROR_TEXT.ANSWER_UNAVAILABLE,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------------------------

const timestampSchema = z.string().min(1);
const conversationRow = z.object({
  id: UuidSchema, title: z.string().nullable(), created_at: timestampSchema, updated_at: timestampSchema,
  paper_version_ids: z.array(UuidSchema).nullable(),
});
const messageRow = z.object({
  id: UuidSchema, conversation_id: UuidSchema, request_id: UuidSchema, ordinal: z.int().min(1), mode: ResearchModeSchema,
  depth: ResearchAnswerDepthSchema, question: z.string().min(1), status: MessageStatusSchema,
  lease_expires_at: timestampSchema.nullable(), outcome: z.string().nullable(), warning: AnswerWarningSchema.nullable(),
  answer: z.unknown().nullable(), error_code: z.string().nullable(), created_at: timestampSchema, completed_at: timestampSchema.nullable(),
});
const claimRow = messageRow.extend({ created: z.boolean() });

export function conversationFromRow(value: unknown): Conversation {
  const row = conversationRow.parse(value);
  return ConversationSchema.parse({
    id: row.id, title: row.title, paperVersionIds: row.paper_version_ids ?? [], createdAt: row.created_at, updatedAt: row.updated_at,
  });
}

export function messageFromRow(value: unknown): ResearchMessage {
  const row = messageRow.parse(value);
  return ResearchMessageSchema.parse({
    id: row.id, conversationId: row.conversation_id, requestId: row.request_id, ordinal: row.ordinal, mode: row.mode,
    depth: row.depth, question: row.question, status: row.status,
    answer: row.answer === null ? null : AnswerMessageSchema.parse(row.answer),
    ...(row.warning === null ? {} : { warning: row.warning }),
    error: row.error_code === null ? null : messageError(row.error_code),
    createdAt: row.created_at, completedAt: row.completed_at,
  });
}

/** A claimed message, and whether this call created it (false: an earlier request with the same ID). */
export type ClaimedMessage = { message: ResearchMessage; created: boolean };

// ---------------------------------------------------------------------------------------------------------------
// Cursors
// ---------------------------------------------------------------------------------------------------------------

/** The last item's database timestamp text and ID, passed back verbatim (as the library cursor, T0042). */
export function encodeConversationCursor(conversation: Pick<Conversation, "updatedAt" | "id">): string {
  return Buffer.from(JSON.stringify([conversation.updatedAt, conversation.id]), "utf8").toString("base64url");
}

const cursorSchema = z.tuple([z.iso.datetime({ offset: true }), UuidSchema]);

export function decodeConversationCursor(cursor: string): { updatedAt: string; id: string } {
  const invalid = () => new WorkspaceError("INVALID_CURSOR", "Reload the conversations and try again.", 400);
  if (cursor.length > 200 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw invalid();
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  const parsed = cursorSchema.safeParse(decoded);
  if (!parsed.success) throw invalid();
  return { updatedAt: parsed.data[0], id: parsed.data[1] };
}

// ---------------------------------------------------------------------------------------------------------------
// Database calls
// ---------------------------------------------------------------------------------------------------------------

const isForeignKeyViolation = (error: unknown) => typeof error === "object" && error !== null && "code" in error && error.code === "23503";

async function rpcRows(client: SupabaseClient, fn: string, args: Record<string, unknown>, max: number): Promise<unknown[]> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw error;
  return z.array(z.unknown()).max(max).parse(data);
}

const validId = (value: string) => UuidSchema.safeParse(value).success;

/** The account's conversation, or null (also for a malformed ID). */
export async function findConversation(client: SupabaseClient, userId: string, conversationId: string): Promise<Conversation | null> {
  if (!validId(userId) || !validId(conversationId)) return null;
  const rows = await rpcRows(client, "get_conversation", { p_user_id: userId, p_conversation_id: conversationId }, 1);
  return rows.length === 0 ? null : conversationFromRow(rows[0]);
}

/** The account's message for a request ID, or null (§10.2: looked up before any other work). */
export async function findMessageByRequest(client: SupabaseClient, userId: string, requestId: string): Promise<ResearchMessage | null> {
  if (!validId(userId) || !validId(requestId)) return null;
  const rows = await rpcRows(client, "get_message_by_request", { p_user_id: userId, p_request_id: requestId }, 1);
  return rows.length === 0 ? null : messageFromRow(rows[0]);
}

export type ClaimInput = { conversationId: string; requestId: string; mode: ResearchMessage["mode"]; depth: ResearchMessage["depth"]; question: string; leaseSeconds: number };

/** Inserts the pending message, or returns the account's existing one for the request ID. Null: not the account's conversation. */
export async function claimMessage(client: SupabaseClient, userId: string, input: ClaimInput): Promise<ClaimedMessage | null> {
  const rows = await rpcRows(client, "claim_message", {
    p_user_id: userId, p_conversation_id: input.conversationId, p_request_id: input.requestId, p_mode: input.mode,
    p_depth: input.depth, p_question: input.question, p_lease_seconds: input.leaseSeconds,
  }, 1);
  if (rows.length === 0) return null;
  const row = claimRow.parse(rows[0]);
  return { message: messageFromRow(rows[0]), created: row.created };
}

/** One `message_citations` row as `complete_message()` takes it. */
export type CitationRowInput = {
  blockIndex: number; citationIndex: number; evidenceId: string; paperVersionId?: string; buildId?: string; elementIds: string[];
  quote: string; page?: number; pdfAnchor?: unknown; status: CitationResult["status"]; reason?: CitationResult["reason"];
};

export type CompletionInput = {
  messageId: string;
  answer: z.infer<typeof AnswerMessageSchema>;
  warning: "unverified_claims" | null;
  indexVersionIds: readonly string[];
  evidenceSnapshot: unknown[];
  retrieval: Record<string, unknown>;
  model: string | null;
  promptVersion: string;
  usage: Record<string, unknown>;
  latencyMs: number;
};

/** Stored rejected citations are truncated to the column limits; the full text stays in `answer`. */
const MAX_STORED_EVIDENCE_ID = 64;
const MAX_STORED_QUOTE = 1000;

/** The citation rows of an answer, in block order (§9.3 `message_citations`). */
export function citationRows(answer: z.infer<typeof AnswerMessageSchema>): CitationRowInput[] {
  return answer.blocks.flatMap((block, blockIndex) => {
    if (block.type !== "paper_claim" && block.type !== "interpretation") return [];
    return block.citations.map((citation, citationIndex): CitationRowInput => ({
      blockIndex, citationIndex,
      evidenceId: citation.evidenceId.slice(0, MAX_STORED_EVIDENCE_ID),
      ...(citation.paperVersionId === undefined ? {} : { paperVersionId: citation.paperVersionId }),
      ...(citation.buildId === undefined ? {} : { buildId: citation.buildId }),
      elementIds: [...citation.elementIds],
      quote: citation.quote.slice(0, MAX_STORED_QUOTE),
      ...(citation.page === undefined ? {} : { page: citation.page }),
      ...(citation.anchor === undefined ? {} : { pdfAnchor: citation.anchor }),
      status: citation.status,
      ...(citation.reason === undefined ? {} : { reason: citation.reason }),
    }));
  });
}

/** Completes the pending message and inserts its citations in one transaction. False: no longer pending or lease expired. */
export async function completeMessage(client: SupabaseClient, userId: string, input: CompletionInput): Promise<boolean> {
  const { data, error } = await client.rpc("complete_message", {
    p_user_id: userId, p_message_id: input.messageId, p_outcome: input.answer.outcome, p_warning: input.warning,
    p_answer: input.answer, p_index_version_ids: input.indexVersionIds, p_evidence_snapshot: input.evidenceSnapshot,
    p_retrieval: input.retrieval, p_model: input.model, p_prompt_version: input.promptVersion, p_usage: input.usage,
    p_latency_ms: Math.max(0, Math.round(input.latencyMs)), p_citations: citationRows(input.answer),
  });
  if (error) throw error;
  return z.boolean().parse(data);
}

/** Ends the pending message as failed or cancelled. False: it was no longer pending. */
export async function finishMessage(
  client: SupabaseClient, userId: string, messageId: string, status: "failed" | "cancelled", errorCode: string, latencyMs: number,
): Promise<boolean> {
  const { data, error } = await client.rpc("finish_message", {
    p_user_id: userId, p_message_id: messageId, p_status: status, p_error_code: errorCode, p_latency_ms: Math.max(0, Math.round(latencyMs)),
  });
  if (error) throw error;
  return z.boolean().parse(data);
}

// ---------------------------------------------------------------------------------------------------------------
// Read and create routes
// ---------------------------------------------------------------------------------------------------------------

/** `POST /api/research/conversations`: 201, or 404 when any version is not in the caller's library. */
export async function createConversation(client: SupabaseClient, userId: string, body: unknown): Promise<RouteResult<{ conversation: Conversation }>> {
  const parsed = CreateConversationRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new WorkspaceError("INVALID_CONVERSATION", "Choose 1 to 5 different papers from your library, and a title of at most 200 characters.", 400);
  }
  if (!validId(userId)) throw versionNotFound();
  const { data, error } = await client.rpc("create_conversation", {
    p_user_id: userId, p_paper_version_ids: parsed.data.paperVersionIds, p_title: parsed.data.title ?? null,
  });
  // A library item removed between the check and the insert fails the composite foreign key: same answer.
  if (error && isForeignKeyViolation(error)) throw versionNotFound();
  if (error) throw error;
  const rows = z.array(z.unknown()).max(1).parse(data);
  if (rows.length === 0) throw versionNotFound();
  return { status: 201, body: { conversation: conversationFromRow(rows[0]) } };
}

/** `GET /api/research/conversations?paperVersionId=&cursor=`: newest activity first, 20 per page. */
export async function listConversations(
  client: SupabaseClient, userId: string, options: { paperVersionId: string | null; cursor: string | null },
): Promise<RouteResult<ConversationPage>> {
  const after = options.cursor === null ? null : decodeConversationCursor(options.cursor);
  if (options.paperVersionId !== null && !validId(options.paperVersionId)) {
    throw new WorkspaceError("INVALID_REQUEST", "The paper filter must be a paper version ID.", 400);
  }
  if (!validId(userId)) return { status: 200, body: { items: [], nextCursor: null } };
  const rows = await rpcRows(client, "list_conversations", {
    p_user_id: userId, p_limit: CONVERSATION_PAGE_SIZE + 1, p_paper_version_id: options.paperVersionId,
    p_before_updated_at: after?.updatedAt ?? null, p_before_id: after?.id ?? null,
  }, CONVERSATION_PAGE_SIZE + 1);
  const all = rows.map(conversationFromRow);
  const items = all.slice(0, CONVERSATION_PAGE_SIZE);
  const last = items.at(-1);
  return { status: 200, body: { items, nextCursor: all.length > CONVERSATION_PAGE_SIZE && last ? encodeConversationCursor(last) : null } };
}

async function messagePage(client: SupabaseClient, userId: string, conversationId: string, before: number | null): Promise<MessagePage> {
  const rows = await rpcRows(client, "list_conversation_messages", {
    p_user_id: userId, p_conversation_id: conversationId, p_limit: MESSAGE_PAGE_SIZE + 1, p_before_ordinal: before,
  }, MESSAGE_PAGE_SIZE + 1);
  const newestFirst = rows.map(messageFromRow);
  const page = newestFirst.slice(0, MESSAGE_PAGE_SIZE).reverse();
  return { messages: page, nextBefore: newestFirst.length > MESSAGE_PAGE_SIZE && page.length > 0 ? page[0].ordinal : null };
}

/** `GET /api/research/conversations/{id}`: the conversation with its latest 30 messages, oldest first. */
export async function getConversationDetail(client: SupabaseClient, userId: string, conversationId: string): Promise<RouteResult<ConversationDetail>> {
  const conversation = await findConversation(client, userId, conversationId);
  if (!conversation) throw conversationNotFound();
  const page = await messagePage(client, userId, conversation.id, null);
  return { status: 200, body: { conversation, ...page } };
}

/** `GET /api/research/conversations/{id}/messages?before=`: the 30 messages before an ordinal, oldest first. */
export async function getMessageHistory(
  client: SupabaseClient, userId: string, conversationId: string, before: string | null,
): Promise<RouteResult<MessagePage>> {
  const conversation = await findConversation(client, userId, conversationId);
  if (!conversation) throw conversationNotFound();
  let beforeOrdinal: number | null = null;
  if (before !== null) {
    const parsed = z.coerce.number().int().min(1).max(2_147_483_647).safeParse(before);
    if (!/^\d{1,10}$/.test(before) || !parsed.success) throw new WorkspaceError("INVALID_CURSOR", "Reload the conversation and try again.", 400);
    beforeOrdinal = parsed.data;
  }
  return { status: 200, body: await messagePage(client, userId, conversation.id, beforeOrdinal) };
}

/** `GET /api/research/messages/{id}`: the final (or current) state of one of the caller's messages (§8.7). */
export async function getMessage(client: SupabaseClient, userId: string, messageId: string): Promise<RouteResult<{ message: ResearchMessage }>> {
  if (!validId(userId) || !validId(messageId)) throw messageNotFound();
  const rows = await rpcRows(client, "get_message", { p_user_id: userId, p_message_id: messageId }, 1);
  if (rows.length === 0) throw messageNotFound();
  return { status: 200, body: { message: messageFromRow(rows[0]) } };
}
