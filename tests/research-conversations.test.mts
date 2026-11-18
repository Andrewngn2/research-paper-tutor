/**
 * T0051 conversations and the ask route, against an in-memory fake of the Data API (tests/research-conversations-fake.mts)
 * with a fake query embedder and a fake Gemini answer. No network, no Gemini, no Supabase. The handlers tested here are
 * exactly what the route files call (they only add requireApiUser and the service-role client).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { AiUsageLimitedError } from "../src/lib/ai-usage-policy.ts";
import { WorkspaceError } from "../src/lib/paper-workspaces-http.ts";
import {
  INSUFFICIENT_EVIDENCE_TEXT, RESEARCH_PROMPT_VERSION, startAsk, type AskDependencies, type AskStarted,
} from "../src/lib/research/ask.ts";
import { answerWithEvidence, type GroundedAnswerInput } from "../src/lib/research/answer.ts";
import {
  ConversationDetailSchema, ConversationPageSchema, MessageEventSchema, MessagePageSchema, ResearchMessageSchema,
  type EvidencePack, type MessageEvent, type ResearchAnswer,
} from "../src/lib/research/contracts.ts";
import {
  CONVERSATION_PAGE_SIZE, createConversation, getConversationDetail, getMessage, getMessageHistory, listConversations,
} from "../src/lib/research/conversations-store.ts";
import { researchErrorResult } from "../src/lib/research/submission.ts";
import { GEMINI_EMBEDDING_SPACE } from "../src/lib/retrieval/embeddings.ts";
import { BUILD, DOCUMENT, FakeResearchDb, INDEX, PAPER } from "./research-conversations-fake.mts";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER_PAPER = "55555555-5555-4555-8555-555555555555";
const QUESTION = "What effective size did run A keep at the threshold?";
const requestId = (n: number) => `${n.toString(16).padStart(8, "0")}-1111-4111-8111-111111111111`;

// ---------------------------------------------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------------------------------------------

function unitVector(): number[] {
  const vector = new Array<number>(GEMINI_EMBEDDING_SPACE.dimensions).fill(0);
  vector[0] = 1;
  return vector;
}

/** A grounded answer for whatever pack it is given: one verifiable claim, one fabricated citation. */
function answerFor(pack: EvidencePack): ResearchAnswer {
  const item = pack.items.find((candidate) => candidate.text.includes("run A kept"));
  assert.ok(item, "the pack holds the results paragraph");
  return {
    outcome: "answered",
    blocks: [
      { type: "paper_claim", text: "Run A kept an effective size of 0.42.", citations: [{ evidenceId: item.id, quote: "run A kept an effective size of 0.42" }] },
      { type: "interpretation", text: "So run A did not resample under this rule.", citations: [{ evidenceId: "E9", quote: "an invented quote that is not in the pack" }] },
    ],
  };
}

type Counters = { reserved: number; embedded: number; generated: number; inputs: GroundedAnswerInput[] };

function setup(options: { answer?: AskDependencies["answer"]; deadlineMs?: number; leaseSeconds?: number } = {}) {
  const db = new FakeResearchDb();
  db.addToLibrary(USER_A);
  const counters: Counters = { reserved: 0, embedded: 0, generated: 0, inputs: [] };
  const logs: Array<Record<string, unknown>> = [];
  const deps = (): AskDependencies => ({
    client: db.client,
    search: {
      client: db.client,
      reserveQueryEmbedding: async () => { counters.reserved += 1; },
      embedQuery: async () => { counters.embedded += 1; return unitVector(); },
    },
    answer: options.answer ?? (async (input) => {
      counters.inputs.push(input);
      return answerWithEvidence(input, async () => { counters.generated += 1; return JSON.stringify(answerFor(input.pack)); });
    }),
    model: "gemini-test",
    log: (event) => logs.push(event),
    ...(options.deadlineMs === undefined ? {} : { deadlineMs: options.deadlineMs }),
    ...(options.leaseSeconds === undefined ? {} : { leaseSeconds: options.leaseSeconds }),
  });
  return { db, counters, logs, deps };
}

