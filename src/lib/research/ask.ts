/**
 * The ask flow of `POST /api/research/conversations/{id}/messages` (T0051; plan §4.4, §8.7, §10.2, §11.2).
 *
 * Before the response starts (errors are ordinary JSON responses):
 * 1. The conversation must be the caller's (404), and the body valid (400; only `ask` mode is answered).
 * 2. **Idempotency:** the caller's message for `requestId` is looked up first. If it exists, the response replays it
 *    (same conversation and question, else 409) and makes no AI call, embedding included.
 * 3. **Scope:** every paper of the conversation must still be in the library (404) and askable (409 `PAPER_NOT_READY`).
 * 4. **Claim:** the message is inserted `pending` with a lease. A concurrent request with the same `requestId` that
 *    loses the insert race replays the winner's row instead.
 *
 * Then the NDJSON stream: `accepted`, `progress{retrieving}`, `hybridSearch()` (T0049), evidence assembly (T0050),
 * `evidence`, `progress{generating}`, the grounded answer with validated citations (T0050), `progress{validating}`,
 * persistence of the message and its citations in one transaction, and `complete`, or `error` on failure.
 *
 * Cancellation (§8.7): the client's disconnect (`request.signal`, or the stream being cancelled) aborts the Gemini
 * fetches and ends the message `cancelled`; a deadline below the route's maximum duration ends it `failed`
 * (`ANSWER_TIMED_OUT`). If the server dies first, the lease expires and every read reports the message as failed
 * (`INTERRUPTED`), so no message stays running. A reserved usage slot stays consumed (existing semantics).
 *
 * Logs carry IDs, counts and durations only, never paper text, questions, answers or notes (§11.1, §11.3).
 *
 * The module imports nothing server-only: the route passes the service-role client, the Gemini-backed search
 * dependencies and the answer function, and tests pass fakes.
 */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { AiUsageLimitedError, AiUsageUnavailableError } from "../ai-usage-policy.ts";
import { GeminiConfigurationError, GeminiInvalidResponseError, GeminiProviderError, toPublicGeminiError } from "../gemini-errors.ts";
import { WorkspaceError } from "../paper-workspaces-http.ts";
import { assembleEvidencePack } from "../retrieval/evidence.ts";
import { evidenceAssemblyInput, hybridSearch, resolveSearchScope, type HybridSearchResult, type SearchDependencies } from "../retrieval/search.ts";
import { RESEARCH_ANSWER_RESPONSE_SCHEMA, RESEARCH_SYSTEM_INSTRUCTION, type GroundedAnswer, type GroundedAnswerInput } from "./answer.ts";
import {
  AnswerMessageSchema, ArxivIdSchema, AskRequestSchema, BuildQualitySchema, DocumentElementSchema, DocumentPageSchema,
  ExtractorVersionSchema, MessageEventSchema, Sha256Schema, UuidSchema,
  type AnswerMessage, type ApiError, type AskRequest, type CanonicalDocument, type DocumentPage,
  type EvidencePack, type MessageEvent, type ResearchMessage,
} from "./contracts.ts";
import { claimMessage, completeMessage, findConversation, findMessageByRequest, finishMessage, messageError } from "./conversations-store.ts";

/** §10.2: question ≤ 2,000 characters; the whole body ≤ 16 KB. */
export const MAX_ASK_BODY_BYTES = 16 * 1024;
/**
 * The route's `maxDuration` is 120 s. The answer must finish (or fail with `ANSWER_TIMED_OUT`) before then, and the
 * lease outlives the function, so a live request is never reported as interrupted.
 */
export const ASK_DEADLINE_MS = 100_000;
export const MESSAGE_LEASE_SECONDS = 180;

/** Identifies the prompt and output schema an answer was generated with (`messages.prompt_version`). */
export const RESEARCH_PROMPT_VERSION = `sha256:${createHash("sha256")
  .update(RESEARCH_SYSTEM_INSTRUCTION).update("\n").update(JSON.stringify(RESEARCH_ANSWER_RESPONSE_SCHEMA))
  .digest("hex").slice(0, 16)}`;

export const INSUFFICIENT_EVIDENCE_TEXT = "No passage of the paper matched this question, so it can't be answered from the paper.";

