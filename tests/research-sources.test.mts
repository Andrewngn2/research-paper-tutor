/**
 * T0045 (ported to PostgreSQL and the local file store in T0138): the source steps (download_pdf, download_html,
 * store) and license-based PDF delivery, on real tables (PGlite) and a real file store in a temporary folder, with
 * only arXiv faked.
 */
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import test from "node:test";
import type { Db } from "../src/lib/db.ts";
import { FileTooLargeError, type FileStore, type PutOptions } from "../src/lib/file-store.ts";
import { ARXIV_GATE_PAUSE_MS, type RequestGate } from "../src/lib/ingestion/arxiv-fetch.ts";
import { ingestionJobFromRow, runSteps, IngestionStepError, type IngestionJob, type StepContext, type StepHandlers } from "../src/lib/ingestion/jobs.ts";
import { createResolveStep } from "../src/lib/ingestion/resolve.ts";
import {
  HTML_REQUEST_TIMEOUT_MS, MAX_HTML_BYTES, MAX_PDF_BYTES, PAPER_SOURCES_BUCKET, PDF_REQUEST_TIMEOUT_MS, arxivHtmlUrl, arxivPdfDownloadUrl,
  createDownloadHtmlStep, createDownloadPdfStep, createStoreStep, htmlConversionProblem, putSourceObject, sha256Hex, sourceFileKey,
  sourceStoragePath, startsWithPdfMagic, storeSource, type SourceStepDependencies,
} from "../src/lib/ingestion/sources.ts";
import { ApiErrorSchema, PaperPdfDeliverySchema } from "../src/lib/research/contracts.ts";
import {
  PDF_DELIVERY_HEADERS, allowsStoredDelivery, arxivPdfViewUrl, classifyLicense, getPaperPdfDelivery, readStoredPaperPdf, storedPdfPath,
  storedPdfResponse,
} from "../src/lib/research/pdf-delivery.ts";
import { getIngestionStatus, jobErrorFor, researchErrorResult, researchJson, submitPaper } from "../src/lib/research/submission.ts";
import { DEFAULT_LICENSE, fakeArxiv, fakePdfBytes, latexmlHtmlFor, type FakeArxivPaper } from "./research-arxiv-fake.mts";
import { LOCAL_USER_ID, select, seedUser, spyDb, testDb, testFileStore } from "./test-db.mts";

const userA = LOCAL_USER_ID;
const userB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CC_BY = "http://creativecommons.org/licenses/by/4.0/";
const ID = "2401.12345";
const noWait = async () => {};

type TestContext = { after: (fn: () => Promise<void>) => void };
type Row = Record<string, unknown>;

/** A gate that counts requests and lets the fake fetch prove every arXiv request ran inside it. */
function countingGate() {
  const state = { opened: 0, inside: false };
  const gate: RequestGate = async (operation) => {
    state.opened += 1;
    state.inside = true;
    try { return await operation(); } finally { state.inside = false; }
  };
  return { state, gate: () => gate };
}

type FileCall = { method: "put" | "get" | "exists" | "remove"; key: string; options?: PutOptions };
/** Fails the next `remaining` calls of `method` with `error`. */
type FileFault = { method: FileCall["method"] | null; error: Error; remaining: number };

/** The file store with every call recorded, and a fault that can fail chosen calls (a disk or permission problem). */
function recordingFiles(files: FileStore) {
  const calls: FileCall[] = [];
  const fault: FileFault = { method: null, error: new Error("Test file-store fault."), remaining: 0 };
  const check = (method: FileCall["method"]) => {
    if (fault.method === method && fault.remaining > 0) {
      fault.remaining -= 1;
      throw fault.error;
    }
  };
  const store: FileStore = {
    async put(key, bytes, options) { calls.push({ method: "put", key, options }); check("put"); return files.put(key, bytes, options); },
    async get(key) { calls.push({ method: "get", key }); check("get"); return files.get(key); },
    async exists(key) { calls.push({ method: "exists", key }); check("exists"); return files.exists(key); },
    async remove(keys) { for (const key of keys) calls.push({ method: "remove", key }); check("remove"); return files.remove(keys); },
  };
  return { store, calls, fault };
}

/** Every stored file's key (`<area>/<path>`), sorted; the store's temporary files are never left behind. */
async function storedKeys(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => relative(root, join(entry.parentPath, entry.name))).sort();
}

type WorldOptions = { papers?: Record<string, FakeArxivPaper>; fetch?: (base: typeof fetch) => typeof fetch };

