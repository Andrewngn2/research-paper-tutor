/**
 * T0046: storing builds and the `build_pdf` step, on PGlite with the app's real schema and SQL functions (T0138) and a
 * temporary file store holding the stored PDF. Uses the committed CC BY sample paper.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { z } from "zod";
import type { Db, DbParam } from "../src/lib/db.ts";
import { findDocumentBuild, storeDocumentBuild } from "../src/lib/document/build-store.ts";
import { extractPdfLayer } from "../src/lib/document/pdf-layer.ts";
import { PDF_BUILDER_VERSION, buildPdfStructure } from "../src/lib/document/pdf-structure.ts";
import type { FileStore } from "../src/lib/file-store.ts";
import { NEXT_STEP_AFTER_BUILD_PDF, createBuildPdfStep } from "../src/lib/ingestion/build-pdf.ts";
import { ingestionJobFromRow, runSteps, IngestionStepError, type StepContext } from "../src/lib/ingestion/jobs.ts";
import { createResolveStep } from "../src/lib/ingestion/resolve.ts";
import { createDownloadHtmlStep, createDownloadPdfStep, createStoreStep, sourceFileKey } from "../src/lib/ingestion/sources.ts";
import { DocumentContentSchema, type DocumentPage } from "../src/lib/research/contracts.ts";
import { getIngestionStatus, jobErrorFor, submitPaper } from "../src/lib/research/submission.ts";
import { bodyLines, encryptedPdf, textPdf } from "./document-test-pdfs.mts";
import { fakeArxiv, fakePdfBytes } from "./research-arxiv-fake.mts";
import { dbError, seedPaperVersion, seedSourceFile, seedUser, select, spyDb, testDb, testFileStore } from "./test-db.mts";

const SAMPLE = new Uint8Array(readFileSync(new URL("../fixtures/papers/sample-paper.pdf", import.meta.url)));
const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ARXIV_ID = "2401.12345";
const noWait = async () => {};
const quiet = () => {};

const anyRows = z.array(z.record(z.string(), z.unknown()));

/** Rows as the app reads them (JSON, timestamps as ISO strings). */
async function rows(db: Db, text: string, params: DbParam[] = []): Promise<Record<string, unknown>[]> {
  const { data, error } = await db.rows(text, params);
  if (error) throw new Error(error.message);
  return anyRows.parse(data);
}

/** Counts reads of stored objects; `failNext` makes the next read throw like a disk error. */
function countingFiles(files: FileStore) {
  const state = { reads: 0, failNext: 0 };
  const store: FileStore = {
    put: (key, bytes, options) => files.put(key, bytes, options),
    exists: (key) => files.exists(key),
    remove: (keys) => files.remove(keys),
    async get(key) {
      state.reads += 1;
      if (state.failNext > 0) {
        state.failNext -= 1;
        throw Object.assign(new Error("EIO: i/o error"), { code: "EIO" });
      }
      return files.get(key);
    },
  };
  return { store, state };
}

/** A version with its PDF stored (object and row, as T0045 leaves them) and a job waiting at build_pdf. */
async function stored(t: TestContext, pdf: Uint8Array = SAMPLE) {
  const database = await testDb();
  t.after(database.close);
  await seedUser(database.pg, userA);
  const { files: disk } = await testFileStore(t);
  const files = countingFiles(disk);
  const versionId = await seedPaperVersion(database.db, ARXIV_ID, 1, "Paper");
  const source = await seedSourceFile(database.db, versionId, { bytes: pdf, files: disk });
  const [version] = await rows(database.db, "select paper_id from public.paper_versions where id = $1", [versionId]);
  const enqueued = await database.db.rpc("enqueue_ingestion_job", {
    p_user_id: userA, p_paper_id: version["paper_id"], p_pipeline_key: `${ARXIV_ID}|v1`, p_requested_version: 1, p_paper_version_id: versionId, p_first_step: "build_pdf",
  });
  assert.equal(enqueued.error, null);
  const jobId = z.array(z.object({ job_id: z.string() })).parse(enqueued.data)[0].job_id;
  const job = async () => (await rows(database.db, "select * from public.ingestion_jobs where id = $1", [jobId]))[0];
  const context = async (overrides: Partial<StepContext> = {}): Promise<StepContext> => ({
    db: database.db, job: { ...ingestionJobFromRow(await job()), attempts: 1 },
    leaseToken: "77777777-7777-4777-8777-777777777777", deadline: Date.now() + 300_000, ...overrides,
  });
  return { ...database, disk, files, versionId, sourceId: source.id, objectKey: sourceFileKey(source.storagePath), jobId, job, context };
}

