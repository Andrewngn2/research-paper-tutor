/**
 * T0047: storing chunk sets and the `chunk` step, on PGlite with the app's real schema, SQL functions and triggers
 * (T0138). Uses the committed CC BY sample paper.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { z } from "zod";
import type { Db, DbParam } from "../src/lib/db.ts";
import { createBuildPdfStep } from "../src/lib/ingestion/build-pdf.ts";
import { NEXT_STEP_AFTER_CHUNK, createChunkStep } from "../src/lib/ingestion/chunk.ts";
import { ingestionJobFromRow, runSteps, IngestionStepError, type StepContext } from "../src/lib/ingestion/jobs.ts";
import { createResolveStep } from "../src/lib/ingestion/resolve.ts";
import { createDownloadHtmlStep, createDownloadPdfStep, createStoreStep } from "../src/lib/ingestion/sources.ts";
import { getIngestionStatus, submitPaper } from "../src/lib/research/submission.ts";
import { CHUNKER_VERSION, chunkDocument, type ChunkSet } from "../src/lib/retrieval/chunker.ts";
import { ELEMENT_PAGE_SIZE, findChunkSet, loadChunkerElements, storeChunkSet } from "../src/lib/retrieval/chunk-store.ts";
import { fakeArxiv } from "./research-arxiv-fake.mts";
import { dbError, seedPaperVersion, seedSourceFile, seedUser, spyDb, testDb, testFileStore, type DbCall } from "./test-db.mts";

const SAMPLE = new Uint8Array(readFileSync(new URL("../fixtures/papers/sample-paper.pdf", import.meta.url)));
const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ARXIV_ID = "2401.12345";
const quiet = () => {};

const anyRows = z.array(z.record(z.string(), z.unknown()));

/** Rows as the app reads them (JSON, timestamps as ISO strings). */
async function rows(db: Db, text: string, params: DbParam[] = []): Promise<Record<string, unknown>[]> {
  const { data, error } = await db.rows(text, params);
  if (error) throw new Error(error.message);
  return anyRows.parse(data);
}

async function count(db: Db, text: string, params: DbParam[] = []): Promise<number> {
  return z.number().parse((await rows(db, `select count(*)::int as n from (${text}) q`, params))[0]["n"]);
}

/** A version with its PDF stored and built (as T0046 leaves it), and its job waiting at chunk. */
async function built(t: TestContext) {
  const database = await testDb();
  t.after(database.close);
  const { db } = database;
  await seedUser(database.pg, userA);
  const { files } = await testFileStore(t);
  const versionId = await seedPaperVersion(db, ARXIV_ID, 1, "Paper");
  await seedSourceFile(db, versionId, { bytes: SAMPLE, files });
  const [version] = await rows(db, "select paper_id from public.paper_versions where id = $1", [versionId]);
  const enqueued = await db.rpc("enqueue_ingestion_job", {
    p_user_id: userA, p_paper_id: version["paper_id"], p_pipeline_key: `${ARXIV_ID}|v1`, p_requested_version: 1, p_paper_version_id: versionId, p_first_step: "build_pdf",
  });
  assert.equal(enqueued.error, null);
  const jobId = z.array(z.object({ job_id: z.string() })).parse(enqueued.data)[0].job_id;
  const job = async () => (await rows(db, "select * from public.ingestion_jobs where id = $1", [jobId]))[0];
  const result = await runSteps(db, jobId, { build_pdf: createBuildPdfStep({ files, log: quiet }) }, { deadline: Date.now() + 300_000 });
  assert.equal((await job())["step"], "chunk", JSON.stringify(result.outcome));
  const buildId = String((await rows(db, "select id from public.document_builds"))[0]["id"]);
  const context = async (overrides: Partial<StepContext> = {}): Promise<StepContext> => ({
    db, job: { ...ingestionJobFromRow(await job()), attempts: 1 },
    leaseToken: "77777777-7777-4777-8777-777777777777", deadline: Date.now() + 300_000, ...overrides,
  });
  return { ...database, files, versionId, jobId, buildId, job, context };
}