/** A migrated database, a file store, a fake arXiv, and the shipped pipeline with only the network faked. */
async function world(t: TestContext, options: WorldOptions = {}) {
  const database = await testDb();
  t.after(database.close);
  const { db, pg } = database;
  await seedUser(pg, userB);
  const { files: baseFiles, root } = await testFileStore(t);
  const files = recordingFiles(baseFiles);
  const arxiv = fakeArxiv(options.papers ?? { [ID]: { latest: 2, licenses: { 2: CC_BY } } });
  const counting = countingGate();
  const gated: typeof fetch = async (input, init) => {
    assert.ok(counting.state.inside, `ungated arXiv request ${String(input)}`);
    return arxiv.fetch(input, init);
  };
  const logs: Row[] = [];
  const dependencies: SourceStepDependencies = {
    fetch: options.fetch ? options.fetch(gated) : gated, sleep: noWait, gate: counting.gate, log: (event) => logs.push(event), files: files.store,
  };
  const handlers: StepHandlers = {
    resolve: createResolveStep({ fetch: gated, sleep: noWait, gate: counting.gate }),
    download_pdf: createDownloadPdfStep(dependencies),
    download_html: createDownloadHtmlStep(dependencies),
    store: createStoreStep({ files: files.store }),
  };
  const run = (jobId: string) => runSteps(db, jobId, handlers, { deadline: Date.now() + 300_000 });
  const submit = (userId: string, input: string) => submitPaper(db, userId, { input });
  const jobById = async (jobId: string | null): Promise<Row> => {
    const [row] = await select(pg, "select * from public.ingestion_jobs where id = $1", [jobId]);
    assert.ok(row, `job ${jobId}`);
    return row;
  };
  /** Runs one handler directly, as a worker that holds the lease would. */
  const context = async (jobId: string | null, overrides: Partial<IngestionJob> = {}, on: Db = db): Promise<StepContext> => {
    const rows = await db.rows("select * from public.ingestion_jobs where id = $1", [jobId]);
    assert.equal(rows.error, null);
    return {
      db: on, job: { ...ingestionJobFromRow(rows.data?.[0]), attempts: 1, ...overrides },
      leaseToken: "77777777-7777-4777-8777-777777777777", deadline: Date.now() + 300_000,
    };
  };
  const sourceRows = async (kind?: "pdf" | "html") => select(
    pg, "select * from public.source_files where ($1::text is null or kind = $1) order by kind desc, fetched_url", [kind ?? null],
  );
  return { db, pg, root, files, arxiv, run, submit, handlers, dependencies, logs, gate: counting.state, context, jobById, sourceRows };
}
type World = Awaited<ReturnType<typeof world>>;

/** Submits and runs only `resolve`, leaving the job at download_pdf. */
async function resolved(w: World, userId = userA, input = ID) {
  const submitted = await w.submit(userId, input);
  const jobId = submitted.runJobId;
  assert.ok(jobId);
  const result = await runSteps(w.db, jobId, { resolve: w.handlers.resolve }, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "idle");
  const job = await w.jobById(jobId);
  assert.equal(job["step"], "download_pdf");
  return { jobId, paperVersionId: String(job["paper_version_id"]) };
}

async function stepRejects(promise: Promise<unknown> | undefined, outcome: string, code: string) {
  assert.ok(promise, "the step exists");
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof IngestionStepError, String(error));
    assert.deepEqual([error.failure.outcome, error.failure.code], [outcome, code]);
    return true;
  });
}

const sourceKey = (bytes: Uint8Array, kind: "pdf" | "html") => sourceFileKey(sourceStoragePath(sha256Hex(bytes), kind));

// ---------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------

