/**
 * T0045: the source steps (download_pdf, download_html, store) and license-based PDF delivery, run on the in-memory
 * database and Storage fakes with arXiv faked. Real Storage is not reachable from tests; see docs/verification/T0045.md.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ARXIV_GATE_PAUSE_MS, type RequestGate } from "../src/lib/ingestion/arxiv-fetch.ts";
import { ingestionJobFromRow, runSteps, IngestionStepError, type IngestionJob, type StepContext, type StepHandlers } from "../src/lib/ingestion/jobs.ts";
import { createResolveStep } from "../src/lib/ingestion/resolve.ts";
import {
  HTML_REQUEST_TIMEOUT_MS, MAX_HTML_BYTES, MAX_PDF_BYTES, PAPER_SOURCES_BUCKET, PDF_REQUEST_TIMEOUT_MS, arxivHtmlUrl, arxivPdfDownloadUrl,
  createDownloadHtmlStep, createDownloadPdfStep, createStoreStep, htmlConversionProblem, sha256Hex, sourceStoragePath, startsWithPdfMagic,
  type SourceStepDependencies,
} from "../src/lib/ingestion/sources.ts";
import { ApiErrorSchema, PaperPdfDeliverySchema } from "../src/lib/research/contracts.ts";
import {
  PDF_DELIVERY_HEADERS, PDF_SIGNED_URL_SECONDS, allowsStoredDelivery, arxivPdfViewUrl, classifyLicense, getPaperPdfDelivery,
} from "../src/lib/research/pdf-delivery.ts";
import { getIngestionStatus, jobErrorFor, researchErrorResult, researchJson, submitPaper } from "../src/lib/research/submission.ts";
import { DEFAULT_LICENSE, fakeArxiv, fakePdfBytes, fakeResearchDb, latexmlHtmlFor, type FakeArxivPaper } from "./research-fake-db.mts";

const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const userB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CC_BY = "http://creativecommons.org/licenses/by/4.0/";
const ID = "2401.12345";
const noWait = async () => {};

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

type WorldOptions = { papers?: Record<string, FakeArxivPaper>; fetch?: (base: typeof fetch) => typeof fetch };

/** A database with Storage, a fake arXiv, and the shipped pipeline with only the network faked. */
function world(options: WorldOptions = {}) {
  const db = fakeResearchDb();
  const arxiv = fakeArxiv(options.papers ?? { [ID]: { latest: 2, licenses: { 2: CC_BY } } });
  const counting = countingGate();
  const gated: typeof fetch = async (input, init) => {
    assert.ok(counting.state.inside, `ungated arXiv request ${String(input)}`);
    return arxiv.fetch(input, init);
  };
  const logs: Record<string, unknown>[] = [];
  const dependencies: SourceStepDependencies = {
    fetch: options.fetch ? options.fetch(gated) : gated, sleep: noWait, gate: counting.gate, log: (event) => logs.push(event),
  };
  const handlers: StepHandlers = {
    resolve: createResolveStep({ fetch: gated, sleep: noWait, gate: counting.gate }),
    download_pdf: createDownloadPdfStep(dependencies),
    download_html: createDownloadHtmlStep(dependencies),
    store: createStoreStep(),
  };
  const run = (jobId: string) => runSteps(db.client, jobId, handlers, { deadline: Date.now() + 300_000 });
  const submit = (userId: string, input: string) => submitPaper(db.client, userId, { input });
  /** Runs one handler directly, as a worker that holds the lease would. */
  const context = (jobId: string | null, overrides: Partial<IngestionJob> = {}): StepContext => ({
    client: db.client, job: { ...ingestionJobFromRow(db.jobById(jobId)), attempts: 1, ...overrides },
    leaseToken: "77777777-7777-4777-8777-777777777777", deadline: Date.now() + 300_000,
  });
  return { db, arxiv, run, submit, handlers, dependencies, logs, gate: counting.state, context };
}

