/**
 * T0051 conversations and the ask route on a real PostgreSQL (PGlite with the app's schema, T0138): the conversation
 * and message functions, the scope check, hybrid search and `load_citation_documents` run as shipped, over one indexed
 * paper (the contracts fixture build). The query embedder is a hashed bag of words and the Gemini answer is a fake. No
 * network, no Gemini. The handlers tested here are exactly what the route files call (they only add requireApiUser and
 * the database).
 */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { bagOfWordsVector } from "../scripts/eval/lib/embedders.ts";
import { AiUsageLimitedError } from "../src/lib/ai-usage-policy.ts";
import type { Db } from "../src/lib/db.ts";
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
import {
  FIXTURE_DOCUMENT, addToLibrary, seedIndexedPaper, seedPaperVersion, seedUser, select, spyDb, testDb, type DbCall, type IndexedPaper, type TestDb,
} from "./test-db.mts";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const QUESTION = "What effective size did run A keep at the threshold?";
const requestId = (n: number) => `${n.toString(16).padStart(8, "0")}-1111-4111-8111-111111111111`;

// ---------------------------------------------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------------------------------------------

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
type Setup = TestDb & {
  paper: IndexedPaper;
  /** Every database call the ask flow and the store functions made through {@link Setup.spy}. */
  calls: DbCall[];
  spy: Db;
  counters: Counters;
  logs: Array<Record<string, unknown>>;
  deps: (db?: Db) => AskDependencies;
};

type SetupOptions = { answer?: (setup: TestDb) => AskDependencies["answer"]; deadlineMs?: number; leaseSeconds?: number };

/** A fresh database with both accounts and the indexed paper in A's library. */
async function setup(t: TestContext, options: SetupOptions = {}): Promise<Setup> {
  const base = await testDb();
  t.after(base.close);
  await seedUser(base.pg, USER_A);
  await seedUser(base.pg, USER_B);
  const paper = await seedIndexedPaper(base.db, { userId: USER_A });
  const { db: spy, calls } = spyDb(base.db);
  const counters: Counters = { reserved: 0, embedded: 0, generated: 0, inputs: [] };
  const logs: Array<Record<string, unknown>> = [];
  const answer = options.answer?.(base);
  const deps = (db: Db = spy): AskDependencies => ({
    db,
    search: {
      db,
      reserveQueryEmbedding: async () => { counters.reserved += 1; },
      embedQuery: async (text) => { counters.embedded += 1; return bagOfWordsVector(text); },
    },
    answer: answer ?? (async (input) => {
      counters.inputs.push(input);
      return answerWithEvidence(input, async () => { counters.generated += 1; return JSON.stringify(answerFor(input.pack)); });
    }),
    model: "gemini-test",
    log: (event) => logs.push(event),
    ...(options.deadlineMs === undefined ? {} : { deadlineMs: options.deadlineMs }),
    ...(options.leaseSeconds === undefined ? {} : { leaseSeconds: options.leaseSeconds }),
  });
  return { ...base, paper, calls, spy, counters, logs, deps };
}

async function newConversation(s: Setup, userId = USER_A, papers = [s.paper.paperVersionId]): Promise<string> {
  const result = await createConversation(s.db, userId, { paperVersionIds: papers, title: "Filter notes" });
  assert.equal(result.status, 201);
  return result.body.conversation.id;
}

type MessageRow = {
  id: string; ordinal: number; status: string; error_code: string | null; index_version_ids: string[]; prompt_version: string | null;
  model: string | null; usage: unknown; evidence_snapshot: unknown; retrieval: Record<string, unknown> | null;
};
const messageRows = (s: TestDb) => select<MessageRow>(s.pg, "select * from public.messages order by created_at, ordinal");
type CitationRow = { block_index: number; status: string; reason: string | null; build_id: string | null; element_ids: string[]; paper_version_id: string | null; pdf_anchor: { type: string } | null };
const citationRows = (s: TestDb) => select<CitationRow>(s.pg, "select * from public.message_citations order by message_id, ordinal");
const count = async (s: TestDb, table: string) => Number((await select<{ n: number }>(s.pg, `select count(*)::int as n from public.${table}`))[0].n);