test("download URLs are canonical (no redirect needed) and storage paths are content-addressed", () => {
  assert.equal(arxivPdfDownloadUrl(ID, 2), "https://export.arxiv.org/pdf/2401.12345v2");
  assert.equal(arxivPdfDownloadUrl("hep-th/9901001", 1), "https://export.arxiv.org/pdf/hep-th/9901001v1");
  assert.equal(arxivHtmlUrl(ID, 2), "https://arxiv.org/html/2401.12345v2");
  assert.equal(arxivPdfViewUrl(ID, 3), "https://arxiv.org/pdf/2401.12345v3");
  for (const bad of [() => arxivPdfDownloadUrl("../../etc", 1), () => arxivHtmlUrl(ID, 0), () => arxivPdfViewUrl("2401.12345v1", 1)]) assert.throws(bad);
  const hash = sha256Hex(new TextEncoder().encode("abc"));
  assert.equal(hash, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(sourceStoragePath(hash, "pdf"), `sha256/ba/${hash}.pdf`);
  assert.equal(sourceStoragePath(hash, "html"), `sha256/ba/${hash}.html`);
  assert.equal(sourceFileKey(sourceStoragePath(hash, "pdf")), `${PAPER_SOURCES_BUCKET}/sha256/ba/${hash}.pdf`);
  assert.equal(PAPER_SOURCES_BUCKET, "paper-sources");
  assert.throws(() => sourceStoragePath("ABC", "pdf"));
  assert.equal(MAX_PDF_BYTES, 50 * 1024 * 1024);
  assert.equal(MAX_HTML_BYTES, 15 * 1024 * 1024);
  assert.ok(PDF_REQUEST_TIMEOUT_MS <= 60_000 && HTML_REQUEST_TIMEOUT_MS <= 30_000);
});

test("the PDF magic check and the LaTeXML check", () => {
  assert.equal(startsWithPdfMagic(new TextEncoder().encode("%PDF-1.7\n")), true);
  for (const text of ["", "%PDF", "<html>%PDF-", " %PDF-1.4", "%pdf-1.4"]) assert.equal(startsWithPdfMagic(new TextEncoder().encode(text)), false, text);
  const encode = (text: string) => new TextEncoder().encode(text);
  assert.equal(htmlConversionProblem(encode(latexmlHtmlFor("2401.12345v1"))), null);
  assert.equal(htmlConversionProblem(encode("<html><body>No HTML for this paper</body></html>")), "not_latexml");
  assert.equal(htmlConversionProblem(encode(latexmlHtmlFor("x", "<div class=\"ltx_ERROR\">Conversion to HTML had a Fatal error and exited abruptly.</div>"))), "conversion_failed");
});

test("stored sources never overwrite, are capped at 50 MiB (the old bucket's limit), and an existing object counts as stored", async (t) => {
  const { files } = await testFileStore(t);
  const bytes = fakePdfBytes("2401.12345v1");
  const path = sourceStoragePath(sha256Hex(bytes), "pdf");
  assert.equal(await putSourceObject(files, path, bytes, "pdf"), "uploaded");
  assert.equal(await putSourceObject(files, path, new TextEncoder().encode("%PDF-other"), "pdf"), "existed");
  assert.deepEqual(await files.get(sourceFileKey(path)), bytes, "the first object is kept");

  const tooLarge = new Uint8Array(MAX_PDF_BYTES + 1);
  tooLarge.set(new TextEncoder().encode("%PDF-1.7"));
  const largePath = sourceStoragePath(sha256Hex(tooLarge), "pdf");
  await assert.rejects(putSourceObject(files, largePath, tooLarge, "pdf"), FileTooLargeError);
  assert.equal(await files.exists(sourceFileKey(largePath)), false);
});

test("storeSource writes the object before the row; the first stored row wins", async (t) => {
  const w = await world(t);
  const { paperVersionId } = await resolved(w);
  const first = fakePdfBytes("first");
  const stored = await storeSource(w.db, w.files.store, paperVersionId, "pdf", first, "https://export.arxiv.org/pdf/2401.12345v2");
  assert.deepEqual([stored.object, stored.sha256, stored.byteSize], ["uploaded", sha256Hex(first), first.byteLength]);
  const again = await storeSource(w.db, w.files.store, paperVersionId, "pdf", fakePdfBytes("second"), "https://export.arxiv.org/pdf/2401.12345v2");
  assert.equal(again.sha256, sha256Hex(first), "the earlier row is reported");
  assert.equal((await w.sourceRows("pdf")).length, 1);
  assert.deepEqual(w.files.calls.filter((call) => call.method === "put").map((call) => call.options), [
    { maxBytes: MAX_PDF_BYTES }, { maxBytes: MAX_PDF_BYTES },
  ], "never with overwrite");
});

// ---------------------------------------------------------------------------------------------------------------
// The pipeline
// ---------------------------------------------------------------------------------------------------------------

test("a submitted paper is resolved, its PDF and HTML are stored by hash, and the job waits at build_pdf", async (t) => {
  const w = await world(t);
  const submitted = await w.submit(userA, ID);
  const jobId = submitted.runJobId ?? "";
  const result = await w.run(jobId);
  assert.deepEqual([result.outcome, result.stepsCompleted], ["idle", 4], "resolve, download_pdf, download_html, store; build_pdf has no handler here");
  const job = await w.jobById(jobId);
  assert.deepEqual([job["status"], job["step"], job["attempts"], job["progress"]], ["queued", "build_pdf", 0, { pdfStored: true }]);

  const pdf = fakePdfBytes(`${ID}v2`);
  const html = new TextEncoder().encode(latexmlHtmlFor(`${ID}v2`));
  const pdfPath = sourceStoragePath(sha256Hex(pdf), "pdf");
  const htmlPath = sourceStoragePath(sha256Hex(html), "html");
  assert.deepEqual(await storedKeys(w.root), [sourceFileKey(htmlPath), sourceFileKey(pdfPath)].sort());
  assert.deepEqual(await w.files.store.get(sourceFileKey(pdfPath)), pdf);
  assert.deepEqual(await w.files.store.get(sourceFileKey(htmlPath)), html);
  const versionId = String(job["paper_version_id"]);
  assert.deepEqual((await w.sourceRows()).map((row) => [row["paper_version_id"], row["kind"], row["sha256"], row["byte_size"], row["storage_path"], row["fetched_url"]]), [
    [versionId, "pdf", sha256Hex(pdf), pdf.byteLength, pdfPath, "https://export.arxiv.org/pdf/2401.12345v2"],
    [versionId, "html", sha256Hex(html), html.byteLength, htmlPath, "https://arxiv.org/html/2401.12345v2"],
  ]);
  for (const call of w.files.calls.filter((entry) => entry.method === "put")) assert.equal(call.options?.overwrite, undefined, "writes never overwrite");

  assert.deepEqual(w.arxiv.calls, [
    "https://export.arxiv.org/api/query?id_list=2401.12345",
    "https://export.arxiv.org/abs/2401.12345v2",
    "https://export.arxiv.org/pdf/2401.12345v2",
    "https://arxiv.org/html/2401.12345v2",
  ]);
  assert.equal(w.gate.opened, 4, "every arXiv request passed the gate");

  const status = await getIngestionStatus(w.db, userA, jobId);
  assert.deepEqual([status.body.step, status.body.readable, status.body.askable, status.body.progress], ["build_pdf", true, false, { pdfStored: true }]);
  assert.deepEqual(w.logs.map((event) => [event["event"], event["kind"], event["object"]]), [
    ["ingestion_source_stored", "pdf", "uploaded"], ["ingestion_source_stored", "html", "uploaded"],
  ]);
});

test("readable becomes true once the PDF is stored, before the job reaches build_pdf", async (t) => {
  const w = await world(t);
  const { jobId } = await resolved(w);
  assert.equal((await getIngestionStatus(w.db, userA, jobId)).body.readable, false);
  assert.deepEqual(await w.handlers.download_pdf?.(await w.context(jobId)), { nextStep: "download_html" });
  assert.equal((await getIngestionStatus(w.db, userA, jobId)).body.readable, true);
});

test("a second user reuses the stored version: no download, no write, the same rows and objects", async (t) => {
  const w = await world(t);
  const first = await w.submit(userA, ID);
  await w.run(first.runJobId ?? "");
  const calls = w.arxiv.calls.length;
  const fileCalls = w.files.calls.length;

  const second = await w.submit(userB, `${ID}v2`);
  assert.equal(second.status, 202);
  assert.equal(second.body.job?.id, first.runJobId, "joins the same active job, which waits at build_pdf");
  assert.equal(second.body.paperVersion?.readable, true);
  assert.equal(w.arxiv.calls.length, calls);
  assert.equal(w.files.calls.length, fileCalls);
  assert.equal((await w.sourceRows()).length, 2);
  assert.equal((await storedKeys(w.root)).length, 2);
});

test("a new job for an already stored version skips both downloads and only re-checks the stored PDF", async (t) => {
  const w = await world(t);
  const first = await w.submit(userA, ID);
  await w.run(first.runJobId ?? "");
  // For example a later build failure ended the first job.
  await w.pg.query("update public.ingestion_jobs set status = 'failed', lease_token = null, lease_expires_at = null where id = $1", [first.runJobId]);
  const calls = w.arxiv.calls.length;
  const fileCalls = w.files.calls.length;

  const again = await w.submit(userB, `${ID}v2`);
  assert.notEqual(again.runJobId, first.runJobId);
  assert.equal(again.body.job?.step, "download_pdf", "a known pending version starts at download_pdf (T0044)");
  const result = await w.run(again.runJobId ?? "");
  assert.deepEqual([result.outcome, result.stepsCompleted, (await w.jobById(again.runJobId ?? ""))["step"]], ["idle", 3, "build_pdf"]);
  assert.equal(w.arxiv.calls.length, calls, "no arXiv request");
  assert.deepEqual(w.files.calls.slice(fileCalls).map((call) => call.method), ["exists"]);
  assert.equal((await w.sourceRows()).length, 2);
});

test("two versions with identical PDF bytes share one stored object", async (t) => {
  const shared = fakePdfBytes("same bytes");
  const w = await world(t, { papers: { [ID]: { latest: 2, pdf: { 1: shared, 2: shared }, html: { 1: null, 2: null } } } });
  for (const input of [`${ID}v1`, `${ID}v2`]) {
    const submitted = await w.submit(userA, input);
    await w.run(submitted.runJobId ?? "");
  }
  const rows = await w.sourceRows("pdf");
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0]["paper_version_id"], rows[1]["paper_version_id"]);
  assert.equal(rows[0]["storage_path"], rows[1]["storage_path"]);
  assert.deepEqual(await storedKeys(w.root), [sourceKey(shared, "pdf")], "one object per hash");
  assert.deepEqual(w.logs.filter((event) => event["kind"] === "pdf").map((event) => event["object"]), ["uploaded", "existed"]);
});