async function stepRejects(promise: Promise<unknown>, outcome: string, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof IngestionStepError, String(error));
    assert.deepEqual([error.failure.outcome, error.failure.code], [outcome, code]);
    return true;
  });
}

const insertCalls = (calls: readonly DbCall[]) => calls.filter((call) => call.kind === "rpc" && call.target === "insert_chunk_set").length;
const elementReads = (calls: readonly DbCall[]) => calls.filter((call) => call.kind === "rows" && call.target.includes("public.document_elements")).length;

test("chunk stores the sample's chunk set in one call, with exact provenance, and hands the job on to embed", async (t) => {
  const w = await built(t);
  const spy = spyDb(w.db);
  const logs: Record<string, unknown>[] = [];
  const result = await runSteps(spy.db, w.jobId, { chunk: createChunkStep({ log: (event) => logs.push(event) }) }, { deadline: Date.now() + 300_000 });
  assert.deepEqual([result.outcome, result.stepsCompleted], ["idle", 1], "embed has no handler here, so the job waits there");
  assert.equal(NEXT_STEP_AFTER_CHUNK, "embed");
  assert.equal(insertCalls(spy.calls), 1, "one transaction");

  const sets = await rows(w.db, "select * from public.chunk_sets");
  assert.equal(sets.length, 1);
  assert.deepEqual([sets[0]["build_id"], sets[0]["chunker_version"], sets[0]["status"]], [w.buildId, CHUNKER_VERSION, "ready"]);
  const chunks = await rows(w.db, "select id, level, kind, text, parent_chunk_id from public.chunks order by level, ordinal");
  const children = chunks.filter((row) => row["level"] === "child");
  assert.equal(sets[0]["chunk_count"], children.length);
  const elementCount = await count(w.db, "select 1 from public.document_elements");
  const job = await w.job();
  assert.deepEqual([job["status"], job["step"], job["attempts"], job["progress"]],
    ["queued", "embed", 0, { pages: 18, elements: elementCount, chunks: children.length }]);

  // Every stored chunk's text is exactly its provenance slices of the element texts, joined as the chunker joins them.
  const rebuilt = await rows(w.db, `select c.id, c.text, (
      select string_agg(public.utf16_slice(e.text, ce.element_start, ce.element_end), E'\\n\\n' order by ce.char_start)
      from public.chunk_elements ce join public.document_elements e on e.build_id = ce.build_id and e.id = ce.element_id
      where ce.chunk_id = c.id) as joined
    from public.chunks c`);
  for (const row of rebuilt) {
    assert.notEqual(row["joined"], null, "every stored chunk has provenance");
    assert.equal(row["joined"], row["text"]);
  }
  const expected = chunkDocument({ title: "Paper", elements: await loadChunkerElements(w.db, w.buildId) });
  const orderedChildren = await rows(w.db, "select text from public.chunks where level = 'child' order by ordinal");
  assert.deepEqual(orderedChildren.map((row) => row["text"]), expected.children.map((chunk) => chunk.text), "stored chunks are the deterministic chunks");
  assert.ok(children.every((row) => (row["kind"] === "reference") === (row["parent_chunk_id"] === null)), "only reference children have no parent");
  assert.deepEqual(logs.map((event) => [event["event"], event["created"], event["children"]]), [["ingestion_chunks_stored", true, children.length]]);
});