export type AskDependencies = {
  /** The service-role client. */
  client: SupabaseClient;
  /** Production: `defaultSearchDependencies(client, process.env)`. */
  search: SearchDependencies;
  /** Production: `generateResearchAnswer(input, userId)`, which reserves each model call. */
  answer: (input: GroundedAnswerInput) => Promise<GroundedAnswer>;
  /** The generation model, recorded on the message. */
  model: string | null;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
  leaseSeconds?: number;
  deadlineMs?: number;
};

export type AskContext = {
  /** An account ID the route has already verified. */
  userId: string;
  conversationId: string;
  body: unknown;
  /** `request.signal`: aborts when the client disconnects. */
  signal: AbortSignal;
};

/** The streamed response, and the work behind it (the route keeps the function alive with `after(() => done)`). */
export type AskStarted = { response: Response; done: Promise<void> };

// ---------------------------------------------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------------------------------------------

const conversationNotFound = () => new WorkspaceError("CONVERSATION_NOT_FOUND", "This conversation could not be found.", 404);

export function parseAskRequest(body: unknown): AskRequest {
  const parsed = AskRequestSchema.safeParse(body);
  if (!parsed.success) {
    const question = parsed.error.issues.some((issue) => issue.path[0] === "question");
    throw question
      ? new WorkspaceError("INVALID_QUESTION", "Ask a question of 1 to 2,000 characters.", 400)
      : new WorkspaceError("INVALID_REQUEST", "The question request could not be read.", 400);
  }
  if (parsed.data.mode !== "ask") throw new WorkspaceError("MODE_NOT_SUPPORTED", "Only questions about the whole paper can be asked so far.", 400);
  return parsed.data;
}