test("a duplicate run after a lost lease is harmless: an existing object counts as success and the first row wins", async (t) => {
  const w = await world(t);
  const { jobId, paperVersionId } = await resolved(w);
  const step = w.handlers.download_pdf;
  assert.ok(step);

  // Worker 1 stores the object and the row, then loses its lease before completing. Worker 2 finds the row and skips.
  await step(await w.context(jobId));
  const calls = w.arxiv.calls.length;
  assert.deepEqual(await step(await w.context(jobId, { attempts: 2 })), { nextStep: "download_html" });
  assert.equal(w.arxiv.calls.length, calls, "the second run makes no request");

  // Worker 1 crashed after the write but before the row: the rerun downloads again, the write finds the object.
  await w.pg.query("delete from public.source_files");
  assert.deepEqual(await step(await w.context(jobId, { attempts: 3 })), { nextStep: "download_html" });
  assert.equal((await storedKeys(w.root)).length, 1);
  const rows = await w.sourceRows("pdf");
  assert.deepEqual(rows.map((row) => row["paper_version_id"]), [paperVersionId]);
  assert.deepEqual(w.logs.map((event) => event["object"]), ["uploaded", "existed"]);

  // Two concurrent runs that both download: one row survives, both report success.
  await w.pg.query("delete from public.source_files");
  const results = await Promise.all([step(await w.context(jobId)), step(await w.context(jobId))]);
  assert.deepEqual(results, [{ nextStep: "download_html" }, { nextStep: "download_html" }]);
  assert.equal((await w.sourceRows("pdf")).length, 1);
  assert.equal((await storedKeys(w.root)).length, 1);
});

// ---------------------------------------------------------------------------------------------------------------
// HTML is non-fatal
// ---------------------------------------------------------------------------------------------------------------

test("HTML absence is non-fatal: 404, a non-LaTeXML page, a failed conversion and an oversized page all continue", async (t) => {
  const cases: [string | null, string][] = [
    [null, "not_found"],
    ["<html><body>Sorry, no HTML</body></html>", "not_latexml"],
    [latexmlHtmlFor("x", "<div>Conversion to HTML had a Fatal error and exited abruptly.</div>"), "conversion_failed"],
    [latexmlHtmlFor("x", "y".repeat(MAX_HTML_BYTES)), "too_large"],
  ];
  for (const [html, reason] of cases) {
    const w = await world(t, { papers: { [ID]: { latest: 1, html: { 1: html } } } });
    const submitted = await w.submit(userA, ID);
    const result = await w.run(submitted.runJobId ?? "");
    const job = await w.jobById(submitted.runJobId);
    assert.deepEqual([result.outcome, job["status"], job["step"], job["last_error_code"]], ["idle", "queued", "build_pdf", null], reason);
    assert.equal((await w.sourceRows("html")).length, 0, reason);
    assert.equal((await w.sourceRows("pdf")).length, 1, reason);
    assert.deepEqual(await storedKeys(w.root), [sourceKey(fakePdfBytes(`${ID}v1`), "pdf")], `${reason}: only the PDF is stored`);
    assert.deepEqual(w.logs.filter((event) => event["event"] === "ingestion_html_unavailable").map((event) => event["reason"]), [reason]);
  }
});

