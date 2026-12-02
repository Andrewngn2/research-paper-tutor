/**
 * T0046: storing builds and the `build_pdf` step, on the in-memory database and Storage fakes (the SQL itself is
 * verified on a real PostgreSQL; see docs/verification/T0046.md). Uses the committed CC BY sample paper.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { findDocumentBuild, storeDocumentBuild } from "../src/lib/document/build-store.ts";
import { extractPdfLayer } from "../src/lib/document/pdf-layer.ts";
import { PDF_BUILDER_VERSION, buildPdfStructure } from "../src/lib/document/pdf-structure.ts";
import { NEXT_STEP_AFTER_BUILD_PDF, createBuildPdfStep } from "../src/lib/ingestion/build-pdf.ts";
import { ingestionJobFromRow, runSteps, IngestionStepError, type StepContext } from "../src/lib/ingestion/jobs.ts";
import { createResolveStep } from "../src/lib/ingestion/resolve.ts";
import { PAPER_SOURCES_BUCKET, createDownloadHtmlStep, createDownloadPdfStep, createStoreStep, storeSource } from "../src/lib/ingestion/sources.ts";
import { DocumentContentSchema, type DocumentPage } from "../src/lib/research/contracts.ts";
import { getIngestionStatus, jobErrorFor, submitPaper } from "../src/lib/research/submission.ts";
import { bodyLines, encryptedPdf, textPdf } from "./document-test-pdfs.mts";
import { fakeArxiv, fakePdfBytes, fakeResearchDb } from "./research-fake-db.mts";

const SAMPLE = new Uint8Array(readFileSync(new URL("../fixtures/papers/sample-paper.pdf", import.meta.url)));
const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ARXIV_ID = "2401.12345";
const noWait = async () => {};

/** A version with its PDF stored (object and row, as T0045 leaves them) and a job waiting at build_pdf. */
async function stored(pdf: Uint8Array<ArrayBuffer> = SAMPLE) {
  const db = fakeResearchDb();
  const { data } = await db.client.rpc("get_or_create_paper_version", {
    p_arxiv_id: ARXIV_ID, p_version: 1, p_title: "Paper", p_authors: ["A"], p_abstract: "", p_categories: [], p_license_url: null, p_submitted_at: null, p_metadata: {},
  });
  const version = (data as Array<{ id: string; paper_id: string }>)[0];
  const source = await storeSource(db.client, version.id, "pdf", pdf, `https://export.arxiv.org/pdf/${ARXIV_ID}v1`);
  const enqueued = await db.client.rpc("enqueue_ingestion_job", {
    p_user_id: userA, p_paper_id: version.paper_id, p_pipeline_key: `${ARXIV_ID}|v1`, p_requested_version: 1, p_paper_version_id: version.id, p_first_step: "build_pdf",
  });
  const jobId = (enqueued.data as Array<{ job_id: string }>)[0].job_id;
  const objectKey = `${PAPER_SOURCES_BUCKET}/${source.storagePath}`;
  const sourceId = String(db.tables.source_files[0]["id"]);
  const context = (overrides: Partial<StepContext> = {}): StepContext => ({
    client: db.client, job: { ...ingestionJobFromRow(db.jobById(jobId)), attempts: 1 },
    leaseToken: "77777777-7777-4777-8777-777777777777", deadline: Date.now() + 300_000, ...overrides,
  });
  return { db, versionId: version.id, sourceId, jobId, objectKey, context };
}

async function stepRejects(promise: Promise<unknown>, outcome: string, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof IngestionStepError, String(error));
    assert.deepEqual([error.failure.outcome, error.failure.code], [outcome, code]);
    return true;
  });
}

const downloads = (db: ReturnType<typeof fakeResearchDb>) => db.storageCalls.filter((call) => call.method === "GET").length;