test("a rerun reuses the ready chunk set without loading the build; a leftover building set is replaced", async (t) => {
  const w = await built(t);
  const first = await createChunkStep({ log: quiet })(await w.context());
  const spy = spyDb(w.db);
  const logs: Record<string, unknown>[] = [];
  assert.deepEqual(await createChunkStep({ log: (event) => logs.push(event) })({ ...(await w.context()), db: spy.db }), first);
  assert.deepEqual(logs.map((event) => event["event"]), ["ingestion_chunks_reused"]);
  assert.deepEqual([elementReads(spy.calls), insertCalls(spy.calls)], [0, 0], "no reload, no insert");
  const found = await findChunkSet(w.db, w.buildId, CHUNKER_VERSION);
  assert.equal(found?.status, "ready");

  // A crashed earlier run left a set in `building` (a ready set can never go back to building).
  const v = await built(t);
  const [leftover] = await rows(v.db, "insert into public.chunk_sets (build_id, chunker_version, status) values ($1, $2, 'building') returning id", [v.buildId, CHUNKER_VERSION]);
  await v.pg.query(
    "insert into public.chunks (chunk_set_id, ordinal, level, kind, context_header, text, token_estimate) values ($1, 0, 'parent', 'text', 'Paper', 'Leftover.', 2)",
    [leftover["id"]],
  );
  const replaced = await createChunkStep({ log: quiet })(await v.context());
  assert.equal(replaced.nextStep, "embed");
  const sets = await rows(v.db, "select id, status from public.chunk_sets");
  assert.equal(sets.length, 1);
  assert.notEqual(sets[0]["id"], leftover["id"]);
  assert.equal(sets[0]["status"], "ready");
  assert.equal(await count(v.db, "select 1 from public.chunks where chunk_set_id = $1", [String(leftover["id"])]), 0, "its chunks went with it");
});

test("without a ready build the job goes back to build_pdf; a retired build or a missing version is dead", async (t) => {
  const w = await built(t);
  const step = createChunkStep({ log: quiet });
  await w.pg.query("update public.document_builds set status = 'building'");
  assert.deepEqual(await step(await w.context()), { nextStep: "build_pdf" });
  await w.pg.query("update public.document_builds set status = 'retired'");
  await stepRejects(step(await w.context()), "dead", "BUILD_RETIRED");
  await w.pg.query("delete from public.document_builds");
  assert.deepEqual(await step(await w.context()), { nextStep: "build_pdf" });
  await w.pg.query("delete from public.source_files");
  assert.deepEqual(await step(await w.context()), { nextStep: "build_pdf" });
  const context = await w.context();
  await stepRejects(step({ ...context, job: { ...context.job, paperVersionId: null } }), "dead", "VERSION_MISSING");
  assert.equal(await count(w.db, "select 1 from public.chunk_sets"), 0);
});

test("chunker bugs, invalid builds and database rejections are dead; a database outage is retried", async (t) => {
  const w = await built(t);
  const logs: Record<string, unknown>[] = [];
  const log = (event: Record<string, unknown>) => logs.push(event);
  const spy = spyDb(w.db);
  const context = async () => ({ ...(await w.context()), db: spy.db });
  await stepRejects(createChunkStep({ log, chunk: () => { throw new TypeError("boom"); } })(await context()), "dead", "CHUNKER_ERROR");
  const broken = (title: string, elements: Parameters<typeof chunkDocument>[0]["elements"]): ChunkSet => {
    const set = chunkDocument({ title, elements });
    return { ...set, children: set.children.slice(1) };
  };
  await stepRejects(createChunkStep({ log, chunk: broken })(await context()), "dead", "CHUNKER_INVARIANT");
  assert.equal(insertCalls(spy.calls), 0, "an invalid set is never sent");

  let fault: string | null = "23514";
  const faulty = spyDb(w.db, (call) => {
    if (call.kind !== "rpc" || call.target !== "insert_chunk_set" || fault === null) return null;
    const error = dbError(fault);
    fault = null;
    return error;
  });
  const faultyContext = async () => ({ ...(await w.context()), db: faulty.db });
  await stepRejects(createChunkStep({ log })(await faultyContext()), "dead", "CHUNK_SET_REJECTED");
  fault = "08006";
  await stepRejects(createChunkStep({ log })(await faultyContext()), "retry", "STEP_ERROR");
  assert.deepEqual(logs.map((event) => event["code"]), ["CHUNKER_ERROR", "CHUNKER_INVARIANT", "CHUNK_SET_REJECTED"], "retries are not logged as failures");
  assert.equal((await createChunkStep({ log: quiet })(await w.context())).nextStep, "embed", "the next attempt succeeds");

  // A stored element whose section path names no element ID (the real check constraints allow any text there).
  const v = await built(t);
  await v.pg.query("update public.document_elements set section_path = '{not-an-element}' where ordinal = 3");
  await stepRejects(createChunkStep({ log: quiet })(await v.context()), "dead", "BUILD_INVALID");
});