/** Submits and runs only `resolve`, leaving the job at download_pdf. */
async function resolved(w: ReturnType<typeof world>, userId = userA, input = ID) {
  const submitted = await w.submit(userId, input);
  const jobId = submitted.runJobId;
  assert.ok(jobId);
  const result = await runSteps(w.db.client, jobId, { resolve: w.handlers.resolve }, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "idle");
  const job = w.db.jobById(jobId);
  assert.equal(job?.["step"], "download_pdf");
  return { jobId, paperVersionId: String(job?.["paper_version_id"]) };
}

async function stepRejects(promise: Promise<unknown>, outcome: string, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof IngestionStepError, String(error));
    assert.deepEqual([error.failure.outcome, error.failure.code], [outcome, code]);
    return true;
  });
}

const pdfRows = (w: ReturnType<typeof world>) => w.db.tables.source_files.filter((row) => row["kind"] === "pdf");
const htmlRows = (w: ReturnType<typeof world>) => w.db.tables.source_files.filter((row) => row["kind"] === "html");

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

// ---------------------------------------------------------------------------------------------------------------
// The pipeline
// ---------------------------------------------------------------------------------------------------------------

test("a submitted paper is resolved, its PDF and HTML are stored by hash, and the job waits at build_pdf", async () => {
  const w = world();
  const submitted = await w.submit(userA, ID);
  const jobId = submitted.runJobId ?? "";
  const result = await w.run(jobId);
  assert.deepEqual([result.outcome, result.stepsCompleted], ["idle", 4], "resolve, download_pdf, download_html, store; build_pdf has no handler yet");
  const job = w.db.jobById(jobId);
  assert.deepEqual([job?.["status"], job?.["step"], job?.["attempts"], job?.["progress"]], ["queued", "build_pdf", 0, { pdfStored: true }]);

  const pdf = fakePdfBytes(`${ID}v2`);
  const html = new TextEncoder().encode(latexmlHtmlFor(`${ID}v2`));
  const pdfPath = sourceStoragePath(sha256Hex(pdf), "pdf");
  const htmlPath = sourceStoragePath(sha256Hex(html), "html");
  assert.deepEqual([...w.db.objects.keys()].sort(), [`${PAPER_SOURCES_BUCKET}/${htmlPath}`, `${PAPER_SOURCES_BUCKET}/${pdfPath}`].sort());
  assert.deepEqual(w.db.objects.get(`${PAPER_SOURCES_BUCKET}/${pdfPath}`), { bytes: pdf, contentType: "application/pdf" });
  assert.equal(w.db.objects.get(`${PAPER_SOURCES_BUCKET}/${htmlPath}`)?.contentType, "text/html");
  const versionId = String(job?.["paper_version_id"]);
  assert.deepEqual(w.db.tables.source_files.map((row) => [row["paper_version_id"], row["kind"], row["sha256"], row["byte_size"], row["storage_path"], row["fetched_url"]]), [
    [versionId, "pdf", sha256Hex(pdf), pdf.byteLength, pdfPath, "https://export.arxiv.org/pdf/2401.12345v2"],
    [versionId, "html", sha256Hex(html), html.byteLength, htmlPath, "https://arxiv.org/html/2401.12345v2"],
  ]);
  for (const call of w.db.storageCalls.filter((entry) => entry.method === "POST")) assert.equal(call.upsert, "false", "uploads never overwrite");

  assert.deepEqual(w.arxiv.calls, [
    "https://export.arxiv.org/api/query?id_list=2401.12345",
    "https://export.arxiv.org/abs/2401.12345v2",
    "https://export.arxiv.org/pdf/2401.12345v2",
    "https://arxiv.org/html/2401.12345v2",
  ]);
  assert.equal(w.gate.opened, 4, "every arXiv request passed the gate");

  const status = await getIngestionStatus(w.db.client, userA, jobId);
  assert.deepEqual([status.body.step, status.body.readable, status.body.askable, status.body.progress], ["build_pdf", true, false, { pdfStored: true }]);
  assert.deepEqual(w.logs.map((event) => [event["event"], event["kind"], event["object"]]), [
    ["ingestion_source_stored", "pdf", "uploaded"], ["ingestion_source_stored", "html", "uploaded"],
  ]);
});