test("build_pdf stores the sample paper's build in one call, with exact spans, and hands the job on to chunk", async () => {
  const w = await stored();
  const logs: Record<string, unknown>[] = [];
  const result = await runSteps(w.db.client, w.jobId, { build_pdf: createBuildPdfStep({ log: (event) => logs.push(event) }) }, { deadline: Date.now() + 300_000 });
  assert.deepEqual([result.outcome, result.stepsCompleted], ["idle", 1], "only build_pdf is registered here, so the job waits at chunk");
  assert.equal(NEXT_STEP_AFTER_BUILD_PDF, "chunk");
  const job = w.db.jobById(w.jobId);
  const elementRows = w.db.tables.document_elements;
  assert.deepEqual([job?.["status"], job?.["step"], job?.["attempts"], job?.["progress"]], ["queued", "chunk", 0, { pages: 18, elements: elementRows.length }]);

  const builds = w.db.tables.document_builds;
  assert.equal(builds.length, 1);
  assert.deepEqual([builds[0]["paper_version_id"], builds[0]["pdf_source_id"], builds[0]["builder_version"], builds[0]["extractor_version"], builds[0]["status"]],
    [w.versionId, w.sourceId, "doc-v1", "pdfjs-6.5.438/pt-v1", "ready"]);
  const quality = builds[0]["quality"] as { pageCount: number; warnings: string[]; stats: Record<string, number> };
  assert.deepEqual([quality.pageCount, quality.warnings, quality.stats["elements"]], [18, [], elementRows.length]);
  assert.equal(w.db.requests.filter((request) => request.path === "rpc/insert_document_build").length, 1, "one transaction");

  const pages = w.db.tables.document_pages;
  assert.deepEqual(pages.map((row) => row["page_number"]), Array.from({ length: 18 }, (_, index) => index + 1));
  const pageText = new Map(pages.map((row) => [Number(row["page_number"]), String(row["text"])]));
  assert.ok(elementRows.length > 150);
  for (const row of elementRows) {
    const spans = row["pdf_spans"] as Array<{ page: number; start: number; end: number }>;
    assert.equal(row["text"], spans.map((span) => pageText.get(span.page)?.slice(span.start, span.end)).join(""), String(row["id"]));
  }
  const expected = buildPdfStructure((await extractPdfLayer(SAMPLE)).pages);
  assert.deepEqual(elementRows.map((row) => row["id"]), expected.elements.map((element) => element.id), "stored IDs are the deterministic build's IDs");
  assert.deepEqual(logs.map((event) => [event["event"], event["created"], event["pages"]]), [["ingestion_build_stored", true, 18]]);
});

test("a rerun reuses the ready build without downloading or parsing; a leftover building build is replaced", async () => {
  const w = await stored();
  const step = createBuildPdfStep({ log: () => {} });
  const first = await step(w.context());
  const before = downloads(w.db);
  const logs: Record<string, unknown>[] = [];
  const again = await createBuildPdfStep({ log: (event) => logs.push(event) })(w.context());
  assert.deepEqual(again, first);
  assert.equal(downloads(w.db), before, "no second download");
  assert.deepEqual(logs.map((event) => event["event"]), ["ingestion_build_reused"]);
  assert.equal(w.db.tables.document_builds.length, 1);

  const found = await findDocumentBuild(w.db.client, w.versionId, PDF_BUILDER_VERSION, w.sourceId);
  assert.equal(found?.status, "ready");
  const oldId = found?.buildId;
  w.db.tables.document_builds[0]["status"] = "building";
  await step(w.context());
  assert.equal(w.db.tables.document_builds.length, 1);
  assert.notEqual(w.db.tables.document_builds[0]["id"], oldId, "the building build was replaced");
  assert.equal(w.db.tables.document_builds[0]["status"], "ready");
  assert.ok(w.db.tables.document_pages.every((row) => row["build_id"] !== oldId), "its pages went with it");
});