test("storeChunkSet validates before any request; loadChunkerElements reads every element in ordinal pages", async (t) => {
  const w = await built(t);
  const elements = await loadChunkerElements(w.db, w.buildId);
  const set = chunkDocument({ title: "Paper", elements });
  const spy = spyDb(w.db);
  await assert.rejects(storeChunkSet(spy.db, w.buildId, { ...set, parents: [] }, elements), { name: "ChunkSetInvalidError" });
  await assert.rejects(storeChunkSet(spy.db, "not-a-uuid", set, elements));
  assert.equal(spy.calls.length, 0, "nothing was sent");
  assert.deepEqual(await storeChunkSet(w.db, w.buildId, set, elements).then((stored) => [stored.status, stored.created, stored.chunkCount]), ["ready", true, set.children.length]);
  assert.deepEqual(await storeChunkSet(w.db, w.buildId, set, elements).then((stored) => [stored.status, stored.created]), ["ready", false]);

  // A second build of the same version with more elements than two pages, inserted in reverse order.
  const many = 2 * ELEMENT_PAGE_SIZE + 345;
  const [source] = await rows(w.db, "select id from public.source_files where paper_version_id = $1", [w.versionId]);
  const [build] = await rows(w.db,
    `insert into public.document_builds (paper_version_id, pdf_source_id, builder_version, extractor_version, status)
     values ($1, $2, 'doc-test', 'pdfjs-6.5.438/pt-v1', 'ready') returning id`,
    [w.versionId, String(source["id"])]);
  await w.pg.query(
    `insert into public.document_elements (build_id, id, ordinal, kind, text, location_status, location_confidence, source)
     select $1, 'el_' || lpad(g::text, 6, '0'), g, 'paragraph', 'Paragraph ' || g || '.', 'exact', 1, 'pdf'
     from generate_series($2::int - 1, 0, -1) g`,
    [build["id"], many],
  );
  const reads = spyDb(w.db);
  const loaded = await loadChunkerElements(reads.db, String(build["id"]));
  assert.equal(loaded.length, many);
  assert.ok(loaded.every((element, index) => element.ordinal === index), "in reading order");
  assert.equal(elementReads(reads.calls), 3, "three pages");
});

test("the whole Phase 1 pipeline so far: submit, resolve, download, store, build_pdf, chunk, then wait at embed", async (t) => {
  const { db, pg, close } = await testDb();
  t.after(close);
  await seedUser(pg, userA);
  const { files } = await testFileStore(t);
  const arxiv = fakeArxiv({ [ARXIV_ID]: { latest: 1, pdf: { 1: SAMPLE }, html: { 1: null } } });
  const noWait = async () => {};
  const passGate = () => async <T,>(operation: () => Promise<T>) => operation();
  const dependencies = { fetch: arxiv.fetch, sleep: noWait, gate: passGate, log: quiet, files };
  const handlers = {
    resolve: createResolveStep({ fetch: arxiv.fetch, sleep: noWait, gate: passGate }),
    download_pdf: createDownloadPdfStep(dependencies), download_html: createDownloadHtmlStep(dependencies), store: createStoreStep({ files }),
    build_pdf: createBuildPdfStep({ files, log: quiet }), chunk: createChunkStep({ log: quiet }),
  };
  const submitted = await submitPaper(db, userA, { input: ARXIV_ID });
  const jobId = submitted.runJobId ?? "";
  const result = await runSteps(db, jobId, handlers, { deadline: Date.now() + 300_000 });
  assert.deepEqual([result.outcome, result.stepsCompleted], ["idle", 6]);
  const status = await getIngestionStatus(db, userA, jobId);
  assert.deepEqual([status.body.status, status.body.step, status.body.readable, status.body.askable], ["queued", "embed", true, false]);
  const chunks = await count(db, "select 1 from public.chunks where level = 'child'");
  const elements = await count(db, "select 1 from public.document_elements");
  assert.deepEqual(status.body.progress, { pdfStored: true, pages: 18, elements, chunks });
});