async function newConversation(db: FakeResearchDb, userId = USER_A, papers = [PAPER]): Promise<string> {
  const result = await createConversation(db.client, userId, { paperVersionIds: papers, title: "Filter notes" });
  assert.equal(result.status, 201);
  return result.body.conversation.id;
}

async function readEvents(response: Response): Promise<MessageEvent[]> {
  const text = await response.text();
  return text.trimEnd().split("\n").filter(Boolean).map((line) => MessageEventSchema.parse(JSON.parse(line)));
}

async function ask(deps: AskDependencies, conversationId: string, body: Record<string, unknown>, signal = new AbortController().signal, userId = USER_A): Promise<AskStarted> {
  return startAsk(deps, { userId, conversationId, body, signal });
}

async function askAndRead(deps: AskDependencies, conversationId: string, body: Record<string, unknown>): Promise<MessageEvent[]> {
  const started = await ask(deps, conversationId, body);
  const events = await readEvents(started.response);
  await started.done;
  return events;
}

async function rejectsWith(promise: Promise<unknown>, code: string, status: number): Promise<void> {
  await assert.rejects(promise, (error: unknown) => error instanceof WorkspaceError && error.code === code && error.status === status);
}

/** An answer function that waits until its signal aborts, then throws like fetch does. */
function hangingAnswer(onStart: () => void): AskDependencies["answer"] {
  return (input) => new Promise((_resolve, reject) => {
    onStart();
    const signal = input.signal;
    assert.ok(signal, "the answer receives the request's signal");
    signal.addEventListener("abort", () => reject(signal.reason instanceof Error ? signal.reason : new Error("aborted")), { once: true });
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------------------------------------------

test("create: 201 with the papers in order; 404 for a paper outside the library; 400 for a bad body", async () => {
  const { db } = setup();
  const created = await createConversation(db.client, USER_A, { paperVersionIds: [PAPER], title: "  Filter notes " });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.conversation.paperVersionIds, [PAPER]);
  assert.equal(created.body.conversation.title, "Filter notes");

  db.addToLibrary(USER_B, OTHER_PAPER);
  await rejectsWith(createConversation(db.client, USER_A, { paperVersionIds: [PAPER, OTHER_PAPER] }), "PAPER_VERSION_NOT_FOUND", 404);
  await rejectsWith(createConversation(db.client, USER_B, { paperVersionIds: [PAPER] }), "PAPER_VERSION_NOT_FOUND", 404);
  const six = Array.from({ length: 6 }, (_, i) => requestId(i));
  for (const body of [{ paperVersionIds: [] }, { paperVersionIds: six }, { paperVersionIds: [PAPER, PAPER] }, { paperVersionIds: ["nope"] },
    { paperVersionIds: [PAPER], title: "x".repeat(201) }, { paperVersionIds: [PAPER], extra: 1 }]) {
    await rejectsWith(createConversation(db.client, USER_A, body), "INVALID_CONVERSATION", 400);
  }
  assert.equal(db.conversations.length, 1);
});

test("list: only the caller's conversations, newest activity first, filtered by paper, with a keyset cursor", async () => {
  const { db } = setup();
  db.addToLibrary(USER_B);
  for (let i = 0; i < CONVERSATION_PAGE_SIZE + 2; i += 1) {
    db.clock += 1000;
    await newConversation(db);
  }
  await newConversation(db, USER_B);
  const first = await listConversations(db.client, USER_A, { paperVersionId: null, cursor: null });
  ConversationPageSchema.parse(first.body);
  assert.equal(first.body.items.length, CONVERSATION_PAGE_SIZE);
  assert.ok(first.body.nextCursor);
  const second = await listConversations(db.client, USER_A, { paperVersionId: null, cursor: first.body.nextCursor });
  assert.equal(second.body.items.length, 2);
  assert.equal(second.body.nextCursor, null);
  const all = [...first.body.items, ...second.body.items];
  assert.equal(new Set(all.map((c) => c.id)).size, CONVERSATION_PAGE_SIZE + 2);
  assert.ok(all.every((c, i) => i === 0 || all[i - 1].updatedAt >= c.updatedAt));
  assert.equal((await listConversations(db.client, USER_A, { paperVersionId: OTHER_PAPER, cursor: null })).body.items.length, 0);
  assert.equal((await listConversations(db.client, USER_B, { paperVersionId: PAPER, cursor: null })).body.items.length, 1);
  await rejectsWith(listConversations(db.client, USER_A, { paperVersionId: "nope", cursor: null }), "INVALID_REQUEST", 400);
  await rejectsWith(listConversations(db.client, USER_A, { paperVersionId: null, cursor: "!!" }), "INVALID_CURSOR", 400);
});

test("another user's conversation and message return 404 on every route", async () => {
  const { db, deps, counters } = setup();
  const conversationId = await newConversation(db);
  await askAndRead(deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  const messageId = String(db.messages[0].id);
  db.addToLibrary(USER_B);

  await rejectsWith(getConversationDetail(db.client, USER_B, conversationId), "CONVERSATION_NOT_FOUND", 404);
  await rejectsWith(getMessageHistory(db.client, USER_B, conversationId, null), "CONVERSATION_NOT_FOUND", 404);
  await rejectsWith(getMessage(db.client, USER_B, messageId), "MESSAGE_NOT_FOUND", 404);
  await rejectsWith(ask(deps(), conversationId, { requestId: requestId(2), question: QUESTION }, undefined, USER_B), "CONVERSATION_NOT_FOUND", 404);
  // B reusing A's request ID in B's own conversation sees nothing of A's message.
  const bConversation = await newConversation(db, USER_B);
  const events = await (async () => { const s = await ask(deps(), bConversation, { requestId: requestId(1), question: QUESTION }, undefined, USER_B); const e = await readEvents(s.response); await s.done; return e; })();
  assert.equal(events[0].type === "accepted" && events[0].replayed, false);
  assert.notEqual(events[0].type === "accepted" ? events[0].messageId : "", messageId);
  // Malformed IDs are 404 too.
  await rejectsWith(getConversationDetail(db.client, USER_A, "not-a-uuid"), "CONVERSATION_NOT_FOUND", 404);
  await rejectsWith(getMessage(db.client, USER_A, "not-a-uuid"), "MESSAGE_NOT_FOUND", 404);
  await rejectsWith(ask(deps(), "not-a-uuid", { requestId: requestId(3), question: QUESTION }), "CONVERSATION_NOT_FOUND", 404);
  assert.equal(counters.generated, 2);
});

// ---------------------------------------------------------------------------------------------------------------
// Asking
// ---------------------------------------------------------------------------------------------------------------

test("ask: the NDJSON events in order, one embedding and one generation call, and the message and citations persisted", async () => {
  const { db, deps, counters, logs } = setup();
  const conversationId = await newConversation(db);
  const events = await askAndRead(deps(), conversationId, { requestId: requestId(1), question: QUESTION, depth: "brief" });

  assert.deepEqual(events.map((e) => (e.type === "progress" ? `progress:${e.stage}` : e.type)), [
    "accepted", "progress:retrieving", "evidence", "progress:generating", "progress:validating", "complete",
  ]);
  assert.equal(counters.reserved, 1);
  assert.equal(counters.embedded, 1);
  assert.equal(counters.generated, 1);
  const [accepted, , evidence] = events;
  assert.ok(accepted.type === "accepted" && accepted.status === "pending" && accepted.replayed === false && accepted.requestId === requestId(1));
  assert.ok(evidence.type === "evidence");
  assert.ok(evidence.items.length >= 1);
  assert.equal(JSON.stringify(evidence).includes("effective size"), false, "the evidence event never carries evidence text");

  const complete = events.at(-1);
  assert.ok(complete?.type === "complete");
  assert.equal(complete.message.id, accepted.messageId);
  const claim = complete.message.blocks[0];
  assert.ok(claim.type === "paper_claim");
  assert.equal(claim.citations[0].status, "verified");
  assert.equal(claim.citations[0].anchor?.pdfSha256, DOCUMENT.build.pdfSha256);
  assert.equal(claim.citations[0].page, 2);

  // The answer function got the request's depth, the authorized scope, the documents and the signal.
  const input = counters.inputs[0];
  assert.equal(input.depth, "brief");
  assert.deepEqual(input.authorizedPaperVersionIds, [PAPER]);
  assert.equal(input.documents?.[0].build.id, BUILD);
  assert.ok(input.signal);

  const stored = db.messages[0];
  assert.equal(stored.status, "complete");
  assert.deepEqual(stored.index_version_ids, [INDEX]);
  assert.equal(stored.prompt_version, RESEARCH_PROMPT_VERSION);
  assert.equal(stored.model, "gemini-test");
  assert.deepEqual(stored.usage, { generationCalls: 1, repair: "none", denseSearch: true });
  assert.ok(Array.isArray(stored.evidence_snapshot) && JSON.stringify(stored.evidence_snapshot).includes("textSha256"));
  assert.equal(JSON.stringify(stored.evidence_snapshot).includes("effective size"), false);
  assert.equal((stored.retrieval as Record<string, unknown>).configVersion, "retrieval-v1");

  // message_citations: the verified one with element refs and the anchor; the fabricated one rejected.
  assert.equal(db.citations.length, 2);
  const [verified, rejected] = db.citations;
  assert.deepEqual([verified.block_index ?? verified.blockIndex, verified.status, verified.buildId, verified.elementIds], [0, "verified", BUILD, ["el_000011"]]);
  assert.equal((verified.pdfAnchor as { type: string }).type, "pdf_text");
  assert.deepEqual([rejected.status, rejected.reason, rejected.paperVersionId], ["rejected", "unknown_id", undefined]);

  // Reads return the same final state.
  const read = await getMessage(db.client, USER_A, accepted.messageId);
  assert.deepEqual(read.body.message.answer, complete.message);
  const detail = await getConversationDetail(db.client, USER_A, conversationId);
  ConversationDetailSchema.parse(detail.body);
  assert.equal(detail.body.messages.length, 1);
  assert.equal(detail.body.messages[0].question, QUESTION);

  // One log line for the ask, with IDs, counts and durations only.
  const line = logs.find((entry) => entry.event === "research.ask");
  assert.ok(line);
  assert.equal(line.status, "complete");
  assert.equal(line.generationCalls, 1);
  assert.equal(typeof line.totalMs, "number");
  const logged = JSON.stringify(logs);
  for (const secret of [QUESTION, "effective size", "run A kept", "resampl", "0.42"]) assert.equal(logged.includes(secret), false, secret);
});

test("idempotency: a retry with the same requestId replays the stored answer with no AI call, embedding included", async () => {
  const { db, deps, counters } = setup();
  const conversationId = await newConversation(db);
  const body = { requestId: requestId(1), question: QUESTION };
  const first = await askAndRead(deps(), conversationId, body);
  const callsBefore = db.calls.length;

  const replay = await askAndRead(deps(), conversationId, body);
  assert.deepEqual(replay.map((e) => e.type), ["accepted", "complete"]);
  assert.ok(replay[0].type === "accepted" && replay[0].replayed && replay[0].status === "complete");
  assert.deepEqual(replay[1], first.at(-1));
  assert.deepEqual([counters.reserved, counters.embedded, counters.generated], [1, 1, 1]);
  // The replay read only the conversation and the stored message: no scope, search or claim call.
  assert.deepEqual(db.calls.slice(callsBefore).map((call) => call.fn), ["get_conversation", "get_message_by_request"]);
  assert.equal(db.messages.length, 1);

  // A new requestId asks again; a reused one with another question or conversation is refused.
  await askAndRead(deps(), conversationId, { requestId: requestId(2), question: QUESTION });
  assert.deepEqual([counters.embedded, counters.generated], [2, 2]);
  assert.deepEqual(db.messages.map((m) => m.ordinal), [1, 2]);
  await rejectsWith(ask(deps(), conversationId, { requestId: requestId(1), question: "Something else?" }), "REQUEST_ID_REUSED", 409);
  await rejectsWith(ask(deps(), conversationId, { requestId: requestId(1), question: QUESTION, depth: "detailed" }), "REQUEST_ID_REUSED", 409);
  const otherConversation = await newConversation(db);
  await rejectsWith(ask(deps(), otherConversation, body), "REQUEST_ID_REUSED", 409);
  assert.deepEqual([counters.embedded, counters.generated], [2, 2]);
});

test("idempotency: two concurrent requests with one requestId make one set of AI calls; the loser replays the pending row", async () => {
  const { db, deps, counters } = setup();
  const conversationId = await newConversation(db);
  const body = { requestId: requestId(7), question: QUESTION };
  // Both pass the lookup before either claims: hold the first claim until the second has looked up.
  let release: () => void = () => undefined;
  db.gate = { fn: "claim_message", wait: new Promise<void>((resolve) => { release = resolve; }) };
  const firstStarted = ask(deps(), conversationId, body);
  while (db.callsOf("get_message_by_request").length < 1) await new Promise((resolve) => setImmediate(resolve));
  const secondStarted = ask(deps(), conversationId, body);
  while (db.callsOf("claim_message").length < 2) await new Promise((resolve) => setImmediate(resolve));
  release();
  const [a, b] = await Promise.all([firstStarted, secondStarted]);
  const [eventsA, eventsB] = await Promise.all([readEvents(a.response), readEvents(b.response)]);
  await Promise.all([a.done, b.done]);

  const replayed = [eventsA, eventsB].filter((events) => events[0].type === "accepted" && events[0].replayed);
  assert.equal(replayed.length, 1);
  assert.equal(db.messages.length, 1);
  assert.deepEqual([counters.reserved, counters.embedded, counters.generated], [1, 1, 1]);
  const ids = [eventsA, eventsB].map((events) => (events[0].type === "accepted" ? events[0].messageId : ""));
  assert.equal(ids[0], ids[1]);
});

test("a paper that isn't askable returns 409 PAPER_NOT_READY before any message or AI call", async () => {
  const { db, deps, counters } = setup();
  const conversationId = await newConversation(db);
  db.active.set(PAPER, null);
  await rejectsWith(ask(deps(), conversationId, { requestId: requestId(1), question: QUESTION }), "PAPER_NOT_READY", 409);
  assert.equal(researchErrorResult(new WorkspaceError("PAPER_NOT_READY", "x", 409)).status, 409);
  assert.equal(db.messages.length, 0);
  assert.deepEqual([counters.reserved, counters.embedded, counters.generated], [0, 0, 0]);

  // Once the paper is askable the same requestId asks normally.
  db.active.set(PAPER, INDEX);
  const events = await askAndRead(deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  assert.equal(events.at(-1)?.type, "complete");

  // A paper removed from the library leaves the conversation without papers: 409 before any work.
  db.removeFromLibrary(USER_A);
  await rejectsWith(ask(deps(), conversationId, { requestId: requestId(2), question: QUESTION }), "CONVERSATION_HAS_NO_PAPERS", 409);
  // The earlier answer still replays.
  const replay = await askAndRead(deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  assert.deepEqual(replay.map((e) => e.type), ["accepted", "complete"]);
});

test("bad bodies are 400 before any database work beyond the conversation", async () => {
  const { db, deps } = setup();
  const conversationId = await newConversation(db);
  await rejectsWith(ask(deps(), conversationId, { requestId: requestId(1), question: "x".repeat(2001) }), "INVALID_QUESTION", 400);
  await rejectsWith(ask(deps(), conversationId, { requestId: requestId(1), question: "   " }), "INVALID_QUESTION", 400);
  await rejectsWith(ask(deps(), conversationId, { requestId: "nope", question: QUESTION }), "INVALID_REQUEST", 400);
  await rejectsWith(ask(deps(), conversationId, { requestId: requestId(1), question: QUESTION, mode: "explain_selection" }), "MODE_NOT_SUPPORTED", 400);
  await rejectsWith(ask(deps(), conversationId, { requestId: requestId(1), question: QUESTION, selection: {} }), "INVALID_REQUEST", 400);
  await rejectsWith(ask(deps(), conversationId, { requestId: requestId(1), question: QUESTION, depth: "huge" }), "INVALID_REQUEST", 400);
  assert.equal(db.messages.length, 0);
});

test("cancellation: a client disconnect aborts the Gemini call and records the message as cancelled", async () => {
  let generating: () => void = () => undefined;
  const started = new Promise<void>((resolve) => { generating = resolve; });
  const { db, deps } = setup({ answer: hangingAnswer(() => generating()) });
  const conversationId = await newConversation(db);
  const client = new AbortController();
  const run = await ask(deps(), conversationId, { requestId: requestId(1), question: QUESTION }, client.signal);
  const reading = readEvents(run.response).catch(() => []);
  await started;
  client.abort();
  await run.done;
  const events = await reading;
  assert.equal(events.some((e) => e.type === "complete" || e.type === "error"), false, "nothing is sent to a departed client");
  const stored = db.messages[0];
  assert.deepEqual([stored.status, stored.error_code], ["cancelled", "CANCELLED"]);
  assert.equal(db.citations.length, 0);
  const read = ResearchMessageSchema.parse((await getMessage(db.client, USER_A, String(stored.id))).body.message);
  assert.deepEqual([read.status, read.error?.code], ["cancelled", "CANCELLED"]);
  // A retry with the same requestId replays the cancellation; a new requestId asks again.
  const replay = await askAndRead(deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  assert.deepEqual(replay.map((e) => e.type), ["accepted", "error"]);
  assert.ok(replay[1].type === "error" && replay[1].code === "CANCELLED");
});

test("cancellation: cancelling the response stream is a disconnect too", async () => {
  let generating: () => void = () => undefined;
  const started = new Promise<void>((resolve) => { generating = resolve; });
  const { db, deps, logs } = setup({ answer: hangingAnswer(() => generating()) });
  const conversationId = await newConversation(db);
  const run = await ask(deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  const reader = run.response.body?.getReader();
  assert.ok(reader);
  await started;
  await reader.cancel();
  await run.done;
  assert.deepEqual([db.messages[0].status, db.messages[0].error_code], ["cancelled", "CANCELLED"]);
  assert.equal(logs.find((entry) => entry.event === "research.ask")?.status, "cancelled");
});

test("a deadline ends the message failed with ANSWER_TIMED_OUT and an error event; it never stays pending", async () => {
  const { db, deps } = setup({ answer: hangingAnswer(() => undefined), deadlineMs: 30 });
  const conversationId = await newConversation(db);
  const events = await askAndRead(deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  const last = events.at(-1);
  assert.ok(last?.type === "error" && last.code === "ANSWER_TIMED_OUT");
  assert.deepEqual([db.messages[0].status, db.messages[0].error_code], ["failed", "ANSWER_TIMED_OUT"]);
});

test("an expired lease reads as failed INTERRUPTED, cannot be completed, and the stream says so", async () => {
  const { db, deps } = setup({
    leaseSeconds: 60,
    answer: async (input) => {
      db.clock += 61_000; // the lease runs out while the model is answering
      return answerWithEvidence(input, async () => JSON.stringify(answerFor(input.pack)));
    },
  });
  const conversationId = await newConversation(db);
  const events = await askAndRead(deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  const last = events.at(-1);
  assert.ok(last?.type === "error" && last.code === "INTERRUPTED");
  const read = (await getMessage(db.client, USER_A, String(db.messages[0].id))).body.message;
  assert.deepEqual([read.status, read.error?.code, read.answer], ["failed", "INTERRUPTED", null]);
  assert.deepEqual([db.messages[0].status, db.messages[0].error_code], ["failed", "INTERRUPTED"], "the refused completion wrote the failure");
  assert.equal(db.citations.length, 0);
});

test("a pending replay (another stream still answering) ends after accepted; history shows it pending", async () => {
  let generating: () => void = () => undefined;
  const started = new Promise<void>((resolve) => { generating = resolve; });
  const { db, deps } = setup({ answer: hangingAnswer(() => generating()) });
  const conversationId = await newConversation(db);
  const client = new AbortController();
  const run = await ask(deps(), conversationId, { requestId: requestId(1), question: QUESTION }, client.signal);
  void readEvents(run.response).catch(() => []);
  await started;
  const replay = await askAndRead(deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  assert.deepEqual(replay.map((e) => e.type), ["accepted"]);
  assert.ok(replay[0].type === "accepted" && replay[0].status === "pending" && replay[0].replayed);
  const history = await getMessageHistory(db.client, USER_A, conversationId, null);
  assert.equal(history.body.messages[0].status, "pending");
  client.abort();
  await run.done;
});

test("usage limits and provider failures end the message failed with a safe error; a retry replays it", async () => {
  const { db, deps, counters } = setup({ answer: async () => { throw new AiUsageLimitedError(42); } });
  const conversationId = await newConversation(db);
  const events = await askAndRead(deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  const last = events.at(-1);
  assert.ok(last?.type === "error" && last.code === "AI_USAGE_LIMIT_REACHED" && last.retryAfterSeconds === 42);
  assert.deepEqual([db.messages[0].status, db.messages[0].error_code], ["failed", "AI_USAGE_LIMIT_REACHED"]);
  const replay = await askAndRead(deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  assert.ok(replay[1].type === "error" && replay[1].code === "AI_USAGE_LIMIT_REACHED");
  assert.equal(counters.embedded, 1);

  const broken = setup({ answer: async () => { throw new Error("database said: secret paper text"); } });
  const brokenConversation = await newConversation(broken.db);
  const failed = await askAndRead(broken.deps(), brokenConversation, { requestId: requestId(1), question: QUESTION });
  const error = failed.at(-1);
  assert.ok(error?.type === "error" && error.code === "ANSWER_UNAVAILABLE");
  assert.equal(JSON.stringify(failed).includes("secret"), false);
  assert.equal(JSON.stringify(broken.logs).includes("secret"), false);
});

test("no matching evidence: insufficient_evidence without a generation call", async () => {
  const { db, deps, counters } = setup();
  const conversationId = await newConversation(db);
  // Dense search is unavailable (budget), and no word matches: no hits at all.
  const noDense: AskDependencies = { ...deps(), search: { ...deps().search, reserveQueryEmbedding: async () => { throw new AiUsageLimitedError(5); } } };
  const events = await askAndRead(noDense, conversationId, { requestId: requestId(1), question: "Zebra quantum xylophone?" });
  assert.deepEqual(events.map((e) => (e.type === "progress" ? `progress:${e.stage}` : e.type)), ["accepted", "progress:retrieving", "complete"]);
  const complete = events.at(-1);
  assert.ok(complete?.type === "complete");
  assert.equal(complete.message.outcome, "insufficient_evidence");
  assert.deepEqual(complete.message.blocks, [{ type: "uncertainty", text: INSUFFICIENT_EVIDENCE_TEXT }]);
  assert.equal(counters.generated, 0);
  assert.equal(db.messages[0].model, null);
  assert.equal((db.messages[0].retrieval as Record<string, unknown>).degraded, "embedding_budget_exhausted");
});

test("history pages run oldest first within a page, 30 per page, with a before cursor", async () => {
  const { db, deps } = setup();
  const conversationId = await newConversation(db);
  for (let i = 1; i <= 32; i += 1) await askAndRead(deps(), conversationId, { requestId: requestId(i), question: `${QUESTION} ${i}` });
  const detail = await getConversationDetail(db.client, USER_A, conversationId);
  assert.deepEqual(detail.body.messages.map((m) => m.ordinal), Array.from({ length: 30 }, (_, i) => i + 3));
  assert.equal(detail.body.nextBefore, 3);
  const older = await getMessageHistory(db.client, USER_A, conversationId, "3");
  MessagePageSchema.parse(older.body);
  assert.deepEqual(older.body.messages.map((m) => m.ordinal), [1, 2]);
  assert.equal(older.body.nextBefore, null);
  await rejectsWith(getMessageHistory(db.client, USER_A, conversationId, "-1"), "INVALID_CURSOR", 400);
  await rejectsWith(getMessageHistory(db.client, USER_A, conversationId, "1e3"), "INVALID_CURSOR", 400);
});