test("bad PDFs fail cleanly with PDF_UNPARSEABLE, NO_TEXT or LIMIT_EXCEEDED, and no build is stored", async () => {
  const cases: Array<[Uint8Array<ArrayBuffer>, Parameters<typeof createBuildPdfStep>[0], string]> = [
    [fakePdfBytes(`${ARXIV_ID}v1`), {}, "PDF_UNPARSEABLE"],
    [encryptedPdf(), {}, "PDF_UNPARSEABLE"],
    [SAMPLE.slice(0, 50_000), {}, "PDF_UNPARSEABLE"],
    [textPdf([[], []]), {}, "NO_TEXT"],
    [SAMPLE, { limits: { maxPages: 17 } }, "LIMIT_EXCEEDED"],
    [SAMPLE, { limits: { maxElements: 10 } }, "LIMIT_EXCEEDED"],
    [SAMPLE, { limits: { maxBytes: SAMPLE.byteLength - 1 } }, "LIMIT_EXCEEDED"],
  ];
  for (const [pdf, dependencies, code] of cases) {
    const w = await stored(pdf);
    const logs: Record<string, unknown>[] = [];
    await stepRejects(createBuildPdfStep({ ...dependencies, log: (event) => logs.push(event) })(w.context()), "failed", code);
    assert.equal(w.db.tables.document_builds.length, 0, code);
    assert.deepEqual(logs.map((event) => [event["event"], event["code"]]), [["ingestion_build_failed", code]]);
  }
  const w = await stored(encryptedPdf());
  const result = await runSteps(w.db.client, w.jobId, { build_pdf: createBuildPdfStep({ log: () => {} }) }, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "failed");
  const job = w.db.jobById(w.jobId);
  assert.deepEqual([job?.["status"], job?.["last_error_code"]], ["failed", "PDF_UNPARSEABLE"]);
  assert.match(jobErrorFor({ status: "failed", lastErrorCode: "PDF_UNPARSEABLE" })?.error ?? "", /could not be read/);
  assert.match(jobErrorFor({ status: "failed", lastErrorCode: "LIMIT_EXCEEDED" })?.error ?? "", /larger than/);
  assert.match(jobErrorFor({ status: "failed", lastErrorCode: "NO_TEXT" })?.error ?? "", /no selectable text/);
});

test("stored bytes are checked against the row: a changed object is dead, a missing one too; outages retry", async () => {
  const changed = await stored();
  changed.db.objects.set(changed.objectKey, { bytes: textPdf([bodyLines(["Different bytes"])]), contentType: "application/pdf" });
  await stepRejects(createBuildPdfStep({ log: () => {} })(changed.context()), "dead", "SOURCE_HASH_MISMATCH");

  const missing = await stored();
  missing.db.objects.delete(missing.objectKey);
  await stepRejects(createBuildPdfStep({ log: () => {} })(missing.context()), "dead", "SOURCE_OBJECT_MISSING");

  const outage = await stored();
  outage.db.storageFault.status = 503;
  outage.db.storageFault.remaining = 1;
  await stepRejects(createBuildPdfStep({ log: () => {} })(outage.context()), "retry", "STEP_ERROR");
  assert.deepEqual(await createBuildPdfStep({ log: () => {} })(outage.context()), { nextStep: "chunk", progress: { pages: 18, elements: outage.db.tables.document_elements.length } });

  const database = await stored();
  database.db.buildFault.remaining = 1;
  await stepRejects(createBuildPdfStep({ log: () => {} })(database.context()), "retry", "STEP_ERROR");
  assert.equal(database.db.tables.document_builds.length, 0);
  await createBuildPdfStep({ log: () => {} })(database.context());
  assert.equal(database.db.tables.document_builds.length, 1, "the retry stores the build");
});