/** A stored message for the same request ID must be the same question in the same conversation. */
function assertSameRequest(message: ResearchMessage, conversationId: string, request: AskRequest): void {
  if (message.conversationId !== conversationId || message.question !== request.question || message.mode !== request.mode || message.depth !== request.depth) {
    throw new WorkspaceError("REQUEST_ID_REUSED", "This request ID was already used for a different question. Ask with a new request ID.", 409);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// NDJSON
// ---------------------------------------------------------------------------------------------------------------

type EventStream = { stream: ReadableStream<Uint8Array>; send: (event: MessageEvent) => void; close: () => void };

/** A stream whose `send` validates each event against the contract and drops it once the client is gone. */
function eventStream(onCancel: () => void): EventStream {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let open = true;
  const stream = new ReadableStream<Uint8Array>({
    start(value) { controller = value; },
    cancel() { open = false; onCancel(); },
  });
  return {
    stream,
    send(event) {
      if (!open || !controller) return;
      controller.enqueue(encoder.encode(`${JSON.stringify(MessageEventSchema.parse(event))}\n`));
    },
    close() {
      if (!open || !controller) return;
      open = false;
      controller.close();
    },
  };
}

function ndjsonResponse(stream: ReadableStream<Uint8Array>): Response {
  return new Response(stream, { status: 200, headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "private, no-store", "X-Accel-Buffering": "no" } });
}

/** The events that replay a stored message: `accepted`, then its answer or its error (none while it is pending). */
export function replayEvents(message: ResearchMessage): MessageEvent[] {
  const accepted: MessageEvent = { type: "accepted", messageId: message.id, requestId: message.requestId, status: message.status, replayed: true };
  if (message.answer) return [accepted, { type: "complete", message: message.answer, ...(message.warning ? { warning: message.warning } : {}) }];
  if (message.error) return [accepted, { type: "error", ...message.error }];
  return [accepted];
}

function replay(message: ResearchMessage, log: (event: Record<string, unknown>) => void): AskStarted {
  const events = eventStream(() => undefined);
  for (const event of replayEvents(message)) events.send(event);
  events.close();
  log({ event: "research.ask.replay", conversationId: message.conversationId, messageId: message.id, status: message.status });
  return { response: ndjsonResponse(events.stream), done: Promise.resolve() };
}

// ---------------------------------------------------------------------------------------------------------------
// Evidence helpers
// ---------------------------------------------------------------------------------------------------------------

/** What the `evidence` event shows: IDs, labels, pages and section titles, never the evidence text. */
export function evidenceSummaries(pack: EvidencePack): Extract<MessageEvent, { type: "evidence" }>["items"] {
  return pack.items.map((item) => ({
    id: item.id,
    ...(item.label ? { label: item.label } : {}),
    pages: [...item.pages],
    ...(item.sectionPath.length > 0 ? { sectionPath: [...item.sectionPath] } : {}),
  }));
}

/** `messages.evidence_snapshot` (§9.3): provenance and a text hash per item, so the evidence can be re-checked later. */
export function evidenceSnapshot(pack: EvidencePack | null): Array<Record<string, unknown>> {
  return (pack?.items ?? []).map((item) => ({
    id: item.id, paperVersionId: item.paperVersionId, ...(item.buildId ? { buildId: item.buildId } : {}),
    elementIds: [...item.elementIds], textSha256: createHash("sha256").update(item.text, "utf8").digest("hex"),
  }));
}

/** §6.6: nothing survived retrieval, so the answer is "insufficient evidence" without a generation call. */
export function insufficientEvidenceAnswer(messageId: string): AnswerMessage {
  return AnswerMessageSchema.parse({ id: messageId, outcome: "insufficient_evidence", blocks: [{ type: "uncertainty", text: INSUFFICIENT_EVIDENCE_TEXT }] });
}

const citationDocumentRow = z.object({
  build_id: UuidSchema, paper_version_id: UuidSchema, builder_version: z.string().min(1), extractor_version: ExtractorVersionSchema,
  pdf_sha256: Sha256Schema, quality: BuildQualitySchema, arxiv_id: ArxivIdSchema, version: z.int().min(1), title: z.string().min(1),
  authors: z.array(z.string().min(1)), license_url: z.string().min(1).nullable(),
  pages: z.array(DocumentPageSchema), elements: z.array(DocumentElementSchema),
});

/**
 * The parts of each cited build that §8.5 step 5 needs: the pack's elements and every page their spans touch. The
 * result has the `CanonicalDocument` shape the citation pipeline reads, but holds only those elements, and pages that
 * were not loaded are empty placeholders (no element span points at them). A build whose rows do not validate is left
 * out, so its citations are `unlocated` rather than failing the answer.
 */
export async function loadCitationDocuments(client: SupabaseClient, indexVersionIds: readonly string[], pack: EvidencePack): Promise<CanonicalDocument[]> {
  const refs = new Map<string, Set<string>>();
  for (const item of pack.items) {
    if (item.origin !== "paper" || !item.buildId) continue;
    const ids = refs.get(item.buildId) ?? new Set<string>();
    for (const id of item.elementIds) ids.add(id);
    refs.set(item.buildId, ids);
  }
  if (refs.size === 0 || indexVersionIds.length === 0) return [];
  const { data, error } = await client.rpc("load_citation_documents", {
    p_index_version_ids: indexVersionIds,
    p_refs: [...refs].map(([buildId, ids]) => ({ buildId, elementIds: [...ids].sort() })),
  });
  if (error) throw error;
  return z.array(z.unknown()).max(refs.size).parse(data).flatMap((value) => {
    const parsed = citationDocumentRow.safeParse(value);
    if (!parsed.success || !refs.has(parsed.data.build_id)) return [];
    const row = parsed.data;
    const pageCount = Math.max(0, ...row.pages.map((page) => page.page));
    const pages: DocumentPage[] = Array.from({ length: pageCount }, (_, index) => ({ page: index + 1, viewBox: [0, 0, 1, 1], rotation: 0, text: "", lineBoxes: [] }));
    for (const page of row.pages) pages[page.page - 1] = page;
    if (pages.length === 0) return [];
    return [{
      build: { id: row.build_id, paperVersionId: row.paper_version_id, builderVersion: row.builder_version, extractorVersion: row.extractor_version, pdfSha256: row.pdf_sha256, quality: row.quality },
      metadata: { arxivId: row.arxiv_id, version: row.version, title: row.title, authors: row.authors, ...(row.license_url ? { licenseUrl: row.license_url } : {}) },
      pages,
      elements: row.elements,
      relations: [],
    }];
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Failures
// ---------------------------------------------------------------------------------------------------------------

/** The stored and streamed error for a failed answer. Never includes provider or database detail. */
export function failureFor(error: unknown, timedOut: boolean): ApiError {
  if (timedOut) return messageError("ANSWER_TIMED_OUT");
  if (error instanceof WorkspaceError) return messageError(error.code);
  if (error instanceof AiUsageLimitedError) return messageError("AI_USAGE_LIMIT_REACHED", error.retryAfterSeconds);
  if (error instanceof AiUsageUnavailableError) return messageError("AI_USAGE_UNAVAILABLE");
  const gemini = error instanceof GeminiConfigurationError || error instanceof GeminiProviderError || error instanceof GeminiInvalidResponseError
    || (error instanceof Error && error.name === "TimeoutError");
  if (gemini) return messageError(toPublicGeminiError(error).code);
  return messageError("ANSWER_UNAVAILABLE");
}

function citationCounts(answer: AnswerMessage): Record<string, number> {
  const counts: Record<string, number> = { verified: 0, element_only: 0, unlocated: 0, rejected: 0 };
  for (const block of answer.blocks) {
    if (block.type !== "paper_claim" && block.type !== "interpretation") continue;
    for (const citation of block.citations) counts[citation.status] += 1;
  }
  return counts;
}

function rejectionCounts(grounded: GroundedAnswer | null): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const rejection of grounded?.verification.rejections ?? []) counts[rejection.reason] = (counts[rejection.reason] ?? 0) + 1;
  return counts;
}

function retrievalRecord(search: HybridSearchResult, pack: EvidencePack | null, droppedUnauthorized: number): Record<string, unknown> {
  return {
    configVersion: search.configVersion, configHash: search.configHash, degraded: search.degraded?.reason ?? null,
    weakRetrieval: search.weakRetrieval, categories: search.route.categories, missingReferences: search.missingReferences.length,
    counts: search.counts, timings: search.timings,
    evidence: { items: pack?.items.length ?? 0, tokenEstimate: pack?.tokenEstimate ?? 0, truncated: pack?.truncated ?? false, droppedUnauthorized },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The flow
// ---------------------------------------------------------------------------------------------------------------

type Pending = { message: ResearchMessage; request: AskRequest; paperVersionIds: string[] };

function run(deps: AskDependencies, context: AskContext, pending: Pending): AskStarted {
  const now = deps.now ?? (() => performance.now());
  const log = deps.log ?? ((event) => console.warn(JSON.stringify(event)));
  const startedAt = now();
  const { client } = deps;
  const { userId } = context;
  const { message, request } = pending;
  const cancel = new AbortController();
  const deadline = AbortSignal.timeout(deps.deadlineMs ?? ASK_DEADLINE_MS);
  const signal = AbortSignal.any([context.signal, cancel.signal, deadline]);
  const clientGone = () => context.signal.aborted || cancel.signal.aborted;
  const events = eventStream(() => cancel.abort());
  const entry: Record<string, unknown> = { event: "research.ask", conversationId: message.conversationId, messageId: message.id, mode: request.mode, depth: request.depth, papers: pending.paperVersionIds.length };

  const work = async (): Promise<void> => {
    events.send({ type: "accepted", messageId: message.id, requestId: message.requestId, status: "pending", replayed: false });
    events.send({ type: "progress", stage: "retrieving" });
    const search = await hybridSearch(deps.search, { userId, paperVersionIds: pending.paperVersionIds, question: request.question, signal });
    signal.throwIfAborted();
    const assembly = assembleEvidencePack(evidenceAssemblyInput(search));
    const { pack } = assembly;
    const retrievedAt = now();
    Object.assign(entry, {
      hits: search.counts.hits, pool: search.counts.pool, evidenceCount: pack?.items.length ?? 0, degraded: search.degraded?.reason ?? null,
      weakRetrieval: search.weakRetrieval, droppedUnauthorized: assembly.droppedUnauthorized, retrievalMs: Math.round(retrievedAt - startedAt),
      embedMs: Math.round(search.timings.embedMs),
    });
    if (assembly.droppedUnauthorized > 0) log({ event: "research.ask.unauthorized_evidence", messageId: message.id, dropped: assembly.droppedUnauthorized });

    let answer: AnswerMessage;
    let grounded: GroundedAnswer | null = null;
    if (!pack) {
      answer = insufficientEvidenceAnswer(message.id);
    } else {
      events.send({ type: "evidence", items: evidenceSummaries(pack) });
      const documents = await loadCitationDocuments(client, search.indexVersionIds, pack);
      signal.throwIfAborted();
      events.send({ type: "progress", stage: "generating" });
      const generationStarted = now();
      grounded = await deps.answer({
        question: request.question, pack, depth: request.depth, weakRetrieval: search.weakRetrieval,
        authorizedPaperVersionIds: search.paperVersionIds, documents, messageId: message.id, signal,
      });
      entry.generationMs = Math.round(now() - generationStarted);
      events.send({ type: "progress", stage: "validating" });
      answer = grounded.message;
    }
    signal.throwIfAborted();

    const warning = grounded?.warning ?? null;
    Object.assign(entry, {
      outcome: answer.outcome, generationCalls: grounded?.calls ?? 0, repair: grounded?.repair ?? "none", warning,
      blocks: answer.blocks.length, citations: citationCounts(answer), rejectedByReason: rejectionCounts(grounded),
      securityEvents: grounded?.verification.securityEvents.length ?? 0,
    });
    const completed = await completeMessage(client, userId, {
      messageId: message.id, answer, warning, indexVersionIds: search.indexVersionIds, evidenceSnapshot: evidenceSnapshot(pack),
      retrieval: retrievalRecord(search, pack, assembly.droppedUnauthorized), model: grounded ? deps.model : null,
      promptVersion: RESEARCH_PROMPT_VERSION, usage: { generationCalls: grounded?.calls ?? 0, repair: grounded?.repair ?? "none", denseSearch: search.degraded === null },
      latencyMs: now() - startedAt,
    });
    if (!completed) {
      // The lease expired (reads already report it as interrupted): write that state now. A row that was ended
      // elsewhere is left as it is (finish only changes a pending row).
      entry.status = "failed";
      entry.errorCode = "INTERRUPTED";
      await finishMessage(client, userId, message.id, "failed", "INTERRUPTED", now() - startedAt);
      events.send({ type: "error", ...messageError("INTERRUPTED") });
      return;
    }
    entry.status = "complete";
    events.send({ type: "complete", message: answer, ...(warning ? { warning } : {}) });
  };

  const done = work().catch(async (error: unknown) => {
    const cancelled = clientGone();
    const failure = cancelled ? messageError("CANCELLED") : failureFor(error, deadline.aborted);
    entry.status = cancelled ? "cancelled" : "failed";
    entry.errorCode = failure.code;
    entry.errorName = error instanceof Error ? error.name : "unknown";
    try {
      await finishMessage(client, userId, message.id, cancelled ? "cancelled" : "failed", failure.code, now() - startedAt);
    } catch (finishError: unknown) {
      // The lease expires instead; reads then report the message as interrupted.
      entry.finishFailed = finishError instanceof Error ? finishError.name : "unknown";
    }
    if (!cancelled) events.send({ type: "error", ...failure });
  }).catch(() => {
    entry.streamFailed = true;
  }).finally(() => {
    entry.totalMs = Math.round(now() - startedAt);
    events.close();
    log(entry);
  });

  return { response: ndjsonResponse(events.stream), done };
}

/**
 * Validates, authorizes and claims a question, then streams its answer (see the module comment). Throws
 * `WorkspaceError` (400, 404, 409) before the stream starts; the route turns those into JSON error responses.
 */
export async function startAsk(deps: AskDependencies, context: AskContext): Promise<AskStarted> {
  const log = deps.log ?? ((event) => console.warn(JSON.stringify(event)));
  if (!UuidSchema.safeParse(context.conversationId).success || !UuidSchema.safeParse(context.userId).success) throw conversationNotFound();
  const request = parseAskRequest(context.body);
  const conversation = await findConversation(deps.client, context.userId, context.conversationId);
  if (!conversation) throw conversationNotFound();

  const existing = await findMessageByRequest(deps.client, context.userId, request.requestId);
  if (existing) {
    assertSameRequest(existing, conversation.id, request);
    return replay(existing, log);
  }

  if (conversation.paperVersionIds.length === 0) {
    throw new WorkspaceError("CONVERSATION_HAS_NO_PAPERS", "This conversation's papers were removed from your library. Start a new conversation.", 409);
  }
  // 404 for a version no longer in the library, 409 PAPER_NOT_READY until every paper is askable.
  await resolveSearchScope(deps.client, context.userId, conversation.paperVersionIds, deps.search.config);

  const claimed = await claimMessage(deps.client, context.userId, {
    conversationId: conversation.id, requestId: request.requestId, mode: request.mode, depth: request.depth, question: request.question,
    leaseSeconds: deps.leaseSeconds ?? MESSAGE_LEASE_SECONDS,
  });
  if (!claimed) throw conversationNotFound();
  if (!claimed.created) {
    assertSameRequest(claimed.message, conversation.id, request);
    return replay(claimed.message, log);
  }
  return run(deps, context, { message: claimed.message, request, paperVersionIds: conversation.paperVersionIds });
}