test("transient HTML failures retry, and on the last attempt the job continues without HTML", async (t) => {
  const w = await world(t, { fetch: (base) => async (input, init) => (String(input).includes("/html/") ? new Response("", { status: 503 }) : base(input, init)) });
  const { jobId } = await resolved(w);
  const pdf = w.handlers.download_pdf;
  const html = w.handlers.download_html;
  assert.ok(pdf && html);
  await pdf(await w.context(jobId));
  await stepRejects(html(await w.context(jobId, { attempts: 1, maxAttempts: 5 })), "retry", "ARXIV_UNAVAILABLE");
  assert.deepEqual(await html(await w.context(jobId, { attempts: 5, maxAttempts: 5 })), { nextStep: "store" });
  assert.deepEqual(w.logs.at(-1), { event: "ingestion_html_unavailable", jobId, reason: "gave_up" });
  assert.equal((await w.sourceRows("html")).length, 0);

  const limited = await world(t, { fetch: (base) => async (input, init) => (String(input).includes("/html/") ? new Response("", { status: 429, headers: { "Retry-After": "120" } }) : base(input, init)) });
  const second = await resolved(limited);
  const step = limited.handlers.download_html;
  assert.ok(step);
  await assert.rejects(step(await limited.context(second.jobId)), (error: unknown) => {
    assert.ok(error instanceof IngestionStepError);
    assert.equal(error.failure.code, "ARXIV_RATE_LIMITED");
    assert.ok(Date.parse(error.failure.retryAt ?? "") >= Date.now() + 110_000, "waits for Retry-After");
    return true;
  });
});

// ---------------------------------------------------------------------------------------------------------------
// PDF limits and failures
// ---------------------------------------------------------------------------------------------------------------

test("a response that is not a PDF fails the job with NOT_A_PDF and stores nothing", async (t) => {
  const w = await world(t, { papers: { [ID]: { latest: 1, pdf: { 1: new TextEncoder().encode("<!DOCTYPE html><p>Please wait</p>") } } } });
  const submitted = await w.submit(userA, ID);
  const result = await w.run(submitted.runJobId ?? "");
  const job = await w.jobById(submitted.runJobId);
  assert.deepEqual([result.outcome, job["status"], job["step"], job["last_error_code"]], ["failed", "failed", "download_pdf", "NOT_A_PDF"]);
  assert.deepEqual(await storedKeys(w.root), []);
  assert.equal((await w.sourceRows()).length, 0);
  const status = await getIngestionStatus(w.db, userA, submitted.runJobId ?? "");
  assert.deepEqual([status.body.readable, status.body.error?.code], [false, "NOT_A_PDF"]);
  ApiErrorSchema.parse(jobErrorFor({ status: "failed", lastErrorCode: "NOT_A_PDF" }));
});

test("PDFs over 50 MB fail with PDF_TOO_LARGE, whether announced by Content-Length or streamed", async (t) => {
  const declared = await world(t, {
    fetch: (base) => async (input, init) => (String(input).includes("/pdf/")
      ? new Response("%PDF-1.7", { headers: { "content-length": String(MAX_PDF_BYTES + 1) } })
      : base(input, init)),
  });
  const first = await resolved(declared);
  await stepRejects(declared.handlers.download_pdf?.(await declared.context(first.jobId)), "failed", "PDF_TOO_LARGE");

  const chunk = new Uint8Array(1024 * 1024).fill(0x20);
  chunk.set(new TextEncoder().encode("%PDF-1.7"));
  let sent = 0;
  const streamed = await world(t, {
    fetch: (base) => async (input, init) => {
      if (!String(input).includes("/pdf/")) return base(input, init);
      return new Response(new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent > MAX_PDF_BYTES) { controller.close(); return; }
          sent += chunk.byteLength;
          controller.enqueue(chunk);
        },
      }));
    },
  });
  const second = await resolved(streamed);
  await stepRejects(streamed.handlers.download_pdf?.(await streamed.context(second.jobId)), "failed", "PDF_TOO_LARGE");
  assert.ok(sent <= MAX_PDF_BYTES + 2 * chunk.byteLength, "the read stops at the limit");
  assert.deepEqual(await storedKeys(streamed.root), []);
});

