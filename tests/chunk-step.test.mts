/**
 * T0047: storing chunk sets and the `chunk` step, on the in-memory database and Storage fakes (the SQL itself is
 * verified on a real PostgreSQL; see docs/verification/T0047.md). Uses the committed CC BY sample paper.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createBuildPdfStep } from "../src/lib/ingestion/build-pdf.ts";
import { NEXT_STEP_AFTER_CHUNK, createChunkStep } from "../src/lib/ingestion/chunk.ts";
import { ingestionJobFromRow, runSteps, IngestionStepError, type StepContext } from "../src/lib/ingestion/jobs.ts";
import { createResolveStep } from "../src/lib/ingestion/resolve.ts";
import { createDownloadHtmlStep, createDownloadPdfStep, createStoreStep, storeSource } from "../src/lib/ingestion/sources.ts";
import { elementIdFor } from "../src/lib/research/contracts.ts";
import { getIngestionStatus, submitPaper } from "../src/lib/research/submission.ts";
import { CHUNKER_VERSION, chunkDocument, type ChunkSet } from "../src/lib/retrieval/chunker.ts";
import { ELEMENT_PAGE_SIZE, findChunkSet, loadChunkerElements, storeChunkSet } from "../src/lib/retrieval/chunk-store.ts";
import { fakeArxiv, fakeResearchDb } from "./research-fake-db.mts";

const SAMPLE = new Uint8Array(readFileSync(new URL("../fixtures/papers/sample-paper.pdf", import.meta.url)));
const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ARXIV_ID = "2401.12345";
const quiet = () => {};

/** A version with its PDF stored and built (as T0046 leaves it), and its job waiting at chunk. */
async function built() {
  const db = fakeResearchDb();
  const { data } = await db.client.rpc("get_or_create_paper_version", {
    p_arxiv_id: ARXIV_ID, p_version: 1, p_title: "Paper", p_authors: ["A"], p_abstract: "", p_categories: [], p_license_url: null, p_submitted_at: null, p_metadata: {},
  });
  const version = (data as Array<{ id: string; paper_id: string }>)[0];
  await storeSource(db.client, version.id, "pdf", SAMPLE, `https://export.arxiv.org/pdf/${ARXIV_ID}v1`);
  const enqueued = await db.client.rpc("enqueue_ingestion_job", {
    p_user_id: userA, p_paper_id: version.paper_id, p_pipeline_key: `${ARXIV_ID}|v1`, p_requested_version: 1, p_paper_version_id: version.id, p_first_step: "build_pdf",
  });
  const jobId = (enqueued.data as Array<{ job_id: string }>)[0].job_id;
  const result = await runSteps(db.client, jobId, { build_pdf: createBuildPdfStep({ log: quiet }) }, { deadline: Date.now() + 300_000 });
  assert.equal(db.jobById(jobId)?.["step"], "chunk", JSON.stringify(result.outcome));
  const buildId = String(db.tables.document_builds[0]["id"]);
  const context = (overrides: Partial<StepContext> = {}): StepContext => ({
    client: db.client, job: { ...ingestionJobFromRow(db.jobById(jobId)), attempts: 1 },
    leaseToken: "77777777-7777-4777-8777-777777777777", deadline: Date.now() + 300_000, ...overrides,
  });
  return { db, versionId: version.id, jobId, buildId, context };
}

async function stepRejects(promise: Promise<unknown>, outcome: string, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof IngestionStepError, String(error));
    assert.deepEqual([error.failure.outcome, error.failure.code], [outcome, code]);
    return true;
  });
}

const rpcCalls = (db: ReturnType<typeof fakeResearchDb>) => db.requests.filter((request) => request.path === "rpc/insert_chunk_set").length;