async function stepRejects(promise: Promise<unknown>, outcome: string, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof IngestionStepError, String(error));
    assert.deepEqual([error.failure.outcome, error.failure.code], [outcome, code]);
    return true;
  });
}

const count = async (w: { pg: Parameters<typeof select>[0] }, table: string) =>
  Number((await select<{ n: number }>(w.pg, `select count(*)::int as n from public.${table}`))[0].n);

test("build_pdf stores the sample paper's build in one call, with exact spans, and hands the job on to chunk", async (t) => {
  const w = await stored(t);
  const spy = spyDb(w.db);
  const logs: Record<string, unknown>[] = [];
  const handlers = { build_pdf: createBuildPdfStep({ files: w.files.store, log: (event) => logs.push(event) }) };
  const result = await runSteps(spy.db, w.jobId, handlers, { deadline: Date.now() + 300_000 });
  assert.deepEqual([result.outcome, result.stepsCompleted], ["idle", 1], "only build_pdf is registered here, so the job waits at chunk");
  assert.equal(NEXT_STEP_AFTER_BUILD_PDF, "chunk");
  const elementRows = await rows(w.db, "select id, text, pdf_spans from public.document_elements order by ordinal");
  const job = await w.job();
  assert.deepEqual([job["status"], job["step"], job["attempts"], job["progress"]], ["queued", "chunk", 0, { pages: 18, elements: elementRows.length }]);

  const builds = await rows(w.db, "select * from public.document_builds");
  assert.equal(builds.length, 1);
  assert.deepEqual([builds[0]["paper_version_id"], builds[0]["pdf_source_id"], builds[0]["builder_version"], builds[0]["extractor_version"], builds[0]["status"]],
    [w.versionId, w.sourceId, "doc-v1", "pdfjs-6.5.438/pt-v1", "ready"]);
  const quality = z.object({ pageCount: z.number(), warnings: z.array(z.string()), stats: z.record(z.string(), z.number()) }).parse(builds[0]["quality"]);
  assert.deepEqual([quality.pageCount, quality.warnings, quality.stats["elements"]], [18, [], elementRows.length]);
  assert.equal(spy.calls.filter((call) => call.kind === "rpc" && call.target === "insert_document_build").length, 1, "one transaction");

  const pages = await rows(w.db, "select page_number, text from public.document_pages order by page_number");
  assert.deepEqual(pages.map((row) => row["page_number"]), Array.from({ length: 18 }, (_, index) => index + 1));
  const pageText = new Map(pages.map((row) => [Number(row["page_number"]), String(row["text"])]));
  assert.ok(elementRows.length > 150);
  const spans = z.array(z.object({ page: z.number(), start: z.number(), end: z.number() }));
  for (const row of elementRows) {
    assert.equal(row["text"], spans.parse(row["pdf_spans"]).map((span) => pageText.get(span.page)?.slice(span.start, span.end)).join(""), String(row["id"]));
  }
  const expected = buildPdfStructure((await extractPdfLayer(SAMPLE)).pages);
  assert.deepEqual(elementRows.map((row) => row["id"]), expected.elements.map((element) => element.id), "stored IDs are the deterministic build's IDs");
  assert.deepEqual(logs.map((event) => [event["event"], event["created"], event["pages"]]), [["ingestion_build_stored", true, 18]]);
});

test("a rerun reuses the ready build without reading or parsing the PDF; a leftover building build is replaced", async (t) => {
  const w = await stored(t);
  const step = createBuildPdfStep({ files: w.files.store, log: quiet });
  const first = await step(await w.context());
  const before = w.files.state.reads;
  const logs: Record<string, unknown>[] = [];
  const again = await createBuildPdfStep({ files: w.files.store, log: (event) => logs.push(event) })(await w.context());
  assert.deepEqual(again, first);
  assert.equal(w.files.state.reads, before, "no second read");
  assert.deepEqual(logs.map((event) => event["event"]), ["ingestion_build_reused"]);
  assert.equal(await count(w, "document_builds"), 1);

  const found = await findDocumentBuild(w.db, w.versionId, PDF_BUILDER_VERSION, w.sourceId);
  assert.equal(found?.status, "ready");
  const oldId = found?.buildId;
  await w.pg.query("update public.document_builds set status = 'building'");
  await step(await w.context());
  const builds = await rows(w.db, "select id, status from public.document_builds");
  assert.equal(builds.length, 1);
  assert.notEqual(builds[0]["id"], oldId, "the building build was replaced");
  assert.equal(builds[0]["status"], "ready");
  assert.equal(Number((await select<{ n: number }>(w.pg, "select count(*)::int as n from public.document_pages where build_id = $1", [oldId]))[0].n), 0, "its pages went with it");
});