test("PDF failures: 404 fails, 429 waits for Retry-After, 5xx and file-store errors retry, a hung request times out", async (t) => {
  const missing = await world(t, { fetch: (base) => async (input, init) => (String(input).includes("/pdf/") ? new Response("", { status: 404 }) : base(input, init)) });
  const a = await resolved(missing);
  await stepRejects(missing.handlers.download_pdf?.(await missing.context(a.jobId)), "failed", "PDF_NOT_AVAILABLE");

  const limited = await world(t, { fetch: (base) => async (input, init) => (String(input).includes("/pdf/") ? new Response("", { status: 429, headers: { "Retry-After": "600" } }) : base(input, init)) });
  const b = await resolved(limited);
  const submittedAt = Date.now();
  const result = await runSteps(limited.db, b.jobId, limited.handlers, { deadline: Date.now() + 300_000 });
  const job = await limited.jobById(b.jobId);
  assert.deepEqual([result.outcome, job["status"], job["step"], job["last_error_code"]], ["retry", "queued", "download_pdf", "ARXIV_RATE_LIMITED"]);
  assert.ok(Date.parse(String(job["next_attempt_at"])) >= submittedAt + 590_000);

  let pdfRequests = 0;
  const flaky = await world(t, { fetch: (base) => async (input, init) => {
    if (!String(input).includes("/pdf/")) return base(input, init);
    pdfRequests += 1;
    return new Response("", { status: 503 });
  } });
  const c = await resolved(flaky);
  await stepRejects(flaky.handlers.download_pdf?.(await flaky.context(c.jobId)), "retry", "ARXIV_UNAVAILABLE");
  assert.equal(pdfRequests, 3, "the downloader retries transient errors before the job backs off");
  assert.equal(flaky.gate.opened, 2 + 3, "each try is gated");

  const outage = await world(t);
  const d = await resolved(outage);
  Object.assign(outage.files.fault, { method: "put", remaining: 1 });
  await stepRejects(outage.handlers.download_pdf?.(await outage.context(d.jobId)), "retry", "STEP_ERROR");
  assert.equal((await outage.sourceRows()).length, 0, "no row without its object");
  assert.deepEqual(await outage.handlers.download_pdf?.(await outage.context(d.jobId)), { nextStep: "download_html" });

  const hung = await world(t, { fetch: (base) => async (input, init) => {
    if (!String(input).includes("/pdf/")) return base(input, init);
    return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
  } });
  const e = await resolved(hung);
  const started = Date.now();
  // A deadline 11 s away leaves the step its 1 s minimum before the invocation's margin.
  await stepRejects(hung.handlers.download_pdf?.({ ...(await hung.context(e.jobId)), deadline: Date.now() + 11_000 }), "retry", "STEP_TIMEOUT");
  assert.ok(Date.now() - started < 5_000);
});

test("downloads use the global arXiv gate by default, with its 3 s pause", async (t) => {
  const w = await world(t, { papers: { [ID]: { latest: 1 } } });
  const { jobId } = await resolved(w);
  const spy = spyDb(w.db);
  const steps = {
    download_pdf: createDownloadPdfStep({ fetch: w.arxiv.fetch, sleep: noWait, log: () => {}, files: w.files.store }),
    download_html: createDownloadHtmlStep({ fetch: w.arxiv.fetch, sleep: noWait, log: () => {}, files: w.files.store }),
  };
  for (const step of [steps.download_pdf, steps.download_html]) {
    // The gate row's pause would make the next acquire wait 3 s; open it, as the pause passing would.
    await w.pg.query("update public.arxiv_request_gate set available_at = clock_timestamp()");
    await step(await w.context(jobId, {}, spy.db));
  }
  const gateCalls = spy.calls.filter((call) => call.kind === "rpc" && call.target.endsWith("_arxiv_request"));
  assert.deepEqual(gateCalls.map((call) => call.target), ["acquire_arxiv_request", "release_arxiv_request", "acquire_arxiv_request", "release_arxiv_request"]);
  assert.deepEqual(gateCalls.filter((call) => call.target === "release_arxiv_request").map((call) => !Array.isArray(call.params) && "p_pause_ms" in call.params ? call.params["p_pause_ms"] : null), [ARXIV_GATE_PAUSE_MS, ARXIV_GATE_PAUSE_MS]);
  assert.equal((await w.sourceRows()).length, 2);
  const [gate] = await select<{ token: string | null; available_at: Date }>(w.pg, "select token, available_at from public.arxiv_request_gate");
  assert.equal(gate.token, null, "released");
  assert.ok(gate.available_at.getTime() > Date.now() + 2_000, "the next request waits for the pause");
});

// ---------------------------------------------------------------------------------------------------------------
// store
// ---------------------------------------------------------------------------------------------------------------

test("store sends a job without a PDF row back to download_pdf and stops on a missing object", async (t) => {
  const w = await world(t);
  const { jobId } = await resolved(w);
  const store = w.handlers.store;
  assert.ok(store);
  assert.deepEqual(await store(await w.context(jobId)), { nextStep: "download_pdf" });
  await w.handlers.download_pdf?.(await w.context(jobId));
  assert.deepEqual(await store(await w.context(jobId)), { nextStep: "build_pdf", progress: { pdfStored: true } });
  await w.files.store.remove(await storedKeys(w.root));
  await stepRejects(store(await w.context(jobId)), "dead", "SOURCE_OBJECT_MISSING");
});

test("store retries when the file store fails, instead of calling the object missing (T0121)", async (t) => {
  const w = await world(t);
  const { jobId } = await resolved(w);
  const store = w.handlers.store;
  assert.ok(store);
  await w.handlers.download_pdf?.(await w.context(jobId));
  // Only a missing file is "missing"; any other failure (a permission or disk error) must not mark the job dead.
  Object.assign(w.files.fault, { method: "exists", remaining: 1, error: Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }) });
  await stepRejects(store(await w.context(jobId)), "retry", "STEP_ERROR");
  assert.deepEqual(await store(await w.context(jobId)), { nextStep: "build_pdf", progress: { pdfStored: true } });
});