test("chunk stores the sample's chunk set in one call, with exact provenance, and hands the job on to embed", async () => {
  const w = await built();
  const logs: Record<string, unknown>[] = [];
  const result = await runSteps(w.db.client, w.jobId, { chunk: createChunkStep({ log: (event) => logs.push(event) }) }, { deadline: Date.now() + 300_000 });
  assert.deepEqual([result.outcome, result.stepsCompleted], ["idle", 1], "embed (T0048) has no handler, so the job waits there");
  assert.equal(NEXT_STEP_AFTER_CHUNK, "embed");
  assert.equal(rpcCalls(w.db), 1, "one transaction");

  const { chunk_sets: sets, chunks, chunk_elements: provenance, document_elements: elementRows } = w.db.tables;
  assert.equal(sets.length, 1);
  assert.deepEqual([sets[0]["build_id"], sets[0]["chunker_version"], sets[0]["status"]], [w.buildId, CHUNKER_VERSION, "ready"]);
  const children = chunks.filter((row) => row["level"] === "child");
  assert.equal(sets[0]["chunk_count"], children.length);
  const job = w.db.jobById(w.jobId);
  assert.deepEqual([job?.["status"], job?.["step"], job?.["attempts"], job?.["progress"]],
    ["queued", "embed", 0, { pages: 18, elements: elementRows.length, chunks: children.length }]);

  const elementText = new Map(elementRows.map((row) => [String(row["id"]), String(row["text"])]));
  for (const chunk of chunks) {
    const pieces = provenance.filter((row) => row["chunk_id"] === chunk["id"]).sort((a, b) => Number(a["char_start"]) - Number(b["char_start"]));
    assert.ok(pieces.length > 0, "every stored chunk has provenance");
    assert.equal(pieces.map((row) => elementText.get(String(row["element_id"]))?.slice(Number(row["element_start"]), Number(row["element_end"]))).join("\n\n"), chunk["text"]);
  }
  const expected = chunkDocument({ title: "Paper", elements: await loadChunkerElements(w.db.client, w.buildId) });
  assert.deepEqual(children.map((row) => row["text"]), expected.children.map((chunk) => chunk.text), "stored chunks are the deterministic chunks");
  assert.ok(children.every((row) => (row["kind"] === "reference") === (row["parent_chunk_id"] === null)), "only reference children have no parent");
  assert.deepEqual(logs.map((event) => [event["event"], event["created"], event["children"]]), [["ingestion_chunks_stored", true, children.length]]);
});

test("a rerun reuses the ready chunk set without loading the build; a leftover building set is replaced", async () => {
  const w = await built();
  const first = await createChunkStep({ log: quiet })(w.context());
  const requests = w.db.requests.length;
  const logs: Record<string, unknown>[] = [];
  assert.deepEqual(await createChunkStep({ log: (event) => logs.push(event) })(w.context()), first);
  assert.deepEqual(logs.map((event) => event["event"]), ["ingestion_chunks_reused"]);
  assert.ok(!w.db.requests.slice(requests).some((request) => request.path === "document_elements" || request.path === "rpc/insert_chunk_set"), "no reload, no insert");

  const oldId = w.db.tables.chunk_sets[0]["id"];
  w.db.tables.chunk_sets[0]["status"] = "building";
  assert.deepEqual(await createChunkStep({ log: quiet })(w.context()), first);
  assert.equal(w.db.tables.chunk_sets.length, 1);
  assert.notEqual(w.db.tables.chunk_sets[0]["id"], oldId);
  assert.ok(w.db.tables.chunks.every((row) => row["chunk_set_id"] !== oldId), "its chunks went with it");
  const found = await findChunkSet(w.db.client, w.buildId, CHUNKER_VERSION);
  assert.equal(found?.status, "ready");
});

test("without a ready build the job goes back to build_pdf; a retired build or a missing version is dead", async () => {
  const w = await built();
  w.db.tables.document_builds[0]["status"] = "building";
  assert.deepEqual(await createChunkStep({ log: quiet })(w.context()), { nextStep: "build_pdf" });
  w.db.tables.document_builds[0]["status"] = "retired";
  await stepRejects(createChunkStep({ log: quiet })(w.context()), "dead", "BUILD_RETIRED");
  w.db.tables.document_builds.length = 0;
  assert.deepEqual(await createChunkStep({ log: quiet })(w.context()), { nextStep: "build_pdf" });
  w.db.tables.source_files.length = 0;
  assert.deepEqual(await createChunkStep({ log: quiet })(w.context()), { nextStep: "build_pdf" });
  const context = w.context();
  await stepRejects(createChunkStep({ log: quiet })({ ...context, job: { ...context.job, paperVersionId: null } }), "dead", "VERSION_MISSING");
  assert.equal(w.db.tables.chunk_sets.length, 0);
});