test("bad PDFs fail cleanly with PDF_UNPARSEABLE, NO_TEXT or LIMIT_EXCEEDED, and no build is stored", async (t) => {
  const cases: Array<[Uint8Array, Parameters<typeof createBuildPdfStep>[0], string]> = [
    [fakePdfBytes(`${ARXIV_ID}v1`), {}, "PDF_UNPARSEABLE"],
    [encryptedPdf(), {}, "PDF_UNPARSEABLE"],
    [SAMPLE.slice(0, 50_000), {}, "PDF_UNPARSEABLE"],
    [textPdf([[], []]), {}, "NO_TEXT"],
    [SAMPLE, { limits: { maxPages: 17 } }, "LIMIT_EXCEEDED"],
    [SAMPLE, { limits: { maxElements: 10 } }, "LIMIT_EXCEEDED"],
    [SAMPLE, { limits: { maxBytes: SAMPLE.byteLength - 1 } }, "LIMIT_EXCEEDED"],
  ];
  for (const [pdf, dependencies, code] of cases) {
    const w = await stored(t, pdf);
    const logs: Record<string, unknown>[] = [];
    await stepRejects(createBuildPdfStep({ ...dependencies, files: w.files.store, log: (event) => logs.push(event) })(await w.context()), "failed", code);
    assert.equal(await count(w, "document_builds"), 0, code);
    assert.deepEqual(logs.map((event) => [event["event"], event["code"]]), [["ingestion_build_failed", code]]);
  }
  const w = await stored(t, encryptedPdf());
  const result = await runSteps(w.db, w.jobId, { build_pdf: createBuildPdfStep({ files: w.files.store, log: quiet }) }, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "failed");
  const job = await w.job();
  assert.deepEqual([job["status"], job["last_error_code"]], ["failed", "PDF_UNPARSEABLE"]);
  assert.match(jobErrorFor({ status: "failed", lastErrorCode: "PDF_UNPARSEABLE" })?.error ?? "", /could not be read/);
  assert.match(jobErrorFor({ status: "failed", lastErrorCode: "LIMIT_EXCEEDED" })?.error ?? "", /larger than/);
  assert.match(jobErrorFor({ status: "failed", lastErrorCode: "NO_TEXT" })?.error ?? "", /no selectable text/);
});

test("stored bytes are checked against the row: a changed file is dead, a missing one too; read and database errors retry", async (t) => {
  const changed = await stored(t);
  await changed.disk.put(changed.objectKey, textPdf([bodyLines(["Different bytes"])]), { overwrite: true });
  await stepRejects(createBuildPdfStep({ files: changed.files.store, log: quiet })(await changed.context()), "dead", "SOURCE_HASH_MISMATCH");

  const missing = await stored(t);
  await missing.disk.remove([missing.objectKey]);
  await stepRejects(createBuildPdfStep({ files: missing.files.store, log: quiet })(await missing.context()), "dead", "SOURCE_OBJECT_MISSING");

  const outage = await stored(t);
  outage.files.state.failNext = 1;
  await stepRejects(createBuildPdfStep({ files: outage.files.store, log: quiet })(await outage.context()), "retry", "STEP_ERROR");
  const elements = async () => count(outage, "document_elements");
  const retried = await createBuildPdfStep({ files: outage.files.store, log: quiet })(await outage.context());
  assert.deepEqual(retried, { nextStep: "chunk", progress: { pages: 18, elements: await elements() } });

  const database = await stored(t);
  let faults = 1;
  const faulty = spyDb(database.db, (call) => (call.kind === "rpc" && call.target === "insert_document_build" && faults-- > 0 ? dbError("08006", "connection failure") : null));
  await stepRejects(createBuildPdfStep({ files: database.files.store, log: quiet })({ ...(await database.context()), db: faulty.db }), "retry", "STEP_ERROR");
  assert.equal(await count(database, "document_builds"), 0);
  await createBuildPdfStep({ files: database.files.store, log: quiet })({ ...(await database.context()), db: faulty.db });
  assert.equal(await count(database, "document_builds"), 1, "the retry stores the build");
});