test("source steps need a resolved version", async (t) => {
  const w = await world(t);
  const submitted = await w.submit(userA, ID);
  for (const step of [w.handlers.download_pdf, w.handlers.download_html, w.handlers.store]) {
    await stepRejects(step?.(await w.context(submitted.runJobId)), "dead", "VERSION_MISSING");
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Delivery (G1)
// ---------------------------------------------------------------------------------------------------------------

test("license classification: only CC BY, BY-SA, BY-NC*, and CC0 allow stored delivery; unknown is most restrictive", () => {
  const cases: [string | null, string, string | null, boolean][] = [
    ["http://creativecommons.org/licenses/by/4.0/", "cc-by", "CC BY 4.0", true],
    ["https://creativecommons.org/licenses/by/4.0", "cc-by", "CC BY 4.0", true],
    ["http://creativecommons.org/licenses/by-sa/4.0/", "cc-by-sa", "CC BY-SA 4.0", true],
    ["http://creativecommons.org/licenses/by-nc/4.0/", "cc-by-nc", "CC BY-NC 4.0", true],
    ["http://creativecommons.org/licenses/by-nc-sa/4.0/", "cc-by-nc-sa", "CC BY-NC-SA 4.0", true],
    ["http://creativecommons.org/licenses/by-nc-nd/4.0/", "cc-by-nc-nd", "CC BY-NC-ND 4.0", true],
    ["http://creativecommons.org/licenses/by-nc-sa/3.0/", "cc-by-nc-sa", "CC BY-NC-SA 3.0", true],
    ["http://creativecommons.org/publicdomain/zero/1.0/", "cc0", "CC0 1.0", true],
    ["http://creativecommons.org/licenses/by-nd/4.0/", "other", "CC BY-ND 4.0", false],
    ["http://creativecommons.org/licenses/by/3.0/us/", "other", null, false],
    ["http://creativecommons.org/licenses/by/4.0/legalcode", "other", null, false],
    ["http://creativecommons.org/publicdomain/mark/1.0/", "other", null, false],
    ["http://creativecommons.org.evil.test/licenses/by/4.0/", "other", null, false],
    [DEFAULT_LICENSE, "arxiv", "arXiv non-exclusive license to distribute", false],
    ["http://arxiv.org/licenses/assumed-1991-2003/", "arxiv", "arXiv assumed license (1991–2003)", false],
    [null, "unknown", null, false],
  ];
  for (const [url, kind, name, stored] of cases) {
    const license = classifyLicense(url);
    assert.deepEqual([license.kind, license.name, license.url], [kind, name, url], String(url));
    assert.equal(allowsStoredDelivery(license), stored, String(url));
  }
});

/** A stored version in userA's library with the given license. */
async function storedVersion(t: TestContext, licenseUrl: string | null) {
  const w = await world(t, { papers: { [ID]: { latest: 1, licenses: { 1: licenseUrl ?? "" } } } });
  const submitted = await w.submit(userA, ID);
  await w.run(submitted.runJobId ?? "");
  const [version] = await select(w.pg, "select id from public.paper_versions");
  // The abstract-page parser stores only recognized license URLs; set the row directly for the exact case.
  await w.pg.query("update public.paper_versions set license_url = $2 where id = $1", [version["id"], licenseUrl]);
  const [pdf] = await w.sourceRows("pdf");
  return { w, paperVersionId: String(version["id"]), pdf };
}

const errorResult = (error: unknown) => {
  const result = researchErrorResult(error);
  return [result.status, result.body.code];
};

test("a CC BY version is delivered from this app's stored-PDF route, with attribution and its hash", async (t) => {
  const { w, paperVersionId, pdf } = await storedVersion(t, CC_BY);
  const fileCalls = w.files.calls.length;
  const result = await getPaperPdfDelivery(w.db, userA, paperVersionId);
  assert.equal(result.status, 200);
  const body = PaperPdfDeliverySchema.parse(result.body);
  assert.equal(body.delivery, "stored");
  assert.equal(body.url, `/api/research/papers/${paperVersionId}/pdf/file`);
  assert.equal(body.url, storedPdfPath(paperVersionId));
  assert.equal("expiresAt" in body, false, "a same-origin route has no expiry");
  assert.deepEqual([body.sha256, body.byteSize], [pdf["sha256"], pdf["byte_size"]]);
  assert.deepEqual(body.license, { url: CC_BY, kind: "cc-by", name: "CC BY 4.0" });
  assert.deepEqual(body.attribution, {
    title: "A test & paper", authors: ["A. Scientist", "B. Researcher"], arxivId: ID, version: 1, absUrl: "https://arxiv.org/abs/2401.12345v1",
  });
  assert.equal(w.files.calls.length, fileCalls, "the metadata route reads no file");
});

test("the arXiv default license, other licenses and an unknown (null) license are delivered from arxiv.org", async (t) => {
  for (const license of [DEFAULT_LICENSE, "http://creativecommons.org/licenses/by-nd/4.0/", "https://example.org/license", null]) {
    const { w, paperVersionId, pdf } = await storedVersion(t, license);
    const result = await getPaperPdfDelivery(w.db, userA, paperVersionId);
    assert.equal(result.body.delivery, "arxiv", String(license));
    assert.equal(result.body.url, "https://arxiv.org/pdf/2401.12345v1");
    assert.equal(result.body.sha256, pdf["sha256"], "the viewer still compares the bytes it loads");
    assert.equal(result.body.license.url, license);
  }
});

test("delivery checks the library first: another user's version and malformed IDs are 404 before anything is read", async (t) => {
  const { w, paperVersionId } = await storedVersion(t, CC_BY);
  const spy = spyDb(w.db);
  const fileCalls = w.files.calls.length;
  await assert.rejects(getPaperPdfDelivery(spy.db, userB, paperVersionId), (error: unknown) => {
    assert.deepEqual(errorResult(error), [404, "PAPER_VERSION_NOT_FOUND"]);
    return true;
  });
  await assert.rejects(readStoredPaperPdf(spy.db, w.files.store, userB, paperVersionId), (error: unknown) => {
    assert.deepEqual(errorResult(error), [404, "PAPER_VERSION_NOT_FOUND"]);
    return true;
  });
  assert.deepEqual(spy.calls.map((call) => call.target), ["authorize_paper_scope", "authorize_paper_scope"]);
  for (const bad of ["not-a-uuid", "", "../x"]) {
    await assert.rejects(getPaperPdfDelivery(spy.db, userA, bad), (error: unknown) => researchErrorResult(error).status === 404);
    await assert.rejects(readStoredPaperPdf(spy.db, w.files.store, userA, bad), (error: unknown) => researchErrorResult(error).status === 404);
  }
  assert.equal(spy.calls.length, 2);
  assert.equal(w.files.calls.length, fileCalls);
});

test("a version without a stored PDF is 409: not ready while pending, unavailable when withdrawn", async (t) => {
  const w = await world(t, { papers: { [ID]: { latest: 2, withdrawn: [2] } } });
  const { paperVersionId } = await resolved(w, userA, `${ID}v1`);
  for (const read of [getPaperPdfDelivery(w.db, userA, paperVersionId), readStoredPaperPdf(w.db, w.files.store, userA, paperVersionId)]) {
    await assert.rejects(read, (error: unknown) => {
      assert.deepEqual(errorResult(error), [409, "PDF_NOT_READY"]);
      return true;
    });
  }
  const withdrawn = await w.submit(userA, `${ID}v2`);
  await runSteps(w.db, withdrawn.runJobId ?? "", w.handlers, { deadline: Date.now() + 300_000 });
  const [version] = await select(w.pg, "select id, status from public.paper_versions where version = 2");
  assert.equal(version["status"], "unavailable");
  for (const read of [getPaperPdfDelivery(w.db, userA, String(version["id"])), readStoredPaperPdf(w.db, w.files.store, userA, String(version["id"]))]) {
    await assert.rejects(read, (error: unknown) => {
      assert.deepEqual(errorResult(error), [409, "PDF_UNAVAILABLE"]);
      return true;
    });
  }
});

test("the stored-PDF route serves the stored bytes only for licenses that allow it", async (t) => {
  const allowed = await storedVersion(t, CC_BY);
  const bytes = await readStoredPaperPdf(allowed.w.db, allowed.w.files.store, userA, allowed.paperVersionId);
  assert.deepEqual(bytes, fakePdfBytes(`${ID}v1`));
  assert.equal(sha256Hex(bytes), allowed.pdf["sha256"]);

  for (const license of [DEFAULT_LICENSE, null]) {
    const { w, paperVersionId } = await storedVersion(t, license);
    const fileCalls = w.files.calls.length;
    await assert.rejects(readStoredPaperPdf(w.db, w.files.store, userA, paperVersionId), (error: unknown) => {
      assert.deepEqual(errorResult(error), [403, "STORED_PDF_NOT_ALLOWED"], String(license));
      return true;
    });
    assert.equal(w.files.calls.length, fileCalls, "the file is not read");
  }

  // A recorded PDF missing from the file store is an internal error (503), not a 404.
  await allowed.w.files.store.remove(await storedKeys(allowed.w.root));
  await assert.rejects(readStoredPaperPdf(allowed.w.db, allowed.w.files.store, userA, allowed.paperVersionId), (error: unknown) => {
    assert.deepEqual(errorResult(error), [503, "RESEARCH_UNAVAILABLE"]);
    return true;
  });
});

test("the stored-PDF response is the bytes inline, private, never cached, no-referrer and not sniffed", async () => {
  const bytes = fakePdfBytes("2401.12345v1");
  const response = storedPdfResponse(bytes);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(response.headers.get("content-length"), String(bytes.byteLength));
  assert.equal(response.headers.get("content-disposition"), "inline");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
});

test("delivery responses are private, no-store, no-referrer, and the contract rejects inconsistent bodies", () => {
  const response = researchJson(200, {}, { ...PDF_DELIVERY_HEADERS });
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  const valid = {
    delivery: "arxiv", url: "https://arxiv.org/pdf/2401.12345v1", sha256: "a".repeat(64), byteSize: 10,
    license: { url: null, kind: "unknown", name: null },
    attribution: { title: "T", authors: ["A"], arxivId: ID, version: 1, absUrl: "https://arxiv.org/abs/2401.12345v1" },
  };
  PaperPdfDeliverySchema.parse(valid);
  const pvId = "22222222-2222-4222-8222-222222222222";
  PaperPdfDeliverySchema.parse({ ...valid, delivery: "stored", url: `/api/research/papers/${pvId}/pdf/file` });
  for (const bad of [
    { ...valid, url: "https://arxiv.org/pdf/2401.12345v2" },
    { ...valid, url: "http://arxiv.org/pdf/2401.12345v1" },
    { ...valid, url: `/api/research/papers/${pvId}/pdf/file` },
    { ...valid, expiresAt: null },
    { ...valid, delivery: "stored", url: "https://database.example/x" },
    { ...valid, delivery: "stored", url: "http://127.0.0.1:54321/storage/v1/object/sign/x?token=t" },
    { ...valid, delivery: "stored", url: "/api/research/papers/not-a-uuid/pdf/file" },
    { ...valid, delivery: "stored", url: `https://evil.example/api/research/papers/${pvId}/pdf/file` },
    { ...valid, delivery: "stored", url: `/api/research/papers/${pvId}/pdf/file?x=1` },
    { ...valid, attribution: { ...valid.attribution, absUrl: "https://arxiv.org/abs/2401.12345" } },
    { ...valid, extra: true },
  ]) assert.equal(PaperPdfDeliverySchema.safeParse(bad).success, false, JSON.stringify(bad));
});
