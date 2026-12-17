/**
 * T0051 end-to-end ask check for a DISPOSABLE database only (connection from the PG* environment variables). It runs
 * the shipped `startAsk()` and conversation handlers (src/lib/research/{ask,conversations-store}.ts), which call the
 * shipped `hybridSearch()`, evidence assembly and citation pipeline, against the real SQL functions through a tiny
 * stand-in for the Supabase Data API: each `rpc/<fn>` request becomes one `psql` call as service_role with the same
 * named arguments. No PostgREST, no hosted project, and NO Gemini: the query embedder is a deterministic hashed bag of
 * words, and the "model" is a fake generate function that quotes the evidence it is given.
 *
 *   node docs/verification/T0051/real-ask.mts check     # seeds, runs every check, prints PASS lines, cleans up
 *
 * The paper is the T0040 fixture build `fixtures/research/contracts/canonical-document.valid.synthetic-filter.json`
 * (two pages with line boxes, so citations can be located to quads), chunked with the shipped chunker.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { WorkspaceError } from "../../../src/lib/paper-workspaces-http.ts";
import { answerWithEvidence, type GroundedAnswerInput } from "../../../src/lib/research/answer.ts";
import { startAsk, type AskDependencies } from "../../../src/lib/research/ask.ts";
import { CanonicalDocumentSchema, MessageEventSchema, type EvidencePack, type MessageEvent } from "../../../src/lib/research/contracts.ts";
import { createConversation, getConversationDetail, getMessage, listConversations } from "../../../src/lib/research/conversations-store.ts";
import { CHUNKER_VERSION, chunkDocument } from "../../../src/lib/retrieval/chunker.ts";
import { GEMINI_EMBEDDING_SPACE } from "../../../src/lib/retrieval/embeddings.ts";

const MARKER = "T0051 real ask";
const USER_A = "a0510000-0000-4000-8000-0000000000aa";
const USER_B = "b0510000-0000-4000-8000-0000000000bb";
const ROOT = new URL("../../../", import.meta.url);
const DOCUMENT = CanonicalDocumentSchema.parse(JSON.parse(readFileSync(new URL("fixtures/research/contracts/canonical-document.valid.synthetic-filter.json", ROOT), "utf8")));

const psql = (sql: string) => execFileSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const tag = "$t51$";
const literal = (value: unknown) => {
  const json = JSON.stringify(value);
  if (json.includes(tag)) throw new Error("JSON contains the dollar-quote tag.");
  return `${tag}${json}${tag}::jsonb`;
};
const text = (value: string) => {
  if (value.includes(tag)) throw new Error("Text contains the dollar-quote tag.");
  return `${tag}${value}${tag}`;
};

// ---------------------------------------------------------------------------------------------------------------
// The Data API stand-in
// ---------------------------------------------------------------------------------------------------------------

type ArgType = "uuid" | "uuid[]" | "text" | "text[]" | "jsonb" | "integer" | "boolean" | "timestamptz";
const RPC_ARGS: Record<string, Array<[string, ArgType]>> = {
  authorize_paper_scope: [["p_user_id", "uuid"], ["p_paper_version_ids", "uuid[]"]],
  describe_search_scope: [["p_index_version_ids", "uuid[]"]],
  search_chunks_dense: [["p_index_version_ids", "uuid[]"], ["p_embedding_space_id", "text"], ["p_query_embedding", "jsonb"], ["p_limit", "integer"]],
  search_chunks_fts: [["p_index_version_ids", "uuid[]"], ["p_query", "text"], ["p_config", "text"], ["p_include_references", "boolean"], ["p_limit", "integer"]],
  search_elements_by_label: [["p_index_version_ids", "uuid[]"], ["p_labels", "text[]"], ["p_include_references", "boolean"], ["p_limit", "integer"]],
  load_search_chunks: [["p_index_version_ids", "uuid[]"], ["p_chunk_ids", "uuid[]"]],
  create_conversation: [["p_user_id", "uuid"], ["p_paper_version_ids", "uuid[]"], ["p_title", "text"]],
  list_conversations: [["p_user_id", "uuid"], ["p_limit", "integer"], ["p_paper_version_id", "uuid"], ["p_before_updated_at", "timestamptz"], ["p_before_id", "uuid"]],
  get_conversation: [["p_user_id", "uuid"], ["p_conversation_id", "uuid"]],
  list_conversation_messages: [["p_user_id", "uuid"], ["p_conversation_id", "uuid"], ["p_limit", "integer"], ["p_before_ordinal", "integer"]],
  get_message: [["p_user_id", "uuid"], ["p_message_id", "uuid"]],
  get_message_by_request: [["p_user_id", "uuid"], ["p_request_id", "uuid"]],
  claim_message: [["p_user_id", "uuid"], ["p_conversation_id", "uuid"], ["p_request_id", "uuid"], ["p_mode", "text"], ["p_depth", "text"], ["p_question", "text"], ["p_lease_seconds", "integer"]],
  complete_message: [["p_user_id", "uuid"], ["p_message_id", "uuid"], ["p_outcome", "text"], ["p_warning", "text"], ["p_answer", "jsonb"], ["p_index_version_ids", "uuid[]"],
    ["p_evidence_snapshot", "jsonb"], ["p_retrieval", "jsonb"], ["p_model", "text"], ["p_prompt_version", "text"], ["p_usage", "jsonb"], ["p_latency_ms", "integer"], ["p_citations", "jsonb"]],
  finish_message: [["p_user_id", "uuid"], ["p_message_id", "uuid"], ["p_status", "text"], ["p_error_code", "text"], ["p_latency_ms", "integer"]],
  load_citation_documents: [["p_index_version_ids", "uuid[]"], ["p_refs", "jsonb"]],
};
/** Functions returning a scalar rather than a set of rows. */
const SCALAR = new Set(["complete_message", "finish_message"]);
const argExpression = (name: string, type: ArgType) => {
  if (type === "uuid[]") return `case when b->'${name}' is null or b->'${name}' = 'null' then null else array(select jsonb_array_elements_text(b->'${name}'))::uuid[] end`;
  if (type === "text[]") return `array(select jsonb_array_elements_text(b->'${name}'))`;
  if (type === "jsonb") return `nullif(b->'${name}', 'null'::jsonb)`;
  return `(b->>'${name}')::${type}`;
};
const rpcCalls: string[] = [];