test("too little invocation time is retried; a missing version is dead; a missing PDF row goes back to download_pdf", async (t) => {
  const w = await stored(t);
  const step = createBuildPdfStep({ files: w.files.store, log: quiet });
  await stepRejects(step(await w.context({ deadline: Date.now() + 5_000 })), "retry", "STEP_TIMEOUT");
  assert.equal(await count(w, "document_builds"), 0);
  const context = await w.context();
  await stepRejects(step({ ...context, job: { ...context.job, paperVersionId: null } }), "dead", "VERSION_MISSING");
  await w.pg.query("delete from public.source_files");
  assert.deepEqual(await step(await w.context()), { nextStep: "download_pdf" });
});

test("storeDocumentBuild validates the content before any request", async (t) => {
  const w = await stored(t);
  const spy = spyDb(w.db);
  const layer = await extractPdfLayer(textPdf([bodyLines(["Only line"])]));
  const pages: DocumentPage[] = layer.pages.map(({ page, viewBox, rotation, text, lineBoxes }) => ({ page, viewBox, rotation, text, lineBoxes }));
  const { elements } = buildPdfStructure(layer.pages);
  const header = { paperVersionId: w.versionId, pdfSourceId: w.sourceId, builderVersion: PDF_BUILDER_VERSION, extractorVersion: layer.extractorVersion, quality: { pageCount: 1, warnings: [] } };
  const pastText = [{ ...elements[0], pdfSpans: [{ page: 1, start: 0, end: pages[0].text.length + 1 }] }];
  await assert.rejects(storeDocumentBuild(spy.db, { ...header, pages, elements: pastText, relations: [] }), /outside its page text/);
  await assert.rejects(storeDocumentBuild(spy.db, { ...header, pages, elements: [{ ...elements[0], id: "el_000007" }], relations: [] }), /encode the ordinal/);
  await assert.rejects(storeDocumentBuild(spy.db, { ...header, quality: { pageCount: 2, warnings: [] }, pages, elements, relations: [] }), RangeError);
  await assert.rejects(storeDocumentBuild(spy.db, { ...header, extractorVersion: "pdfjs-6/pt", pages, elements, relations: [] }));
  assert.equal(spy.calls.length, 0, "nothing was sent");
  assert.ok(DocumentContentSchema.safeParse({ pages, elements, relations: [] }).success);
  assert.deepEqual(await storeDocumentBuild(w.db, { ...header, pages, elements, relations: [] }).then((build) => [build.status, build.created]), ["ready", true]);
  assert.deepEqual(await storeDocumentBuild(w.db, { ...header, pages, elements, relations: [] }).then((build) => [build.status, build.created]), ["ready", false]);
});

test("the whole Phase 1 pipeline so far: submit, resolve, download, store, build_pdf, then wait at chunk", async (t) => {
  const { db, pg, close } = await testDb();
  t.after(close);
  await seedUser(pg, userA);
  const { files } = await testFileStore(t);
  const arxiv = fakeArxiv({ [ARXIV_ID]: { latest: 1, pdf: { 1: SAMPLE }, html: { 1: null } } });
  const passGate = () => async <T,>(operation: () => Promise<T>) => operation();
  const dependencies = { fetch: arxiv.fetch, sleep: noWait, gate: passGate, log: quiet, files };
  const handlers = {
    resolve: createResolveStep({ fetch: arxiv.fetch, sleep: noWait, gate: passGate }),
    download_pdf: createDownloadPdfStep(dependencies), download_html: createDownloadHtmlStep(dependencies), store: createStoreStep({ files }),
    build_pdf: createBuildPdfStep({ files, log: quiet }),
  };
  const submitted = await submitPaper(db, userA, { input: ARXIV_ID });
  const jobId = submitted.runJobId ?? "";
  const result = await runSteps(db, jobId, handlers, { deadline: Date.now() + 300_000 });
  assert.deepEqual([result.outcome, result.stepsCompleted], ["idle", 5]);
  const status = await getIngestionStatus(db, userA, jobId);
  assert.deepEqual([status.body.status, status.body.step, status.body.readable, status.body.askable], ["queued", "chunk", true, false]);
  const elements = Number((await select<{ n: number }>(pg, "select count(*)::int as n from public.document_elements"))[0].n);
  assert.deepEqual(status.body.progress, { pdfStored: true, pages: 18, elements });
});