async function readEvents(response: Response): Promise<MessageEvent[]> {
  const text = await response.text();
  return text.trimEnd().split("\n").filter(Boolean).map((line) => MessageEventSchema.parse(JSON.parse(line)));
}

async function ask(deps: AskDependencies, conversationId: string, body: Record<string, unknown>, signal = new AbortController().signal, userId = USER_A): Promise<AskStarted> {
  return startAsk(deps, { userId, conversationId, body, signal });
}

async function askAndRead(deps: AskDependencies, conversationId: string, body: Record<string, unknown>, userId = USER_A): Promise<MessageEvent[]> {
  const started = await ask(deps, conversationId, body, undefined, userId);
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

/** `db` with the first call of RPC `fn` held until `release()`, to interleave two requests. */
function holdFirstRpc(db: Db, fn: string): { db: Db; release: () => void } {
  let release: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  let held = false;
  return {
    release: () => release(),
    db: {
      rows: db.rows,
      execute: db.execute,
      transaction: db.transaction,
      rpc: async (name, args, options) => {
        if (name === fn && !held) {
          held = true;
          await wait;
        }
        return db.rpc(name, args, options);
      },
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------------------------------------------

test("create: 201 with the papers in order; 404 for a paper outside the library; 400 for a bad body", async (t) => {
  const s = await setup(t);
  const paper = s.paper.paperVersionId;
  const created = await createConversation(s.db, USER_A, { paperVersionIds: [paper], title: "  Filter notes " });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.conversation.paperVersionIds, [paper]);
  assert.equal(created.body.conversation.title, "Filter notes");

  const otherPaper = await seedPaperVersion(s.db, "2401.00002");
  await addToLibrary(s.db, USER_B, otherPaper);
  await rejectsWith(createConversation(s.db, USER_A, { paperVersionIds: [paper, otherPaper] }), "PAPER_VERSION_NOT_FOUND", 404);
  await rejectsWith(createConversation(s.db, USER_B, { paperVersionIds: [paper] }), "PAPER_VERSION_NOT_FOUND", 404);
  const six = Array.from({ length: 6 }, (_, i) => requestId(i));
  for (const body of [{ paperVersionIds: [] }, { paperVersionIds: six }, { paperVersionIds: [paper, paper] }, { paperVersionIds: ["nope"] },
    { paperVersionIds: [paper], title: "x".repeat(201) }, { paperVersionIds: [paper], extra: 1 }]) {
    await rejectsWith(createConversation(s.db, USER_A, body), "INVALID_CONVERSATION", 400);
  }
  assert.equal(await count(s, "conversations"), 1);
});

test("list: only the caller's conversations, newest activity first, filtered by paper, with a keyset cursor", async (t) => {
  const s = await setup(t);
  await addToLibrary(s.db, USER_B, s.paper.paperVersionId);
  for (let i = 0; i < CONVERSATION_PAGE_SIZE + 2; i += 1) {
    const id = await newConversation(s);
    // One second apart, as consecutive activity would be.
    await s.pg.query("update public.conversations set updated_at = '2026-11-18T12:00:00Z'::timestamptz + make_interval(secs => $2) where id = $1", [id, i]);
  }
  await newConversation(s, USER_B);
  const first = await listConversations(s.db, USER_A, { paperVersionId: null, cursor: null });
  ConversationPageSchema.parse(first.body);
  assert.equal(first.body.items.length, CONVERSATION_PAGE_SIZE);
  assert.ok(first.body.nextCursor);
  const second = await listConversations(s.db, USER_A, { paperVersionId: null, cursor: first.body.nextCursor });
  assert.equal(second.body.items.length, 2);
  assert.equal(second.body.nextCursor, null);
  const all = [...first.body.items, ...second.body.items];
  assert.equal(new Set(all.map((c) => c.id)).size, CONVERSATION_PAGE_SIZE + 2);
  assert.ok(all.every((c, i) => i === 0 || Date.parse(all[i - 1].updatedAt) > Date.parse(c.updatedAt)));
  const otherPaper = await seedPaperVersion(s.db, "2401.00002");
  assert.equal((await listConversations(s.db, USER_A, { paperVersionId: otherPaper, cursor: null })).body.items.length, 0);
  assert.equal((await listConversations(s.db, USER_B, { paperVersionId: s.paper.paperVersionId, cursor: null })).body.items.length, 1);
  await rejectsWith(listConversations(s.db, USER_A, { paperVersionId: "nope", cursor: null }), "INVALID_REQUEST", 400);
  await rejectsWith(listConversations(s.db, USER_A, { paperVersionId: null, cursor: "!!" }), "INVALID_CURSOR", 400);
});

test("another user's conversation and message return 404 on every route", async (t) => {
  const s = await setup(t);
  const conversationId = await newConversation(s);
  await askAndRead(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  const messageId = (await messageRows(s))[0].id;
  await addToLibrary(s.db, USER_B, s.paper.paperVersionId);

  await rejectsWith(getConversationDetail(s.db, USER_B, conversationId), "CONVERSATION_NOT_FOUND", 404);
  await rejectsWith(getMessageHistory(s.db, USER_B, conversationId, null), "CONVERSATION_NOT_FOUND", 404);
  await rejectsWith(getMessage(s.db, USER_B, messageId), "MESSAGE_NOT_FOUND", 404);
  await rejectsWith(ask(s.deps(), conversationId, { requestId: requestId(2), question: QUESTION }, undefined, USER_B), "CONVERSATION_NOT_FOUND", 404);
  // B reusing A's request ID in B's own conversation sees nothing of A's message.
  const bConversation = await newConversation(s, USER_B);
  const events = await askAndRead(s.deps(), bConversation, { requestId: requestId(1), question: QUESTION }, USER_B);
  assert.equal(events[0].type === "accepted" && events[0].replayed, false);
  assert.notEqual(events[0].type === "accepted" ? events[0].messageId : "", messageId);
  // Malformed IDs are 404 too.
  await rejectsWith(getConversationDetail(s.db, USER_A, "not-a-uuid"), "CONVERSATION_NOT_FOUND", 404);
  await rejectsWith(getMessage(s.db, USER_A, "not-a-uuid"), "MESSAGE_NOT_FOUND", 404);
  await rejectsWith(ask(s.deps(), "not-a-uuid", { requestId: requestId(3), question: QUESTION }), "CONVERSATION_NOT_FOUND", 404);
  assert.equal(s.counters.generated, 2);
});

// ---------------------------------------------------------------------------------------------------------------
// Asking
// ---------------------------------------------------------------------------------------------------------------

test("ask: the NDJSON events in order, one embedding and one generation call, and the message and citations persisted", async (t) => {
  const s = await setup(t);
  const conversationId = await newConversation(s);
  const events = await askAndRead(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION, depth: "brief" });

  assert.deepEqual(events.map((e) => (e.type === "progress" ? `progress:${e.stage}` : e.type)), [
    "accepted", "progress:retrieving", "evidence", "progress:generating", "progress:validating", "complete",
  ]);
  assert.equal(s.counters.reserved, 1);
  assert.equal(s.counters.embedded, 1);
  assert.equal(s.counters.generated, 1);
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
  assert.equal(claim.citations[0].anchor?.pdfSha256, FIXTURE_DOCUMENT.build.pdfSha256);
  assert.equal(claim.citations[0].page, 2);

  // The answer function got the request's depth, the authorized scope, the documents and the signal.
  const input = s.counters.inputs[0];
  assert.equal(input.depth, "brief");
  assert.deepEqual(input.authorizedPaperVersionIds, [s.paper.paperVersionId]);
  assert.equal(input.documents?.[0].build.id, s.paper.buildId);
  assert.ok(input.signal);

  const [stored] = await messageRows(s);
  assert.equal(stored.status, "complete");
  assert.deepEqual(stored.index_version_ids, [s.paper.indexVersionId]);
  assert.equal(stored.prompt_version, RESEARCH_PROMPT_VERSION);
  assert.equal(stored.model, "gemini-test");
  assert.deepEqual(stored.usage, { generationCalls: 1, repair: "none", denseSearch: true });
  assert.ok(Array.isArray(stored.evidence_snapshot) && JSON.stringify(stored.evidence_snapshot).includes("textSha256"));
  assert.equal(JSON.stringify(stored.evidence_snapshot).includes("effective size"), false);
  assert.equal(stored.retrieval?.configVersion, "retrieval-v1");

  // message_citations: the verified one with element refs and the anchor; the fabricated one rejected.
  const citations = await citationRows(s);
  assert.equal(citations.length, 2);
  const [verified, rejected] = citations;
  assert.deepEqual([verified.block_index, verified.status, verified.build_id, verified.element_ids], [0, "verified", s.paper.buildId, ["el_000011"]]);
  assert.equal(verified.pdf_anchor?.type, "pdf_text");
  assert.deepEqual([rejected.status, rejected.reason, rejected.paper_version_id], ["rejected", "unknown_id", null]);

  // Reads return the same final state.
  const read = await getMessage(s.db, USER_A, accepted.messageId);
  assert.deepEqual(read.body.message.answer, complete.message);
  const detail = await getConversationDetail(s.db, USER_A, conversationId);
  ConversationDetailSchema.parse(detail.body);
  assert.equal(detail.body.messages.length, 1);
  assert.equal(detail.body.messages[0].question, QUESTION);

  // One log line for the ask, with IDs, counts and durations only.
  const line = s.logs.find((entry) => entry.event === "research.ask");
  assert.ok(line);
  assert.equal(line.status, "complete");
  assert.equal(line.generationCalls, 1);
  assert.equal(typeof line.totalMs, "number");
  const logged = JSON.stringify(s.logs);
  for (const secret of [QUESTION, "effective size", "run A kept", "resampl", "0.42"]) assert.equal(logged.includes(secret), false, secret);
});

test("idempotency: a retry with the same requestId replays the stored answer with no AI call, embedding included", async (t) => {
  const s = await setup(t);
  const conversationId = await newConversation(s);
  const body = { requestId: requestId(1), question: QUESTION };
  const first = await askAndRead(s.deps(), conversationId, body);
  const callsBefore = s.calls.length;

  const replay = await askAndRead(s.deps(), conversationId, body);
  assert.deepEqual(replay.map((e) => e.type), ["accepted", "complete"]);
  assert.ok(replay[0].type === "accepted" && replay[0].replayed && replay[0].status === "complete");
  assert.deepEqual(replay[1], first.at(-1));
  assert.deepEqual([s.counters.reserved, s.counters.embedded, s.counters.generated], [1, 1, 1]);
  // The replay read only the conversation and the stored message: no scope, search or claim call.
  assert.deepEqual(s.calls.slice(callsBefore).map((call) => call.target), ["get_conversation", "get_message_by_request"]);
  assert.equal(await count(s, "messages"), 1);

  // A new requestId asks again; a reused one with another question or conversation is refused.
  await askAndRead(s.deps(), conversationId, { requestId: requestId(2), question: QUESTION });
  assert.deepEqual([s.counters.embedded, s.counters.generated], [2, 2]);
  assert.deepEqual((await messageRows(s)).map((m) => m.ordinal), [1, 2]);
  await rejectsWith(ask(s.deps(), conversationId, { requestId: requestId(1), question: "Something else?" }), "REQUEST_ID_REUSED", 409);
  await rejectsWith(ask(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION, depth: "detailed" }), "REQUEST_ID_REUSED", 409);
  const otherConversation = await newConversation(s);
  await rejectsWith(ask(s.deps(), otherConversation, body), "REQUEST_ID_REUSED", 409);
  assert.deepEqual([s.counters.embedded, s.counters.generated], [2, 2]);
});

test("idempotency: two concurrent requests with one requestId make one set of AI calls; the loser replays the pending row", async (t) => {
  const s = await setup(t);
  const conversationId = await newConversation(s);
  const body = { requestId: requestId(7), question: QUESTION };
  // Both pass the lookup before either claims: hold the first claim until the second has looked up.
  const held = holdFirstRpc(s.spy, "claim_message");
  const callsOf = (fn: string) => s.calls.filter((call) => call.target === fn).length;
  const firstStarted = ask(s.deps(held.db), conversationId, body);
  while (callsOf("get_message_by_request") < 1) await new Promise((resolve) => setImmediate(resolve));
  const secondStarted = ask(s.deps(held.db), conversationId, body);
  // The held claim reaches the database (and the spy) only on release, so one recorded claim is the second request's.
  while (callsOf("claim_message") < 1) await new Promise((resolve) => setImmediate(resolve));
  held.release();
  const [a, b] = await Promise.all([firstStarted, secondStarted]);
  const [eventsA, eventsB] = await Promise.all([readEvents(a.response), readEvents(b.response)]);
  await Promise.all([a.done, b.done]);

  const replayed = [eventsA, eventsB].filter((events) => events[0].type === "accepted" && events[0].replayed);
  assert.equal(replayed.length, 1);
  assert.equal(await count(s, "messages"), 1);
  assert.deepEqual([s.counters.reserved, s.counters.embedded, s.counters.generated], [1, 1, 1]);
  const ids = [eventsA, eventsB].map((events) => (events[0].type === "accepted" ? events[0].messageId : ""));
  assert.equal(ids[0], ids[1]);
});

test("a paper that isn't askable returns 409 PAPER_NOT_READY before any message or AI call", async (t) => {
  const s = await setup(t);
  const conversationId = await newConversation(s);
  await s.pg.query("update public.paper_versions set active_index_version_id = null where id = $1", [s.paper.paperVersionId]);
  await rejectsWith(ask(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION }), "PAPER_NOT_READY", 409);
  assert.equal(researchErrorResult(new WorkspaceError("PAPER_NOT_READY", "x", 409)).status, 409);
  assert.equal(await count(s, "messages"), 0);
  assert.deepEqual([s.counters.reserved, s.counters.embedded, s.counters.generated], [0, 0, 0]);

  // Once the paper is askable the same requestId asks normally.
  await s.pg.query("update public.paper_versions set active_index_version_id = $2 where id = $1", [s.paper.paperVersionId, s.paper.indexVersionId]);
  const events = await askAndRead(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  assert.equal(events.at(-1)?.type, "complete");

  // A paper removed from the library leaves the conversation without papers: 409 before any work.
  await s.pg.query("delete from public.library_items where user_id = $1", [USER_A]);
  await rejectsWith(ask(s.deps(), conversationId, { requestId: requestId(2), question: QUESTION }), "CONVERSATION_HAS_NO_PAPERS", 409);
  // The earlier answer still replays.
  const replay = await askAndRead(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  assert.deepEqual(replay.map((e) => e.type), ["accepted", "complete"]);
});

test("bad bodies are 400 before any database work beyond the conversation", async (t) => {
  const s = await setup(t);
  const conversationId = await newConversation(s);
  const callsBefore = s.calls.length;
  await rejectsWith(ask(s.deps(), conversationId, { requestId: requestId(1), question: "x".repeat(2001) }), "INVALID_QUESTION", 400);
  await rejectsWith(ask(s.deps(), conversationId, { requestId: requestId(1), question: "   " }), "INVALID_QUESTION", 400);
  await rejectsWith(ask(s.deps(), conversationId, { requestId: "nope", question: QUESTION }), "INVALID_REQUEST", 400);
  await rejectsWith(ask(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION, mode: "explain_selection" }), "MODE_NOT_SUPPORTED", 400);
  await rejectsWith(ask(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION, selection: {} }), "INVALID_REQUEST", 400);
  await rejectsWith(ask(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION, depth: "huge" }), "INVALID_REQUEST", 400);
  assert.ok(s.calls.slice(callsBefore).every((call) => call.target === "get_conversation"));
  assert.equal(await count(s, "messages"), 0);
});