const client = createClient("http://local.invalid", "local-only", {
  auth: { persistSession: false },
  global: { fetch: async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const fn = new URL(request.url).pathname.replace("/rest/v1/rpc/", "");
    const args = RPC_ARGS[fn];
    if (!args) return new Response(JSON.stringify({ message: `unexpected ${fn}` }), { status: 404 });
    rpcCalls.push(fn);
    const body: unknown = JSON.parse(await request.text());
    const call = `public.${fn}(${args.map(([name, type]) => `${name} => ${argExpression(name, type)}`).join(", ")})`;
    try {
      const out = psql(`set role service_role;
${SCALAR.has(fn) ? `select to_json(${call}) from (select ${literal(body)} as b) a;` : `select coalesce(json_agg(r), '[]'::json) from (select ${literal(body)} as b) a, lateral ${call} r;`}`).trim();
      return new Response(out, { status: 200, headers: { "content-type": "application/json" } });
    } catch (error) {
      const stderr = error instanceof Error && "stderr" in error ? String(error.stderr) : String(error);
      const code = /ERROR:\s+([0-9A-Z]{5})/.exec(stderr)?.[1] ?? "P0001";
      return new Response(JSON.stringify({ code, message: stderr.split("\n").find((line) => line.includes("ERROR")) ?? "error" }), { status: 400, headers: { "content-type": "application/json" } });
    }
  } },
});

// ---------------------------------------------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------------------------------------------

/** A hashed bag of words (768 buckets, signed), unit length: deterministic, lexical, NOT Gemini. */
function bagOfWordsVector(value: string): number[] {
  const vector = new Array<number>(GEMINI_EMBEDDING_SPACE.dimensions).fill(0);
  for (const word of value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const digest = createHash("sha256").update(word).digest();
    vector[digest.readUInt16BE(0) % vector.length] += digest[2] & 1 ? 1 : -1;
  }
  vector[0] += 1e-3;
  const norm = Math.hypot(...vector);
  return vector.map((x) => Number((x / norm).toFixed(7)));
}