test("readable becomes true once the PDF is stored, before the job reaches build_pdf", async () => {
  const w = world();
  const { jobId } = await resolved(w);
  assert.equal((await getIngestionStatus(w.db.client, userA, jobId)).body.readable, false);
  assert.deepEqual(await w.handlers.download_pdf?.(w.context(jobId)), { nextStep: "download_html" });
  assert.equal((await getIngestionStatus(w.db.client, userA, jobId)).body.readable, true);
});

test("a second user reuses the stored version: no download, no upload, the same row and object", async () => {
  const w = world();
  const first = await w.submit(userA, ID);
  await w.run(first.runJobId ?? "");
  const calls = w.arxiv.calls.length;
  const storage = w.db.storageCalls.length;

  const second = await w.submit(userB, `${ID}v2`);
  assert.equal(second.status, 202);
  assert.equal(second.body.job?.id, first.runJobId, "joins the same active job, which waits at build_pdf");
  assert.equal(second.body.paperVersion?.readable, true);
  assert.equal(w.arxiv.calls.length, calls);
  assert.equal(w.db.storageCalls.length, storage);
  assert.equal(w.db.tables.source_files.length, 2);
  assert.equal(w.db.objects.size, 2);
});

test("a new job for an already stored version skips both downloads and only re-checks the stored PDF", async () => {
  const w = world();
  const first = await w.submit(userA, ID);
  await w.run(first.runJobId ?? "");
  const job = w.db.jobById(first.runJobId);
  Object.assign(job ?? {}, { status: "failed" }); // for example a later build failure ended the first job
  const calls = w.arxiv.calls.length;

  const again = await w.submit(userB, `${ID}v2`);
  assert.notEqual(again.runJobId, first.runJobId);
  assert.equal(again.body.job?.step, "download_pdf", "a known pending version starts at download_pdf (T0044)");
  const result = await w.run(again.runJobId ?? "");
  assert.deepEqual([result.outcome, result.stepsCompleted, w.db.jobById(again.runJobId)?.["step"]], ["idle", 3, "build_pdf"]);
  assert.equal(w.arxiv.calls.length, calls, "no arXiv request");
  assert.deepEqual(w.db.storageCalls.slice(-1).map((call) => [call.method, call.path.split("/").slice(0, 3).join("/")]), [["GET", "object/info/paper-sources"]]);
  assert.equal(w.db.tables.source_files.length, 2);
});

test("two versions with identical PDF bytes share one stored object", async () => {
  const shared = fakePdfBytes("same bytes");
  const w = world({ papers: { [ID]: { latest: 2, pdf: { 1: shared, 2: shared }, html: { 1: null, 2: null } } } });
  for (const input of [`${ID}v1`, `${ID}v2`]) {
    const submitted = await w.submit(userA, input);
    await w.run(submitted.runJobId ?? "");
  }
  const rows = pdfRows(w);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0]["paper_version_id"], rows[1]["paper_version_id"]);
  assert.equal(rows[0]["storage_path"], rows[1]["storage_path"]);
  assert.equal(w.db.objects.size, 1, "one object per hash");
  assert.deepEqual(w.logs.filter((event) => event["kind"] === "pdf").map((event) => event["object"]), ["uploaded", "existed"]);
});