test("cancellation: a client disconnect aborts the Gemini call and records the message as cancelled", async (t) => {
  let generating: () => void = () => undefined;
  const started = new Promise<void>((resolve) => { generating = resolve; });
  const s = await setup(t, { answer: () => hangingAnswer(() => generating()) });
  const conversationId = await newConversation(s);
  const client = new AbortController();
  const run = await ask(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION }, client.signal);
  const reading = readEvents(run.response).catch(() => []);
  await started;
  client.abort();
  await run.done;
  const events = await reading;
  assert.equal(events.some((e) => e.type === "complete" || e.type === "error"), false, "nothing is sent to a departed client");
  const [stored] = await messageRows(s);
  assert.deepEqual([stored.status, stored.error_code], ["cancelled", "CANCELLED"]);
  assert.equal(await count(s, "message_citations"), 0);
  const read = ResearchMessageSchema.parse((await getMessage(s.db, USER_A, stored.id)).body.message);
  assert.deepEqual([read.status, read.error?.code], ["cancelled", "CANCELLED"]);
  // A retry with the same requestId replays the cancellation; a new requestId asks again.
  const replay = await askAndRead(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  assert.deepEqual(replay.map((e) => e.type), ["accepted", "error"]);
  assert.ok(replay[1].type === "error" && replay[1].code === "CANCELLED");
});