function storePaper(arxivId: string, owners: string[], publish: boolean): string {
  const sha = createHash("sha256").update(`${MARKER}:${arxivId}`).digest("hex");
  const versionId = psql(`set role service_role;
select id from public.get_or_create_paper_version('${arxivId}', 1, ${text(`${MARKER}: ${DOCUMENT.metadata.title}`)}, '["A. Author", "B. Author"]', '', '{}', null, null, '{}');`).trim();
  psql(`set role service_role;
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  values ('${versionId}', 'pdf', '${sha}', 1000, 'sha256/${sha.slice(0, 2)}/${sha}.pdf', 'https://export.arxiv.org/pdf/${arxivId}v1') on conflict do nothing;
${owners.map((owner) => `select 1 from public.add_library_item('${owner}', '${versionId}');`).join("\n")}`);
  if (!publish) return versionId;
  const buildId = psql(`set role service_role;
select build_id from public.insert_document_build('${versionId}', (select id from public.source_files where paper_version_id = '${versionId}'), 'doc-v1',
  '${DOCUMENT.build.extractorVersion}', ${literal(DOCUMENT.build.quality)}, ${literal(DOCUMENT.pages)}, ${literal(DOCUMENT.elements)});`).trim();
  const set = chunkDocument({ title: DOCUMENT.metadata.title, elements: DOCUMENT.elements });
  const chunkSetId = psql(`set role service_role;
select chunk_set_id from public.insert_chunk_set('${buildId}', '${CHUNKER_VERSION}', ${literal(set.stats)}, ${literal([...set.parents, ...set.children])});`).trim();
  const indexId = psql(`set role service_role;\nselect index_version_id from public.ensure_index_version('${chunkSetId}', '${GEMINI_EMBEDDING_SPACE.id}');`).trim();
  const missing = JSON.parse(psql(`set role service_role;
select coalesce(json_agg(json_build_object('id', chunk_id, 'header', context_header, 'text', text)), '[]') from public.list_missing_chunk_embeddings('${indexId}', 50);`).trim()) as Array<{ id: string; header: string; text: string }>;
  psql(`set role service_role;\nselect 1 from public.insert_chunk_embeddings('${indexId}', ${literal(missing.map((chunk) => ({ chunkId: chunk.id, embedding: bagOfWordsVector(`${chunk.header}\n${chunk.text}`) })))});`);
  assert.equal(psql(`set role service_role;\nselect status from public.validate_index_version('${indexId}');`).trim(), "validating");
  assert.equal(psql(`set role service_role;\nselect state from public.publish_index_version('${indexId}', null);`).trim(), "published");
  return versionId;
}

function cleanup() {
  psql(`delete from auth.users where id in ('${USER_A}', '${USER_B}');
update public.paper_versions set active_index_version_id = null, active_build_id = null where title like ${text(`${MARKER}:%`)};
delete from public.index_versions where paper_version_id in (select id from public.paper_versions where title like ${text(`${MARKER}:%`)});
delete from public.chunk_sets where build_id in (select b.id from public.document_builds b join public.paper_versions v on v.id = b.paper_version_id where v.title like ${text(`${MARKER}:%`)});
delete from public.document_builds where paper_version_id in (select id from public.paper_versions where title like ${text(`${MARKER}:%`)});
delete from public.library_items where paper_version_id in (select id from public.paper_versions where title like ${text(`${MARKER}:%`)});
delete from public.source_files where paper_version_id in (select id from public.paper_versions where title like ${text(`${MARKER}:%`)});
delete from public.paper_versions where title like ${text(`${MARKER}:%`)};
delete from public.papers where arxiv_id like '2611.5110%';`);
}

// ---------------------------------------------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------------------------------------------

const pass = (name: string) => console.log(`PASS ${name}`);
const counters = { reserved: 0, embedded: 0, generated: 0 };

function answerFor(pack: EvidencePack) {
  const item = pack.items.find((candidate) => candidate.text.includes("run A kept"));
  assert.ok(item, "the pack holds the results paragraph");
  return {
    outcome: "answered",
    blocks: [
      { type: "paper_claim", text: "Run A kept an effective size of 0.42.", citations: [{ evidenceId: item.id, quote: "run A kept an effective size of 0.42" }] },
      { type: "paper_claim", text: "Adaptive thresholds were tested.", citations: [{ evidenceId: "E9", quote: "an invented quote that is not in the pack" }] },
    ],
  };
}

function deps(answer?: AskDependencies["answer"]): AskDependencies {
  return {
    client,
    search: {
      client,
      reserveQueryEmbedding: async () => { counters.reserved += 1; },
      embedQuery: async (value) => { counters.embedded += 1; return bagOfWordsVector(value.replace(/^task: search result \| query: /, "")); },
    },
    answer: answer ?? (async (input: GroundedAnswerInput) => answerWithEvidence(input, async () => { counters.generated += 1; return JSON.stringify(answerFor(input.pack)); })),
    model: "fake-model",
    log: () => undefined,
  };
}