test("chunker bugs, invalid builds and database rejections are dead; a database outage is retried", async () => {
  const w = await built();
  const logs: Record<string, unknown>[] = [];
  const log = (event: Record<string, unknown>) => logs.push(event);
  await stepRejects(createChunkStep({ log, chunk: () => { throw new TypeError("boom"); } })(w.context()), "dead", "CHUNKER_ERROR");
  const broken = (title: string, elements: Parameters<typeof chunkDocument>[0]["elements"]): ChunkSet => {
    const set = chunkDocument({ title, elements });
    return { ...set, children: set.children.slice(1) };
  };
  await stepRejects(createChunkStep({ log, chunk: broken })(w.context()), "dead", "CHUNKER_INVARIANT");
  assert.equal(rpcCalls(w.db), 0, "an invalid set is never sent");

  w.db.chunkFault.remaining = 1;
  w.db.chunkFault.code = "23514";
  await stepRejects(createChunkStep({ log })(w.context()), "dead", "CHUNK_SET_REJECTED");
  w.db.chunkFault.remaining = 1;
  delete w.db.chunkFault.code;
  await stepRejects(createChunkStep({ log })(w.context()), "retry", "STEP_ERROR");
  assert.deepEqual(logs.map((event) => event["code"]), ["CHUNKER_ERROR", "CHUNKER_INVARIANT", "CHUNK_SET_REJECTED"], "retries are not logged as failures");
  assert.equal((await createChunkStep({ log: quiet })(w.context())).nextStep, "embed", "the next attempt succeeds");

  const v = await built();
  v.db.tables.document_elements[3]["kind"] = "bogus";
  await stepRejects(createChunkStep({ log: quiet })(v.context()), "dead", "BUILD_INVALID");
});

test("storeChunkSet validates before any request; loadChunkerElements reads every element in ordinal pages", async () => {
  const w = await built();
  const elements = await loadChunkerElements(w.db.client, w.buildId);
  const set = chunkDocument({ title: "Paper", elements });
  const before = w.db.requests.length;
  await assert.rejects(storeChunkSet(w.db.client, w.buildId, { ...set, parents: [] }, elements), { name: "ChunkSetInvalidError" });
  await assert.rejects(storeChunkSet(w.db.client, "not-a-uuid", set, elements));
  assert.equal(w.db.requests.length, before, "nothing was sent");
  assert.deepEqual(await storeChunkSet(w.db.client, w.buildId, set, elements).then((stored) => [stored.status, stored.created, stored.chunkCount]), ["ready", true, set.children.length]);
  assert.deepEqual(await storeChunkSet(w.db.client, w.buildId, set, elements).then((stored) => [stored.status, stored.created]), ["ready", false]);

  const many = 2 * ELEMENT_PAGE_SIZE + 345;
  const buildId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  for (let ordinal = many - 1; ordinal >= 0; ordinal -= 1) {
    w.db.tables.document_elements.push({ build_id: buildId, id: elementIdFor(ordinal), ordinal, kind: "paragraph", section_path: [], text: `Paragraph ${ordinal}.` });
  }
  const reads = w.db.requests.length;
  const loaded = await loadChunkerElements(w.db.client, buildId);
  assert.equal(loaded.length, many);
  assert.ok(loaded.every((element, index) => element.ordinal === index), "in reading order");
  assert.equal(w.db.requests.length - reads, 3, "three pages");
});

test("the whole Phase 1 pipeline so far: submit, resolve, download, store, build_pdf, chunk, then wait at embed", async () => {
  const db = fakeResearchDb();
  const arxiv = fakeArxiv({ [ARXIV_ID]: { latest: 1, pdf: { 1: SAMPLE }, html: { 1: null } } });
  const noWait = async () => {};
  const passGate = () => async <T,>(operation: () => Promise<T>) => operation();
  const dependencies = { fetch: arxiv.fetch, sleep: noWait, gate: passGate, log: quiet };
  const handlers = {
    resolve: createResolveStep({ fetch: arxiv.fetch, sleep: noWait, gate: passGate }),
    download_pdf: createDownloadPdfStep(dependencies), download_html: createDownloadHtmlStep(dependencies), store: createStoreStep(),
    build_pdf: createBuildPdfStep({ log: quiet }), chunk: createChunkStep({ log: quiet }),
  };
  const submitted = await submitPaper(db.client, userA, { input: ARXIV_ID });
  const jobId = submitted.runJobId ?? "";
  const result = await runSteps(db.client, jobId, handlers, { deadline: Date.now() + 300_000 });
  assert.deepEqual([result.outcome, result.stepsCompleted], ["idle", 6]);
  const status = await getIngestionStatus(db.client, userA, jobId);
  assert.deepEqual([status.body.status, status.body.step, status.body.readable, status.body.askable], ["queued", "embed", true, false]);
  const chunks = db.tables.chunks.filter((row) => row["level"] === "child").length;
  assert.deepEqual(status.body.progress, { pdfStored: true, pages: 18, elements: db.tables.document_elements.length, chunks });
});