test("cancellation: cancelling the response stream is a disconnect too", async (t) => {
  let generating: () => void = () => undefined;
  const started = new Promise<void>((resolve) => { generating = resolve; });
  const s = await setup(t, { answer: () => hangingAnswer(() => generating()) });
  const conversationId = await newConversation(s);
  const run = await ask(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  const reader = run.response.body?.getReader();
  assert.ok(reader);
  await started;
  await reader.cancel();
  await run.done;
  const [stored] = await messageRows(s);
  assert.deepEqual([stored.status, stored.error_code], ["cancelled", "CANCELLED"]);
  assert.equal(s.logs.find((entry) => entry.event === "research.ask")?.status, "cancelled");
});

test("a deadline ends the message failed with ANSWER_TIMED_OUT and an error event; it never stays pending", async (t) => {
  const s = await setup(t, { answer: () => hangingAnswer(() => undefined), deadlineMs: 30 });
  const conversationId = await newConversation(s);
  const events = await askAndRead(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  const last = events.at(-1);
  assert.ok(last?.type === "error" && last.code === "ANSWER_TIMED_OUT");
  const [stored] = await messageRows(s);
  assert.deepEqual([stored.status, stored.error_code], ["failed", "ANSWER_TIMED_OUT"]);
});

test("an expired lease reads as failed INTERRUPTED, cannot be completed, and the stream says so", async (t) => {
  const s = await setup(t, {
    leaseSeconds: 60,
    answer: (base) => async (input) => {
      // The lease runs out while the model is answering.
      await base.pg.query("update public.messages set lease_expires_at = now() - interval '1 second' where status = 'pending'");
      return answerWithEvidence(input, async () => JSON.stringify(answerFor(input.pack)));
    },
  });
  const conversationId = await newConversation(s);
  const events = await askAndRead(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  const last = events.at(-1);
  assert.ok(last?.type === "error" && last.code === "INTERRUPTED");
  const [stored] = await messageRows(s);
  const read = (await getMessage(s.db, USER_A, stored.id)).body.message;
  assert.deepEqual([read.status, read.error?.code, read.answer], ["failed", "INTERRUPTED", null]);
  assert.deepEqual([stored.status, stored.error_code], ["failed", "INTERRUPTED"], "the refused completion wrote the failure");
  assert.equal(await count(s, "message_citations"), 0);
});

test("a pending replay (another stream still answering) ends after accepted; history shows it pending", async (t) => {
  let generating: () => void = () => undefined;
  const started = new Promise<void>((resolve) => { generating = resolve; });
  const s = await setup(t, { answer: () => hangingAnswer(() => generating()) });
  const conversationId = await newConversation(s);
  const client = new AbortController();
  const run = await ask(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION }, client.signal);
  void readEvents(run.response).catch(() => []);
  await started;
  const replay = await askAndRead(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  assert.deepEqual(replay.map((e) => e.type), ["accepted"]);
  assert.ok(replay[0].type === "accepted" && replay[0].status === "pending" && replay[0].replayed);
  const history = await getMessageHistory(s.db, USER_A, conversationId, null);
  assert.equal(history.body.messages[0].status, "pending");
  client.abort();
  await run.done;
});

test("usage limits and provider failures end the message failed with a safe error; a retry replays it", async (t) => {
  const s = await setup(t, { answer: () => async () => { throw new AiUsageLimitedError(42); } });
  const conversationId = await newConversation(s);
  const events = await askAndRead(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  const last = events.at(-1);
  assert.ok(last?.type === "error" && last.code === "AI_USAGE_LIMIT_REACHED" && last.retryAfterSeconds === 42);
  const [stored] = await messageRows(s);
  assert.deepEqual([stored.status, stored.error_code], ["failed", "AI_USAGE_LIMIT_REACHED"]);
  const replay = await askAndRead(s.deps(), conversationId, { requestId: requestId(1), question: QUESTION });
  assert.ok(replay[1].type === "error" && replay[1].code === "AI_USAGE_LIMIT_REACHED");
  assert.equal(s.counters.embedded, 1);

  const broken = await setup(t, { answer: () => async () => { throw new Error("database said: secret paper text"); } });
  const brokenConversation = await newConversation(broken);
  const failed = await askAndRead(broken.deps(), brokenConversation, { requestId: requestId(1), question: QUESTION });
  const error = failed.at(-1);
  assert.ok(error?.type === "error" && error.code === "ANSWER_UNAVAILABLE");
  assert.equal(JSON.stringify(failed).includes("secret"), false);
  assert.equal(JSON.stringify(broken.logs).includes("secret"), false);
});

test("no matching evidence: insufficient_evidence without a generation call", async (t) => {
  const s = await setup(t);
  const conversationId = await newConversation(s);
  // Dense search is unavailable (budget), and no word matches: no hits at all.
  const base = s.deps();
  const noDense: AskDependencies = { ...base, search: { ...base.search, reserveQueryEmbedding: async () => { throw new AiUsageLimitedError(5); } } };
  const events = await askAndRead(noDense, conversationId, { requestId: requestId(1), question: "Zebra quantum xylophone?" });
  assert.deepEqual(events.map((e) => (e.type === "progress" ? `progress:${e.stage}` : e.type)), ["accepted", "progress:retrieving", "complete"]);
  const complete = events.at(-1);
  assert.ok(complete?.type === "complete");
  assert.equal(complete.message.outcome, "insufficient_evidence");
  assert.deepEqual(complete.message.blocks, [{ type: "uncertainty", text: INSUFFICIENT_EVIDENCE_TEXT }]);
  assert.equal(s.counters.generated, 0);
  const [stored] = await messageRows(s);
  assert.equal(stored.model, null);
  assert.equal(stored.retrieval?.degraded, "embedding_budget_exhausted");
});

test("history pages run oldest first within a page, 30 per page, with a before cursor", async (t) => {
  const s = await setup(t);
  const conversationId = await newConversation(s);
  for (let i = 1; i <= 32; i += 1) await askAndRead(s.deps(), conversationId, { requestId: requestId(i), question: `${QUESTION} ${i}` });
  const detail = await getConversationDetail(s.db, USER_A, conversationId);
  assert.deepEqual(detail.body.messages.map((m) => m.ordinal), Array.from({ length: 30 }, (_, i) => i + 3));
  assert.equal(detail.body.nextBefore, 3);
  const older = await getMessageHistory(s.db, USER_A, conversationId, "3");
  MessagePageSchema.parse(older.body);
  assert.deepEqual(older.body.messages.map((m) => m.ordinal), [1, 2]);
  assert.equal(older.body.nextBefore, null);
  await rejectsWith(getMessageHistory(s.db, USER_A, conversationId, "-1"), "INVALID_CURSOR", 400);
  await rejectsWith(getMessageHistory(s.db, USER_A, conversationId, "1e3"), "INVALID_CURSOR", 400);
});