async function readEvents(response: Response): Promise<MessageEvent[]> {
  return (await response.text()).trimEnd().split("\n").filter(Boolean).map((line) => MessageEventSchema.parse(JSON.parse(line)));
}

async function ask(conversationId: string, requestId: string, question: string, userId = USER_A, d = deps(), signal = new AbortController().signal) {
  const started = await startAsk(d, { userId, conversationId, body: { requestId, question }, signal });
  const events = await readEvents(started.response);
  await started.done;
  return events;
}

async function refuses(promise: Promise<unknown>, code: string, status: number, name: string) {
  await assert.rejects(promise, (error: unknown) => error instanceof WorkspaceError && error.code === code && error.status === status);
  pass(name);
}

async function check() {
  cleanup();
  psql(`insert into auth.users (id) values ('${USER_A}'), ('${USER_B}');`);
  const ready = storePaper("2611.51101", [USER_A], true);
  const pending = storePaper("2611.51102", [USER_A], false);
  pass("seed: one published build (the synthetic-filter fixture, chunked with the shipped chunker) and one unpublished version in A's library");

  const created = await createConversation(client, USER_A, { paperVersionIds: [ready], title: "Filter notes" });
  assert.equal(created.status, 201);
  const conversation = created.body.conversation.id;
  const notReady = (await createConversation(client, USER_A, { paperVersionIds: [pending] })).body.conversation.id;
  await refuses(createConversation(client, USER_B, { paperVersionIds: [ready] }), "PAPER_VERSION_NOT_FOUND", 404, "create: B cannot create a conversation over A's paper (404)");
  assert.equal((await listConversations(client, USER_A, { paperVersionId: null, cursor: null })).body.items.length, 2);
  assert.equal((await listConversations(client, USER_B, { paperVersionId: null, cursor: null })).body.items.length, 0);
  pass("create and list through the real SQL: A has 2 conversations, B none");

  const question = "What effective size did run A keep at the threshold?";
  const events = await ask(conversation, "f0510000-0000-4000-8000-0000000000a1", question);
  assert.deepEqual(events.map((e) => (e.type === "progress" ? `progress:${e.stage}` : e.type)), ["accepted", "progress:retrieving", "evidence", "progress:generating", "progress:validating", "complete"]);
  assert.deepEqual(counters, { reserved: 1, embedded: 1, generated: 1 });
  pass("ask: accepted, retrieving, evidence, generating, validating, complete; 1 reservation, 1 embedding, 1 generation");
  const complete = events.at(-1);
  assert.ok(complete?.type === "complete");
  const claim = complete.message.blocks[0];
  assert.ok(claim.type === "paper_claim");
  const citation = claim.citations[0];
  assert.equal(citation.status, "verified");
  assert.equal(citation.page, 2);
  assert.deepEqual(citation.anchor?.segments.map((segment) => segment.quads), [[[72, 726, 417, 736]]]);
  assert.equal(citation.anchor?.pdfSha256, createHash("sha256").update(`${MARKER}:2611.51101`).digest("hex"));
  pass("ask: the citation is verified to page 2 with the line box quad from the stored page and the stored PDF's SHA-256 (load_citation_documents)");
  assert.equal(complete.message.blocks[1].type, "interpretation");
  pass("ask: the claim with only a fabricated citation is downgraded to an interpretation");

  const stored = JSON.parse(psql(`select row_to_json(m) from (select status, outcome, cardinality(index_version_ids) as ivs, prompt_version is not null as pv, model,
  (usage->>'generationCalls')::int as calls, latency_ms >= 0 as latency, retrieval->>'configVersion' as config, jsonb_array_length(evidence_snapshot) as snapshot
  from public.messages where user_id = '${USER_A}' and request_id = 'f0510000-0000-4000-8000-0000000000a1') m;`).trim()) as Record<string, unknown>;
  assert.deepEqual(stored, { status: "complete", outcome: "answered", ivs: 1, pv: true, model: "fake-model", calls: 1, latency: true, config: "retrieval-v1", snapshot: stored.snapshot });
  assert.ok(Number(stored.snapshot) >= 1);
  const rows = psql(`select string_agg(concat_ws('|', c.block_index, c.citation_index, c.evidence_id, c.status, coalesce(c.reason, '-'), coalesce(c.page::text, '-'), c.pdf_anchor is not null, c.build_id is not null, array_to_string(c.element_ids, ',')), ';' order by c.ordinal)
  from public.message_citations c join public.messages m on m.id = c.message_id where m.user_id = '${USER_A}';`).trim();
  assert.equal(rows, "0|0|E2|verified|-|2|t|t|el_000011;1|0|E9|rejected|unknown_id|-|f|f|".replace("E2", citation.evidenceId));
  pass(`persist: the message is complete with its scope, model, prompt version, usage and snapshot; message_citations: ${rows}`);

  const before = rpcCalls.length;
  const replay = await ask(conversation, "f0510000-0000-4000-8000-0000000000a1", question);
  assert.deepEqual(replay.map((e) => e.type), ["accepted", "complete"]);
  assert.deepEqual(replay[1], complete);
  assert.deepEqual(counters, { reserved: 1, embedded: 1, generated: 1 });
  assert.deepEqual(rpcCalls.slice(before), ["get_conversation", "get_message_by_request"]);
  pass("retry with the same requestId: the stored answer replays; no reservation, embedding or generation; only 2 reads");

  await refuses(startAsk(deps(), { userId: USER_A, conversationId: conversation, body: { requestId: "f0510000-0000-4000-8000-0000000000a1", question: "Different?" }, signal: new AbortController().signal }),
    "REQUEST_ID_REUSED", 409, "a reused requestId with another question is 409");
  await refuses(startAsk(deps(), { userId: USER_B, conversationId: conversation, body: { requestId: "f0510000-0000-4000-8000-0000000000b1", question }, signal: new AbortController().signal }),
    "CONVERSATION_NOT_FOUND", 404, "B asking in A's conversation is 404");
  await refuses(getConversationDetail(client, USER_B, conversation), "CONVERSATION_NOT_FOUND", 404, "B reading A's conversation is 404");
  const messageId = complete.message.id;
  await refuses(getMessage(client, USER_B, messageId), "MESSAGE_NOT_FOUND", 404, "B reading A's message is 404");
  await refuses(startAsk(deps(), { userId: USER_A, conversationId: notReady, body: { requestId: "f0510000-0000-4000-8000-0000000000a2", question }, signal: new AbortController().signal }),
    "PAPER_NOT_READY", 409, "asking about the unpublished version is 409 PAPER_NOT_READY");
  assert.equal(psql(`select count(*) from public.messages where request_id = 'f0510000-0000-4000-8000-0000000000a2';`).trim(), "0");
  assert.deepEqual(counters, { reserved: 1, embedded: 1, generated: 1 });
  pass("the 409 created no message and made no AI call");

  // Cancellation: the client goes away while the model is answering.
  const client2 = new AbortController();
  let generating: () => void = () => undefined;
  const started = new Promise<void>((resolve) => { generating = resolve; });
  const hanging: AskDependencies["answer"] = (input) => new Promise((_resolve, reject) => {
    generating();
    input.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
  });
  const run = await startAsk(deps(hanging), { userId: USER_A, conversationId: conversation, body: { requestId: "f0510000-0000-4000-8000-0000000000a3", question }, signal: client2.signal });
  const reading = readEvents(run.response).catch(() => []);
  await started;
  client2.abort();
  await run.done;
  await reading;
  assert.equal(psql(`select concat_ws('|', status, error_code, lease_expires_at is null, completed_at is not null) from public.messages where request_id = 'f0510000-0000-4000-8000-0000000000a3';`).trim(), "cancelled|CANCELLED|t|t");
  pass("cancellation: the aborted request's message is stored cancelled with CANCELLED, no lease, completed_at set");

  const detail = await getConversationDetail(client, USER_A, conversation);
  assert.deepEqual(detail.body.messages.map((m) => [m.ordinal, m.status]), [[1, "complete"], [2, "cancelled"]]);
  assert.equal((await getMessage(client, USER_A, messageId)).body.message.answer?.id, messageId);
  pass("history: the conversation shows message 1 complete and message 2 cancelled; GET message returns the answer");

  cleanup();
  assert.equal(psql(`select count(*) from public.conversations;`).trim(), "0");
  pass("cleanup: users deleted (their conversations cascade) and the shared fixture rows removed");
}

if (process.argv[2] === "check") await check();
else console.log("usage: node docs/verification/T0051/real-ask.mts check");