test("a duplicate run after a lost lease is harmless: an existing object counts as success and the first row wins", async () => {
  const w = world();
  const { jobId, paperVersionId } = await resolved(w);
  const step = w.handlers.download_pdf;
  assert.ok(step);

  // Worker 1 uploads and records the row, then loses its lease before completing. Worker 2 finds the row and skips.
  await step(w.context(jobId));
  const calls = w.arxiv.calls.length;
  assert.deepEqual(await step(w.context(jobId, { attempts: 2 })), { nextStep: "download_html" });
  assert.equal(w.arxiv.calls.length, calls, "the second run makes no request");

  // Worker 1 crashed after the upload but before the row: the rerun downloads again, the upload finds the object.
  w.db.tables.source_files.length = 0;
  assert.deepEqual(await step(w.context(jobId, { attempts: 3 })), { nextStep: "download_html" });
  assert.equal(w.db.objects.size, 1);
  assert.equal(pdfRows(w).length, 1);
  assert.equal(pdfRows(w)[0]["paper_version_id"], paperVersionId);
  assert.deepEqual(w.logs.map((event) => event["object"]), ["uploaded", "existed"]);

  // Two concurrent runs that both download: one row survives, both report success.
  w.db.tables.source_files.length = 0;
  const results = await Promise.all([step(w.context(jobId)), step(w.context(jobId))]);
  assert.deepEqual(results, [{ nextStep: "download_html" }, { nextStep: "download_html" }]);
  assert.equal(pdfRows(w).length, 1);
  assert.equal(w.db.objects.size, 1);
});

// ---------------------------------------------------------------------------------------------------------------
// HTML is non-fatal
// ---------------------------------------------------------------------------------------------------------------

test("HTML absence is non-fatal: 404, a non-LaTeXML page, a failed conversion and an oversized page all continue", async () => {
  const cases: [string | null, string][] = [
    [null, "not_found"],
    ["<html><body>Sorry, no HTML</body></html>", "not_latexml"],
    [latexmlHtmlFor("x", "<div>Conversion to HTML had a Fatal error and exited abruptly.</div>"), "conversion_failed"],
    [latexmlHtmlFor("x", "y".repeat(MAX_HTML_BYTES)), "too_large"],
  ];
  for (const [html, reason] of cases) {
    const w = world({ papers: { [ID]: { latest: 1, html: { 1: html } } } });
    const submitted = await w.submit(userA, ID);
    const result = await w.run(submitted.runJobId ?? "");
    const job = w.db.jobById(submitted.runJobId);
    assert.deepEqual([result.outcome, job?.["status"], job?.["step"], job?.["last_error_code"]], ["idle", "queued", "build_pdf", null], reason);
    assert.equal(htmlRows(w).length, 0, reason);
    assert.equal(pdfRows(w).length, 1, reason);
    assert.equal(w.db.objects.size, 1, `${reason}: only the PDF is stored`);
    assert.deepEqual(w.logs.filter((event) => event["event"] === "ingestion_html_unavailable").map((event) => event["reason"]), [reason]);
  }
});

test("transient HTML failures retry, and on the last attempt the job continues without HTML", async () => {
  const w = world({ fetch: (base) => async (input, init) => (String(input).includes("/html/") ? new Response("", { status: 503 }) : base(input, init)) });
  const { jobId } = await resolved(w);
  const pdf = w.handlers.download_pdf;
  const html = w.handlers.download_html;
  assert.ok(pdf && html);
  await pdf(w.context(jobId));
  await stepRejects(html(w.context(jobId, { attempts: 1, maxAttempts: 5 })), "retry", "ARXIV_UNAVAILABLE");
  assert.deepEqual(await html(w.context(jobId, { attempts: 5, maxAttempts: 5 })), { nextStep: "store" });
  assert.deepEqual(w.logs.at(-1), { event: "ingestion_html_unavailable", jobId, reason: "gave_up" });
  assert.equal(htmlRows(w).length, 0);

  const limited = world({ fetch: (base) => async (input, init) => (String(input).includes("/html/") ? new Response("", { status: 429, headers: { "Retry-After": "120" } }) : base(input, init)) });
  const second = await resolved(limited);
  await assert.rejects(limited.handlers.download_html?.(limited.context(second.jobId)) ?? Promise.resolve(), (error: unknown) => {
    assert.ok(error instanceof IngestionStepError);
    assert.equal(error.failure.code, "ARXIV_RATE_LIMITED");
    assert.ok(Date.parse(error.failure.retryAt ?? "") >= Date.now() + 110_000, "waits for Retry-After");
    return true;
  });
});