test("too little invocation time is retried; a missing version is dead; a missing PDF row goes back to download_pdf", async () => {
  const w = await stored();
  await stepRejects(createBuildPdfStep({ log: () => {} })(w.context({ deadline: Date.now() + 5_000 })), "retry", "STEP_TIMEOUT");
  assert.equal(w.db.tables.document_builds.length, 0);
  const job = ingestionJobFromRow(w.db.jobById(w.jobId));
  await stepRejects(createBuildPdfStep({ log: () => {} })(w.context({ job: { ...job, paperVersionId: null } })), "dead", "VERSION_MISSING");
  w.db.tables.source_files.length = 0;
  assert.deepEqual(await createBuildPdfStep({ log: () => {} })(w.context()), { nextStep: "download_pdf" });
});

test("storeDocumentBuild validates the content before any request", async () => {
  const w = await stored();
  const layer = await extractPdfLayer(textPdf([bodyLines(["Only line"])]));
  const pages: DocumentPage[] = layer.pages.map(({ page, viewBox, rotation, text, lineBoxes }) => ({ page, viewBox, rotation, text, lineBoxes }));
  const { elements } = buildPdfStructure(layer.pages);
  const header = { paperVersionId: w.versionId, pdfSourceId: w.sourceId, builderVersion: PDF_BUILDER_VERSION, extractorVersion: layer.extractorVersion, quality: { pageCount: 1, warnings: [] } };
  const requestsBefore = w.db.requests.length;
  const pastText = [{ ...elements[0], pdfSpans: [{ page: 1, start: 0, end: pages[0].text.length + 1 }] }];
  await assert.rejects(storeDocumentBuild(w.db.client, { ...header, pages, elements: pastText, relations: [] }), /outside its page text/);
  await assert.rejects(storeDocumentBuild(w.db.client, { ...header, pages, elements: [{ ...elements[0], id: "el_000007" }], relations: [] }), /encode the ordinal/);
  await assert.rejects(storeDocumentBuild(w.db.client, { ...header, quality: { pageCount: 2, warnings: [] }, pages, elements, relations: [] }), RangeError);
  await assert.rejects(storeDocumentBuild(w.db.client, { ...header, extractorVersion: "pdfjs-6/pt", pages, elements, relations: [] }));
  assert.equal(w.db.requests.length, requestsBefore, "nothing was sent");
  assert.ok(DocumentContentSchema.safeParse({ pages, elements, relations: [] }).success);
  assert.deepEqual(await storeDocumentBuild(w.db.client, { ...header, pages, elements, relations: [] }).then((build) => [build.status, build.created]), ["ready", true]);
  assert.deepEqual(await storeDocumentBuild(w.db.client, { ...header, pages, elements, relations: [] }).then((build) => [build.status, build.created]), ["ready", false]);
});

test("the whole Phase 1 pipeline so far: submit, resolve, download, store, build_pdf, then wait at chunk", async () => {
  const db = fakeResearchDb();
  const arxiv = fakeArxiv({ [ARXIV_ID]: { latest: 1, pdf: { 1: SAMPLE }, html: { 1: null } } });
  const passGate = () => async <T,>(operation: () => Promise<T>) => operation();
  const dependencies = { fetch: arxiv.fetch, sleep: noWait, gate: passGate, log: () => {} };
  const handlers = {
    resolve: createResolveStep({ fetch: arxiv.fetch, sleep: noWait, gate: passGate }),
    download_pdf: createDownloadPdfStep(dependencies), download_html: createDownloadHtmlStep(dependencies), store: createStoreStep(),
    build_pdf: createBuildPdfStep({ log: () => {} }),
  };
  const submitted = await submitPaper(db.client, userA, { input: ARXIV_ID });
  const jobId = submitted.runJobId ?? "";
  const result = await runSteps(db.client, jobId, handlers, { deadline: Date.now() + 300_000 });
  assert.deepEqual([result.outcome, result.stepsCompleted], ["idle", 5]);
  const status = await getIngestionStatus(db.client, userA, jobId);
  assert.deepEqual([status.body.status, status.body.step, status.body.readable, status.body.askable], ["queued", "chunk", true, false]);
  assert.deepEqual(status.body.progress, { pdfStored: true, pages: 18, elements: db.tables.document_elements.length });
});