// ---------------------------------------------------------------------------------------------------------------
// PDF limits and failures
// ---------------------------------------------------------------------------------------------------------------

test("a response that is not a PDF fails the job with NOT_A_PDF and stores nothing", async () => {
  const w = world({ papers: { [ID]: { latest: 1, pdf: { 1: new TextEncoder().encode("<!DOCTYPE html><p>Please wait</p>") } } } });
  const submitted = await w.submit(userA, ID);
  const result = await w.run(submitted.runJobId ?? "");
  const job = w.db.jobById(submitted.runJobId);
  assert.deepEqual([result.outcome, job?.["status"], job?.["step"], job?.["last_error_code"]], ["failed", "failed", "download_pdf", "NOT_A_PDF"]);
  assert.equal(w.db.objects.size, 0);
  assert.equal(w.db.tables.source_files.length, 0);
  const status = await getIngestionStatus(w.db.client, userA, submitted.runJobId ?? "");
  assert.deepEqual([status.body.readable, status.body.error?.code], [false, "NOT_A_PDF"]);
  ApiErrorSchema.parse(jobErrorFor({ status: "failed", lastErrorCode: "NOT_A_PDF" }));
});

test("PDFs over 50 MB fail with PDF_TOO_LARGE, whether announced by Content-Length or streamed", async () => {
  const declared = world({
    fetch: (base) => async (input, init) => (String(input).includes("/pdf/")
      ? new Response("%PDF-1.7", { headers: { "content-length": String(MAX_PDF_BYTES + 1) } })
      : base(input, init)),
  });
  const first = await resolved(declared);
  await stepRejects(declared.handlers.download_pdf?.(declared.context(first.jobId)) ?? Promise.resolve(), "failed", "PDF_TOO_LARGE");

  const chunk = new Uint8Array(1024 * 1024).fill(0x20);
  chunk.set(new TextEncoder().encode("%PDF-1.7"));
  let sent = 0;
  const streamed = world({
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
  await stepRejects(streamed.handlers.download_pdf?.(streamed.context(second.jobId)) ?? Promise.resolve(), "failed", "PDF_TOO_LARGE");
  assert.ok(sent <= MAX_PDF_BYTES + 2 * chunk.byteLength, "the read stops at the limit");
  assert.equal(streamed.db.objects.size, 0);
});

test("PDF failures: 404 fails, 429 waits for Retry-After, 5xx and storage outages retry, a hung request times out", async () => {
  const missing = world({ fetch: (base) => async (input, init) => (String(input).includes("/pdf/") ? new Response("", { status: 404 }) : base(input, init)) });
  const a = await resolved(missing);
  await stepRejects(missing.handlers.download_pdf?.(missing.context(a.jobId)) ?? Promise.resolve(), "failed", "PDF_NOT_AVAILABLE");

  const limited = world({ fetch: (base) => async (input, init) => (String(input).includes("/pdf/") ? new Response("", { status: 429, headers: { "Retry-After": "600" } }) : base(input, init)) });
  const b = await resolved(limited);
  const submittedAt = Date.now();
  const result = await runSteps(limited.db.client, b.jobId, limited.handlers, { deadline: Date.now() + 300_000 });
  const job = limited.db.jobById(b.jobId);
  assert.deepEqual([result.outcome, job?.["status"], job?.["step"], job?.["last_error_code"]], ["retry", "queued", "download_pdf", "ARXIV_RATE_LIMITED"]);
  assert.ok(Date.parse(String(job?.["next_attempt_at"])) >= submittedAt + 590_000);

  let pdfRequests = 0;
  const flaky = world({ fetch: (base) => async (input, init) => {
    if (!String(input).includes("/pdf/")) return base(input, init);
    pdfRequests += 1;
    return new Response("", { status: 503 });
  } });
  const c = await resolved(flaky);
  await stepRejects(flaky.handlers.download_pdf?.(flaky.context(c.jobId)) ?? Promise.resolve(), "retry", "ARXIV_UNAVAILABLE");
  assert.equal(pdfRequests, 3, "the downloader retries transient errors before the job backs off");
  assert.equal(flaky.gate.opened, 2 + 3, "each try is gated");

  const outage = world();
  const d = await resolved(outage);
  Object.assign(outage.db.storageFault, { status: 500, remaining: 1 });
  await stepRejects(outage.handlers.download_pdf?.(outage.context(d.jobId)) ?? Promise.resolve(), "retry", "STEP_ERROR");
  assert.equal(outage.db.tables.source_files.length, 0, "no row without its object");
  assert.deepEqual(await outage.handlers.download_pdf?.(outage.context(d.jobId)), { nextStep: "download_html" });

  const hung = world({ fetch: (base) => async (input, init) => {
    if (!String(input).includes("/pdf/")) return base(input, init);
    return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
  } });
  const e = await resolved(hung);
  const started = Date.now();
  // A deadline 11 s away leaves the step its 1 s minimum before the invocation's margin.
  await stepRejects(hung.handlers.download_pdf?.({ ...hung.context(e.jobId), deadline: Date.now() + 11_000 }) ?? Promise.resolve(), "retry", "STEP_TIMEOUT");
  assert.ok(Date.now() - started < 5_000);
});

test("downloads use the global arXiv gate by default, with its 3 s pause", async () => {
  const db = fakeResearchDb();
  const arxiv = fakeArxiv({ [ID]: { latest: 1 } });
  const submitted = await submitPaper(db.client, userA, { input: ID });
  await runSteps(db.client, submitted.runJobId ?? "", { resolve: createResolveStep({ fetch: arxiv.fetch, sleep: noWait }) }, { deadline: Date.now() + 300_000 });
  db.gateCalls.length = 0;
  const handlers: StepHandlers = {
    download_pdf: createDownloadPdfStep({ fetch: arxiv.fetch, sleep: noWait, log: () => {} }),
    download_html: createDownloadHtmlStep({ fetch: arxiv.fetch, sleep: noWait, log: () => {} }),
    store: createStoreStep(),
  };
  await runSteps(db.client, submitted.runJobId ?? "", handlers, { deadline: Date.now() + 300_000 });
  assert.equal(db.jobById(submitted.runJobId)?.["step"], "build_pdf");
  assert.deepEqual(db.gateCalls.map((call) => call.split(":")[0]), ["acquire", "release", "acquire", "release"]);
  assert.deepEqual(db.gateCalls.filter((call) => call.startsWith("release")), [`release:${ARXIV_GATE_PAUSE_MS}`, `release:${ARXIV_GATE_PAUSE_MS}`]);
});

// ---------------------------------------------------------------------------------------------------------------
// store
// ---------------------------------------------------------------------------------------------------------------

test("store sends a job without a PDF row back to download_pdf and stops on a missing object", async () => {
  const w = world();
  const { jobId } = await resolved(w);
  const store = w.handlers.store;
  assert.ok(store);
  assert.deepEqual(await store(w.context(jobId)), { nextStep: "download_pdf" });
  await w.handlers.download_pdf?.(w.context(jobId));
  assert.deepEqual(await store(w.context(jobId)), { nextStep: "build_pdf", progress: { pdfStored: true } });
  w.db.objects.clear();
  await stepRejects(store(w.context(jobId)), "dead", "SOURCE_OBJECT_MISSING");
  Object.assign(w.db.storageFault, { status: 503, remaining: 1 });
  await stepRejects(store(w.context(jobId)), "retry", "STEP_ERROR");
});

test("store retries when Storage rejects the request, instead of calling the object missing (T0121)", async () => {
  const w = world();
  const { jobId } = await resolved(w);
  const store = w.handlers.store;
  assert.ok(store);
  await w.handlers.download_pdf?.(w.context(jobId));
  // An expired or invalid key answers 400 with code InvalidJWT. Before storage-js 2.119 `exists()` reported every 400
  // as a missing object, which made `store` mark the job dead (SOURCE_OBJECT_MISSING) and needed an operator.
  Object.assign(w.db.storageFault, { status: 400, code: "InvalidJWT", remaining: 1 });
  await stepRejects(store(w.context(jobId)), "retry", "STEP_ERROR");
  assert.deepEqual(await store(w.context(jobId)), { nextStep: "build_pdf", progress: { pdfStored: true } });
});

test("source steps need a resolved version", async () => {
  const w = world();
  const submitted = await w.submit(userA, ID);
  for (const step of [w.handlers.download_pdf, w.handlers.download_html, w.handlers.store]) {
    await stepRejects(step?.(w.context(submitted.runJobId)) ?? Promise.resolve(), "dead", "VERSION_MISSING");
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
async function storedVersion(licenseUrl: string | null) {
  const papers: Record<string, FakeArxivPaper> = { [ID]: { latest: 1, licenses: { 1: licenseUrl ?? "" } } };
  const w = world({ papers });
  const submitted = await w.submit(userA, ID);
  await w.run(submitted.runJobId ?? "");
  const version = w.db.tables.paper_versions[0];
  // The abstract-page parser stores only recognized license URLs; set the row directly for the exact case.
  version["license_url"] = licenseUrl;
  const pdf = pdfRows(w)[0];
  return { w, paperVersionId: String(version["id"]), pdf };
}

test("a CC BY version is delivered from storage through a 300 s signed URL with attribution and its hash", async () => {
  const { w, paperVersionId, pdf } = await storedVersion(CC_BY);
  const now = Date.parse("2026-11-18T10:00:00Z");
  const result = await getPaperPdfDelivery(w.db.client, userA, paperVersionId, { now: () => now });
  assert.equal(result.status, 200);
  const body = PaperPdfDeliverySchema.parse(result.body);
  assert.equal(body.delivery, "stored");
  assert.match(body.url, new RegExp(`^https://database\\.example/storage/v1/object/sign/paper-sources/${String(pdf["storage_path"]).replace(/\./g, "\\.")}\\?token=`));
  assert.equal(body.expiresAt, "2026-11-18T10:05:00.000Z");
  assert.deepEqual([body.sha256, body.byteSize], [pdf["sha256"], pdf["byte_size"]]);
  assert.deepEqual(body.license, { url: CC_BY, kind: "cc-by", name: "CC BY 4.0" });
  assert.deepEqual(body.attribution, {
    title: "A test & paper", authors: ["A. Scientist", "B. Researcher"], arxivId: ID, version: 1, absUrl: "https://arxiv.org/abs/2401.12345v1",
  });
  const sign = w.db.storageCalls.filter((call) => call.path.startsWith("object/sign/"));
  assert.deepEqual(sign.map((call) => call.expiresIn), [PDF_SIGNED_URL_SECONDS]);
  assert.equal(PDF_SIGNED_URL_SECONDS, 300);
  assert.equal(w.db.storageCalls.some((call) => call.path.startsWith("object/public") || call.path.startsWith("bucket")), false, "nothing is made public");
});

test("the arXiv default license, other licenses and an unknown (null) license are delivered from arxiv.org", async () => {
  for (const license of [DEFAULT_LICENSE, "http://creativecommons.org/licenses/by-nd/4.0/", "https://example.org/license", null]) {
    const { w, paperVersionId, pdf } = await storedVersion(license);
    const signsBefore = w.db.storageCalls.filter((call) => call.path.startsWith("object/sign/")).length;
    const result = await getPaperPdfDelivery(w.db.client, userA, paperVersionId);
    assert.equal(result.body.delivery, "arxiv", String(license));
    assert.equal(result.body.url, "https://arxiv.org/pdf/2401.12345v1");
    assert.equal(result.body.expiresAt, null);
    assert.equal(result.body.sha256, pdf["sha256"], "the viewer still compares the bytes it loads");
    assert.equal(result.body.license.url, license);
    assert.equal(w.db.storageCalls.filter((call) => call.path.startsWith("object/sign/")).length, signsBefore, "no signed URL is created");
  }
});

test("delivery checks the library first: another user's version and malformed IDs are 404 before anything is read", async () => {
  const { w, paperVersionId } = await storedVersion(CC_BY);
  const before = w.db.requests.length;
  const storageBefore = w.db.storageCalls.length;
  await assert.rejects(getPaperPdfDelivery(w.db.client, userB, paperVersionId), (error: unknown) => {
    const result = researchErrorResult(error);
    assert.deepEqual([result.status, result.body.code], [404, "PAPER_VERSION_NOT_FOUND"]);
    return true;
  });
  assert.deepEqual(w.db.requests.slice(before).map((request) => request.path), ["rpc/authorize_paper_scope"]);
  for (const bad of ["not-a-uuid", "", "../x"]) {
    await assert.rejects(getPaperPdfDelivery(w.db.client, userA, bad), (error: unknown) => researchErrorResult(error).status === 404);
  }
  assert.equal(w.db.requests.length, before + 1);
  assert.equal(w.db.storageCalls.length, storageBefore);
});

test("a version without a stored PDF is 409: not ready while pending, unavailable when withdrawn", async () => {
  const w = world({ papers: { [ID]: { latest: 2, withdrawn: [2] } } });
  const { paperVersionId } = await resolved(w, userA, `${ID}v1`);
  await assert.rejects(getPaperPdfDelivery(w.db.client, userA, paperVersionId), (error: unknown) => {
    assert.deepEqual([researchErrorResult(error).status, researchErrorResult(error).body.code], [409, "PDF_NOT_READY"]);
    return true;
  });
  const withdrawn = await w.submit(userA, `${ID}v2`);
  await runSteps(w.db.client, withdrawn.runJobId ?? "", w.handlers, { deadline: Date.now() + 300_000 });
  const version = w.db.tables.paper_versions.find((row) => row["version"] === 2);
  assert.equal(version?.["status"], "unavailable");
  await assert.rejects(getPaperPdfDelivery(w.db.client, userA, String(version?.["id"])), (error: unknown) => {
    assert.deepEqual([researchErrorResult(error).status, researchErrorResult(error).body.code], [409, "PDF_UNAVAILABLE"]);
    return true;
  });
});

test("delivery responses are private, no-store, no-referrer, and the contract rejects inconsistent bodies", () => {
  const response = researchJson(200, {}, { ...PDF_DELIVERY_HEADERS });
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  const valid = {
    delivery: "arxiv", url: "https://arxiv.org/pdf/2401.12345v1", expiresAt: null, sha256: "a".repeat(64), byteSize: 10,
    license: { url: null, kind: "unknown", name: null },
    attribution: { title: "T", authors: ["A"], arxivId: ID, version: 1, absUrl: "https://arxiv.org/abs/2401.12345v1" },
  };
  PaperPdfDeliverySchema.parse(valid);
  PaperPdfDeliverySchema.parse({ ...valid, delivery: "stored", url: "http://127.0.0.1:54321/storage/v1/object/sign/x?token=t", expiresAt: "2026-11-18T10:05:00Z" });
  for (const bad of [
    { ...valid, url: "https://arxiv.org/pdf/2401.12345v2" },
    { ...valid, url: "http://arxiv.org/pdf/2401.12345v1" },
    { ...valid, expiresAt: "2026-11-18T10:05:00Z" },
    { ...valid, delivery: "stored", url: "https://database.example/x" },
    { ...valid, delivery: "stored", url: "http://database.example/x", expiresAt: "2026-11-18T10:05:00Z" },
    { ...valid, attribution: { ...valid.attribution, absUrl: "https://arxiv.org/abs/2401.12345" } },
    { ...valid, extra: true },
  ]) assert.equal(PaperPdfDeliverySchema.safeParse(bad).success, false, JSON.stringify(bad));
});
