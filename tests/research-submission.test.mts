/** T0044 (ported to PostgreSQL in T0138): submission, resolution, status and the library, end to end on real tables. */
import assert from "node:assert/strict";
import test from "node:test";
import type { Db, DbResult } from "../src/lib/db.ts";
import {
  ArxivError, arxivAbsPageUrl, arxivApiQueryUrl, createArxivDownloader, createArxivRequestGate, parseArxivAbsPage,
} from "../src/lib/ingestion/arxiv-fetch.ts";
import { IngestionStepError, runSteps, type IngestionJob, type StepHandlers } from "../src/lib/ingestion/jobs.ts";
import { createResolveStep, fetchArxivVersion, pipelineKeyFor, stepFailureForError } from "../src/lib/ingestion/resolve.ts";
import { RUNNABLE_STEPS } from "../src/lib/ingestion/steps.ts";
import { WorkspaceError, readWorkspaceJson } from "../src/lib/paper-workspaces-http.ts";
import { ApiErrorSchema, type IngestionStep } from "../src/lib/research/contracts.ts";
import {
  MAX_INGESTION_REQUESTS_PER_DAY, getIngestionStatus, getLibraryPage, getPaperVersionDetail, jobErrorFor, parseSubmission,
  researchErrorResponse, researchErrorResult, researchJson, shouldKickJob, submitPaper,
} from "../src/lib/research/submission.ts";
import { DEFAULT_LICENSE, absPageFor, atomFor, fakeArxiv, type FakeArxivPaper } from "./research-arxiv-fake.mts";
import { dbError, seedIndexedPaper, seedUser, select, spyDb, testDb } from "./test-db.mts";

const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const userB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const userC = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CC_BY = "http://creativecommons.org/licenses/by/4.0/";
const noWait = async () => {};
const passGate = () => async <T,>(operation: () => Promise<T>) => operation();

type TestContext = { after: (fn: () => Promise<void>) => void };
type Row = Record<string, unknown>;

/**
 * A real database (accounts A, B and C) whose calls are recorded, a fake arXiv, and the shipped pipeline with only the
 * network faked.
 */
async function world(t: TestContext, papers: Record<string, FakeArxivPaper> = { "2401.12345": { latest: 2, licenses: { 2: CC_BY } } }, arxivOverrides = {}) {
  const base = await testDb();
  t.after(base.close);
  for (const user of [userA, userB, userC]) await seedUser(base.pg, user);
  const { db, calls } = spyDb(base.db);
  const arxiv = fakeArxiv(papers, arxivOverrides);
  const handlers: StepHandlers = { resolve: createResolveStep({ fetch: arxiv.fetch, sleep: noWait, gate: passGate }) };
  const run = (jobId: string) => runSteps(db, jobId, handlers, { deadline: Date.now() + 300_000 });
  const submit = (userId: string, input: string) => submitPaper(db, userId, { input });
  const rows = (text: string, params: unknown[] = []) => select<Row>(base.pg, text, params);
  const table = (name: string) => rows(`select * from public.${name} order by ${name === "library_items" ? "added_at" : "created_at"}`);
  const jobById = async (id: string | null) => (await rows("select * from public.ingestion_jobs where id = $1", [id]))[0];
  return { db, pg: base.pg, calls, arxiv, run, submit, rows, table, jobById };
}

async function rejectsWith(promise: Promise<unknown>, code: string, status: number) {
  await assert.rejects(promise, (error: unknown) => {
    const result = researchErrorResult(error);
    assert.equal(result.body.code, code);
    assert.equal(result.status, status);
    ApiErrorSchema.parse(result.body);
    return true;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Input forms and helpers
// ---------------------------------------------------------------------------------------------------------------

test("every arXiv input form resolves to an ID plus an optional version", () => {
  const cases: [string, string, number | null][] = [
    ["https://arxiv.org/abs/2401.12345", "2401.12345", null],
    ["https://arxiv.org/abs/2401.12345v2", "2401.12345", 2],
    ["https://arxiv.org/pdf/2401.12345v3", "2401.12345", 3],
    ["https://arxiv.org/pdf/2401.12345v3.pdf", "2401.12345", 3],
    ["https://arxiv.org/pdf/2401.12345", "2401.12345", null],
    ["https://arxiv.org/html/2401.12345v1", "2401.12345", 1],
    ["https://arxiv.org/html/2401.12345", "2401.12345", null],
    ["https://export.arxiv.org/abs/2401.12345v2", "2401.12345", 2],
    ["http://www.arxiv.org/abs/2401.1234", "2401.1234", null],
    ["https://arxiv.org/abs/2401.12345v2?context=cs#section", "2401.12345", 2],
    ["https://arxiv.org/abs/hep-th/9901001", "hep-th/9901001", null],
    ["http://www.arxiv.org/pdf/hep-th/9901001v3.pdf", "hep-th/9901001", 3],
    ["https://arxiv.org/abs/math.GT/0309136v1", "math.GT/0309136", 1],
    ["2401.12345", "2401.12345", null],
    ["  arXiv:2401.12345v2 ", "2401.12345", 2],
    ["hep-th/9901001v3", "hep-th/9901001", 3],
    ["arxiv.org/abs/2401.12345v4", "2401.12345", 4],
    ["export.arxiv.org/pdf/2401.12345", "2401.12345", null],
  ];
  for (const [input, arxivId, version] of cases) assert.deepEqual(parseSubmission({ input }), { arxivId, version }, input);
});

test("invalid inputs and bodies are rejected with contract error codes before any request", async (t) => {
  for (const input of ["https://arxiv.org.evil.test/abs/2401.12345", "https://example.com/abs/2401.12345", "2413.12345", "2401.12345v0", "doi:10.1/2", "file:///etc/passwd", "https://arxiv.org/abs/2401.12345/other"]) {
    assert.throws(() => parseSubmission({ input }), (error: unknown) => error instanceof WorkspaceError && error.code === "INVALID_ARXIV_INPUT" && error.status === 400, input);
  }
  for (const body of [null, {}, { input: 5 }, { input: "" }, { input: "2401.12345", extra: true }, { url: "2401.12345" }, { input: "x".repeat(501) }]) {
    assert.throws(() => parseSubmission(body), (error: unknown) => error instanceof WorkspaceError && error.code === "INVALID_REQUEST", JSON.stringify(body));
  }
  const { db, calls } = await world(t);
  await rejectsWith(submitPaper(db, userA, { input: "not arxiv" }), "INVALID_ARXIV_INPUT", 400);
  assert.equal(calls.length, 0);
});

test("request bodies are size-limited and errors map to contract codes with private, no-store responses", async () => {
  const big = new Request("https://app.test/api/research/papers", { method: "POST", body: JSON.stringify({ input: "x".repeat(5000) }) });
  const tooLarge = await readWorkspaceJson(big, 2048).catch((error: unknown) => error);
  assert.deepEqual(researchErrorResult(tooLarge), { status: 413, body: { code: "REQUEST_TOO_LARGE", error: "The request is too large." } });
  const junk = await readWorkspaceJson(new Request("https://app.test/x", { method: "POST", body: "{not json" }), 2048).catch((error: unknown) => error);
  assert.equal(researchErrorResult(junk).body.code, "INVALID_REQUEST");
  const unknown = researchErrorResult(new Error("connection refused at 10.0.0.1"));
  assert.deepEqual([unknown.status, unknown.body.code], [503, "RESEARCH_UNAVAILABLE"]);
  assert.doesNotMatch(unknown.body.error, /10\.0\.0\.1/);
  const response = researchErrorResponse(new WorkspaceError("PAPER_VERSION_NOT_FOUND", "This paper could not be found.", 404));
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(researchJson(200, {}).headers.get("cache-control"), "private, no-store");
});

test("pipeline keys follow the §9.2 format and fit the database check", () => {
  assert.equal(pipelineKeyFor("2401.12345", 2), "2401.12345|v2|doc-v1|chunk-v1|gemini-embedding-2@768");
  assert.equal(pipelineKeyFor("hep-th/9901001", null), "hep-th/9901001|latest|doc-v1|chunk-v1|gemini-embedding-2@768");
  for (const key of [pipelineKeyFor("2401.12345", 2), pipelineKeyFor("math.GT/0309136", 12)]) assert.match(key, /^[!-~]{1,300}$/);
  assert.throws(() => pipelineKeyFor("2401.12345v2", null));
  assert.throws(() => pipelineKeyFor("2401.12345", 0));
});

test("the abstract page gives the version's license and withdrawal state, and must match the version", () => {
  assert.deepEqual(parseArxivAbsPage(absPageFor("2401.12345v2", { licenseUrl: CC_BY }), "2401.12345v2"), { licenseUrl: CC_BY, withdrawn: false });
  assert.deepEqual(parseArxivAbsPage(absPageFor("2401.12345v1"), "2401.12345v1"), { licenseUrl: DEFAULT_LICENSE, withdrawn: false });
  assert.deepEqual(parseArxivAbsPage(absPageFor("2401.12345v3", { withdrawn: true }), "2401.12345v3"), { licenseUrl: null, withdrawn: true });
  assert.deepEqual(parseArxivAbsPage(absPageFor("2401.12345v2", { licenseUrl: null }), "2401.12345v2"), { licenseUrl: null, withdrawn: false });
  for (const href of ["https://evil.test/licenses/by/4.0/", "javascript:alert(1)", "http://creativecommons.org/licenses/by/4.0/ x"]) {
    assert.equal(parseArxivAbsPage(absPageFor("2401.12345v2", { licenseUrl: href }), "2401.12345v2").licenseUrl, null, href);
  }
  assert.equal(parseArxivAbsPage(absPageFor("2401.12345v2", { licenseUrl: "http://creativecommons.org/publicdomain/zero/1.0/" }), "2401.12345v2").licenseUrl, "http://creativecommons.org/publicdomain/zero/1.0/");
  assert.throws(() => parseArxivAbsPage(absPageFor("2401.12345v1"), "2401.12345v2"), /does not match/);
  assert.throws(() => parseArxivAbsPage(absPageFor("2401.54321v2"), "2401.12345v2"), /does not match/);
});

test("metadata and abstract pages use canonical export.arxiv.org URLs that need no redirect", () => {
  assert.equal(arxivApiQueryUrl("2401.12345"), "https://export.arxiv.org/api/query?id_list=2401.12345");
  assert.equal(arxivApiQueryUrl("hep-th/9901001v3"), "https://export.arxiv.org/api/query?id_list=hep-th%2F9901001v3");
  assert.equal(arxivAbsPageUrl("2401.12345v2"), "https://export.arxiv.org/abs/2401.12345v2");
});

test("version resolution: unversioned means the latest version; both requests are gated and bounded", async () => {
  const arxiv = fakeArxiv({ "2401.12345": { latest: 3, licenses: { 2: CC_BY } } });
  let gated = 0;
  const download = createArxivDownloader({ fetch: arxiv.fetch, sleep: noWait, gate: async (operation) => { gated++; return operation(); } });
  const signal = new AbortController().signal;
  const latest = await fetchArxivVersion(download, "2401.12345", null, signal);
  assert.deepEqual([latest.version, latest.licenseUrl, latest.withdrawn, latest.updatedAt], [3, DEFAULT_LICENSE, false, "2024-02-01T00:00:00Z"]);
  const explicit = await fetchArxivVersion(download, "2401.12345", 2, signal);
  assert.deepEqual([explicit.version, explicit.licenseUrl, explicit.sourceUrl], [2, CC_BY, "https://arxiv.org/abs/2401.12345v2"]);
  assert.deepEqual(arxiv.calls, [
    "https://export.arxiv.org/api/query?id_list=2401.12345", "https://export.arxiv.org/abs/2401.12345v3",
    "https://export.arxiv.org/api/query?id_list=2401.12345v2", "https://export.arxiv.org/abs/2401.12345v2",
  ]);
  assert.equal(gated, 4);
  for (const [id, version] of [["2401.99999", null], ["2401.12345", 9]] as const) {
    await assert.rejects(fetchArxivVersion(download, id, version, signal), (error: unknown) => error instanceof IngestionStepError && error.failure.outcome === "failed" && error.failure.code === "NOT_FOUND");
  }
  // A mismatched entry (arXiv answered for another version) is not accepted.
  const wrong = createArxivDownloader({ gate: passGate(), sleep: noWait, fetch: async () => new Response(atomFor("2401.12345v1")) });
  await assert.rejects(fetchArxivVersion(wrong, "2401.12345", 2, signal), /no metadata/);
});

test("arXiv failures map to the §5.4 outcomes (Retry-After honored; 404 failed; transient retried)", async () => {
  const now = Date.parse("2026-11-18T00:00:00Z");
  assert.deepEqual(stepFailureForError(new ArxivError("RATE_LIMITED", "x", 429, 120_000), now), { outcome: "retry", code: "ARXIV_RATE_LIMITED", retryAt: "2026-11-18T00:02:00.000Z" });
  assert.equal(stepFailureForError(new ArxivError("RETRY_LATER", "x", 503, 60_000), now).code, "ARXIV_RATE_LIMITED");
  assert.deepEqual(stepFailureForError(new ArxivError("GATE_BUSY", "x", 429), now), { outcome: "retry", code: "ARXIV_GATE_BUSY" });
  assert.deepEqual(stepFailureForError(new ArxivError("TOO_LARGE", "x"), now), { outcome: "failed", code: "ARXIV_RESPONSE_TOO_LARGE" });
  assert.deepEqual(stepFailureForError(new ArxivError("NETWORK_ERROR", "x"), now), { outcome: "retry", code: "ARXIV_UNAVAILABLE" });
  assert.deepEqual(stepFailureForError(new DOMException("timed out", "TimeoutError"), now), { outcome: "retry", code: "STEP_TIMEOUT" });
  assert.deepEqual(stepFailureForError(new TypeError("boom"), now), { outcome: "retry", code: "STEP_ERROR" });
  const download = createArxivDownloader({ gate: passGate(), sleep: noWait, fetch: async () => new Response("", { status: 404 }) });
  await assert.rejects(fetchArxivVersion(download, "2401.12345", null, new AbortController().signal), (error: unknown) => error instanceof IngestionStepError && error.failure.code === "NOT_FOUND");
});

test("the request gate takes the global lease, keeps a 3 s pause, and lengthens it for arXiv's cooldown", async () => {
  const calls: { name: string; body: Readonly<Record<string, unknown>> }[] = [];
  const refuse = () => { throw new Error("unexpected query"); };
  // A stand-in for the two gate functions: the lease is always free, so the test does not wait out the real pause.
  const db: Db = {
    rows: refuse, execute: refuse, transaction: refuse,
    rpc: async (name, body = {}): Promise<DbResult<unknown>> => {
      calls.push({ name, body });
      return { data: name === "acquire_arxiv_request" ? true : null, error: null };
    },
  };
  const gate = createArxivRequestGate(db);
  assert.equal(await gate(async () => "ok", new AbortController().signal), "ok");
  await assert.rejects(gate(async () => { throw new ArxivError("RATE_LIMITED", "slow down", 429, 120_000); }, new AbortController().signal), /slow down/);
  assert.deepEqual(calls.map((call) => [call.name, call.body["p_pause_ms"]]), [
    ["acquire_arxiv_request", undefined], ["release_arxiv_request", 3000], ["acquire_arxiv_request", undefined], ["release_arxiv_request", 120_000],
  ]);
  assert.equal(calls[0].body["p_token"], calls[1].body["p_token"]);
});

test("the request gate on the real functions: a second request waits for the pause, and a gate error is GATE_UNAVAILABLE", async (t) => {
  const s = await testDb();
  t.after(s.close);
  const gate = createArxivRequestGate(s.db, { pauseMs: 30_000, waitMs: 0 });
  assert.equal(await gate(async () => "ok", new AbortController().signal), "ok");
  await assert.rejects(gate(async () => "again", new AbortController().signal), (error: unknown) => error instanceof ArxivError && error.code === "GATE_BUSY");
  const broken = createArxivRequestGate(spyDb(s.db, () => dbError("XX000")).db);
  await assert.rejects(broken(async () => "never", new AbortController().signal), (error: unknown) => error instanceof ArxivError && error.code === "GATE_UNAVAILABLE");
});

// ---------------------------------------------------------------------------------------------------------------
// Submission, resolution and status, end to end on the fake database
// ---------------------------------------------------------------------------------------------------------------

test("an unversioned submission resolves to the latest version with its license and lands in the library", async (t) => {
  const w = await world(t);
  const submitted = await w.submit(userA, "https://arxiv.org/abs/2401.12345");
  assert.equal(submitted.status, 202);
  assert.equal(submitted.body.paperVersion, null);
  assert.deepEqual(submitted.body.paper, { arxivId: "2401.12345" });
  assert.deepEqual([submitted.body.job?.status, submitted.body.job?.step], ["queued", "resolve"]);
  const jobId = submitted.runJobId;
  assert.ok(jobId);
  assert.equal((await w.table("ingestion_jobs"))[0]["pipeline_key"], "2401.12345|latest|doc-v1|chunk-v1|gemini-embedding-2@768");
  assert.equal(w.arxiv.calls.length, 0, "submission makes no arXiv request");

  const result = await w.run(jobId);
  // resolve completes; download_pdf has no handler in this test, so the job waits there unclaimed.
  assert.deepEqual([result.outcome, result.stepsCompleted], ["idle", 1]);
  const job = await w.jobById(jobId);
  assert.deepEqual([job?.["status"], job?.["step"], job?.["attempts"]], ["queued", "download_pdf", 0]);
  assert.equal(job?.["pipeline_key"], "2401.12345|v2|doc-v1|chunk-v1|gemini-embedding-2@768", "re-keyed to the resolved version");
  const versions = await w.table("paper_versions");
  assert.equal(versions.length, 1);
  const version = versions[0];
  assert.deepEqual([version["version"], version["license_url"], version["submitted_at"], version["status"]], [2, CC_BY, new Date("2024-02-01T00:00:00Z"), "pending"]);
  assert.deepEqual(version["authors"], ["A. Scientist", "B. Researcher"]);
  assert.equal(job?.["paper_version_id"], version["id"]);
  const [paper] = await w.table("papers");
  assert.equal(paper["latest_known_version"], 2);
  assert.ok(paper["metadata_checked_at"]);
  assert.deepEqual((await w.table("library_items")).map((item) => [item["user_id"], item["paper_version_id"]]), [[userA, version["id"]]]);

  const status = await getIngestionStatus(w.db, userA, jobId);
  assert.deepEqual(status.body, {
    id: jobId, status: "queued", step: "download_pdf", progress: {}, paperVersionId: version["id"], readable: false, askable: false, error: null,
    startedAt: job?.["created_at"] instanceof Date ? job["created_at"].toISOString() : "missing",
  });
  // T0045 registered download_pdf, so a poll now kicks the waiting job (in this test only resolve has a handler).
  assert.equal(shouldKickJob(status.job, RUNNABLE_STEPS, Date.now()), true, "download_pdf is runnable since T0045");

  const detail = await getPaperVersionDetail(w.db, userA, String(version["id"]));
  assert.equal(detail.body.licenseUrl, CC_BY);
  assert.equal(detail.body.paperVersion.version, 2);
  assert.equal(detail.body.newerVersionAvailable, false);
  assert.deepEqual(detail.body.job, { id: jobId, status: "queued", step: "download_pdf" });
});

test("repeat and explicit submissions of a resolved version converge on the same job and version row", async (t) => {
  const w = await world(t);
  const first = await w.submit(userA, "2401.12345");
  await w.run(first.runJobId ?? "");
  const arxivCalls = w.arxiv.calls.length;

  // Within a day the known latest version is reused without asking arXiv again.
  const again = await w.submit(userA, "https://arxiv.org/pdf/2401.12345");
  assert.equal(again.status, 202);
  assert.equal(again.body.job?.id, first.runJobId);
  assert.equal(again.body.paperVersion?.version, 2);
  const explicit = await w.submit(userB, "https://export.arxiv.org/abs/2401.12345v2");
  assert.equal(explicit.body.job?.id, first.runJobId);
  assert.equal(explicit.body.paperVersion?.id, (await w.table("paper_versions"))[0]["id"]);
  assert.equal(w.arxiv.calls.length, arxivCalls);
  assert.equal((await w.table("ingestion_jobs")).length, 1);
  assert.equal((await w.table("paper_versions")).length, 1);
  assert.equal((await w.table("papers")).length, 1);
  assert.deepEqual(new Set((await w.table("library_items")).map((item) => item["user_id"])), new Set([userA, userB]));

  // An older explicit version is a different version: its own job and row.
  const older = await w.submit(userA, "https://arxiv.org/abs/2401.12345v1");
  assert.notEqual(older.body.job?.id, first.runJobId);
  await w.run(older.runJobId ?? "");
  const versions = await w.table("paper_versions");
  assert.equal(versions.length, 2);
  const v1 = versions.find((row) => row["version"] === 1);
  assert.equal(v1?.["license_url"], DEFAULT_LICENSE, "the license is recorded per version");
  assert.equal((await w.table("papers"))[0]["latest_known_version"], 2, "an older version never lowers the latest");
  const detail = await getPaperVersionDetail(w.db, userA, String(v1?.["id"]));
  assert.equal(detail.body.newerVersionAvailable, true);
});

test("duplicate and concurrent submissions converge on one job, one paper and one version", async (t) => {
  const w = await world(t);
  const inputs = ["https://arxiv.org/abs/2401.12345v2", "2401.12345v2", "https://arxiv.org/pdf/2401.12345v2.pdf", "https://arxiv.org/html/2401.12345v2"];
  const results = await Promise.all([userA, userB, userC].flatMap((user) => inputs.map((input) => w.submit(user, input))));
  assert.equal(new Set(results.map((result) => result.body.job?.id)).size, 1);
  assert.equal((await w.table("ingestion_jobs")).length, 1);
  assert.equal((await w.table("papers")).length, 1);
  assert.equal((await w.table("ingestion_job_requests")).length, 3);
  // Two workers for the same job: one claims, the other finds it leased.
  const [one, two] = await Promise.all([w.run(results[0].runJobId ?? ""), w.run(results[1].runJobId ?? "")]);
  assert.deepEqual([one.stepsCompleted + two.stepsCompleted], [1]);
  assert.equal((await w.table("paper_versions")).length, 1);
  assert.equal((await w.table("library_items")).length, 3, "every waiting account gets the version");
});

test("a 'latest' job that resolves to a version with an active explicit job merges into it", async (t) => {
  for (const order of ["latest-first", "explicit-first"] as const) {
    const w = await world(t);
    const latest = await w.submit(userA, "2401.12345");
    const explicit = await w.submit(userB, "2401.12345v2");
    assert.notEqual(latest.body.job?.id, explicit.body.job?.id, order);
    const latestId = latest.runJobId ?? "";
    const explicitId = explicit.runJobId ?? "";
    if (order === "explicit-first") await w.run(explicitId);
    await w.run(latestId);
    if (order === "latest-first") await w.run(explicitId);

    const merged = await w.jobById(latestId);
    const survivor = await w.jobById(explicitId);
    const versions = await w.table("paper_versions");
    assert.deepEqual([merged?.["status"], merged?.["step"]], ["succeeded", "resolve"], order);
    assert.equal(merged?.["pipeline_key"], "2401.12345|latest|doc-v1|chunk-v1|gemini-embedding-2@768", "the merged job keeps its key");
    assert.deepEqual([survivor?.["status"], survivor?.["step"]], ["queued", "download_pdf"], order);
    assert.equal(versions.length, 1, order);
    assert.equal(merged?.["paper_version_id"], versions[0]["id"]);
    assert.ok((await w.table("ingestion_job_requests")).some((row) => row["job_id"] === explicitId && row["user_id"] === userA), "A now waits on the survivor");
    assert.equal((await w.table("library_items")).length, 2, order);
    // A sees the merged job as finished-resolving, and the version detail points at the job doing the work.
    const status = await getIngestionStatus(w.db, userA, latestId);
    assert.deepEqual([status.body.status, status.body.paperVersionId, status.body.error], ["succeeded", versions[0]["id"], null]);
    const detail = await getPaperVersionDetail(w.db, userA, String(versions[0]["id"]));
    assert.equal(detail.body.job?.id, explicitId, order);
  }
});

test("an already-processed version returns 200 with no job, and a withdrawn version is unavailable", async (t) => {
  const w = await world(t, { "2401.12345": { latest: 3, withdrawn: [3] }, "2609.00622": { latest: 1 } });
  const first = await w.submit(userA, "2401.12345");
  const result = await w.run(first.runJobId ?? "");
  assert.equal(result.outcome, "succeeded");
  const [version] = await w.table("paper_versions");
  assert.deepEqual([version["version"], version["status"], version["license_url"]], [3, "unavailable", null]);
  assert.equal((await w.jobById(first.runJobId))?.["step"], "resolve", "a withdrawn version has nothing to download");
  const again = await w.submit(userB, "https://arxiv.org/abs/2401.12345v3");
  assert.equal(again.status, 200);
  assert.equal(again.body.job, null);
  assert.equal(again.body.paperVersion?.status, "unavailable");
  assert.equal(again.runJobId, null);

  // A ready version (as the later steps produce: stored PDF, published index) is returned at once.
  const ready = await seedIndexedPaper(w.db);
  await w.pg.query("update public.paper_versions set status = 'ready' where id = $1", [ready.paperVersionId]);
  const jobs = (await w.table("ingestion_jobs")).length;
  const readyAgain = await w.submit(userC, "arXiv:2609.00622v1");
  assert.deepEqual([readyAgain.status, readyAgain.body.job, readyAgain.body.paperVersion?.readable, readyAgain.body.paperVersion?.askable], [200, null, true, true]);
  assert.equal((await w.table("ingestion_jobs")).length, jobs);
  assert.ok((await w.table("library_items")).some((item) => item["user_id"] === userC && item["paper_version_id"] === ready.paperVersionId));
});

test("another account's job and paper version are 404, as are malformed and unknown IDs", async (t) => {
  const w = await world(t);
  const submitted = await w.submit(userA, "2401.12345v2");
  const jobId = submitted.runJobId ?? "";
  await w.run(jobId);
  const versionId = String((await w.table("paper_versions"))[0]["id"]);
  await rejectsWith(getIngestionStatus(w.db, userB, jobId), "INGESTION_NOT_FOUND", 404);
  await rejectsWith(getPaperVersionDetail(w.db, userB, versionId), "PAPER_VERSION_NOT_FOUND", 404);
  const before = w.calls.length;
  await rejectsWith(getIngestionStatus(w.db, userA, "not-a-uuid"), "INGESTION_NOT_FOUND", 404);
  await rejectsWith(getPaperVersionDetail(w.db, userA, "../etc"), "PAPER_VERSION_NOT_FOUND", 404);
  assert.equal(w.calls.length, before, "malformed IDs make no request");
  await rejectsWith(getIngestionStatus(w.db, userA, "12121212-1212-4121-8121-121212121212"), "INGESTION_NOT_FOUND", 404);
  // B's failed probes attached nothing and added nothing to B's library.
  assert.equal((await w.table("library_items")).filter((item) => item["user_id"] === userB).length, 0);
  assert.equal((await w.table("ingestion_job_requests")).filter((item) => item["user_id"] === userB).length, 0);
  assert.equal((await getLibraryPage(w.db, userB, null)).body.items.length, 0);
});

test("an unknown paper fails with NOT_FOUND, and the status shows a safe error", async (t) => {
  const w = await world(t, {});
  const submitted = await w.submit(userA, "2401.99999");
  const result = await w.run(submitted.runJobId ?? "");
  assert.equal(result.outcome, "failed");
  const status = await getIngestionStatus(w.db, userA, submitted.runJobId ?? "");
  assert.deepEqual([status.body.status, status.body.paperVersionId, status.body.error?.code], ["failed", null, "NOT_FOUND"]);
  ApiErrorSchema.parse(status.body.error);
  assert.equal((await w.table("paper_versions")).length, 0);
  // A failed job frees its key; resubmitting creates a new job.
  const again = await w.submit(userA, "2401.99999");
  assert.notEqual(again.runJobId, submitted.runJobId);
});

test("an arXiv 429 backs the job off until Retry-After and the poll does not kick it early", async (t) => {
  const w = await world(t, undefined, { status: 429, headers: { "Retry-After": "600" } });
  const submitted = await w.submit(userA, "2401.12345");
  const result = await w.run(submitted.runJobId ?? "");
  assert.equal(result.outcome, "retry");
  assert.equal(w.arxiv.calls.length, 1, "a rate limit is not retried within the step");
  const job = await w.jobById(submitted.runJobId);
  assert.deepEqual([job?.["status"], job?.["last_error_code"]], ["queued", "ARXIV_RATE_LIMITED"]);
  assert.ok(Date.parse(String(job?.["next_attempt_at"])) >= Date.now() + 590_000);
  const status = await getIngestionStatus(w.db, userA, submitted.runJobId ?? "");
  assert.equal(status.body.error, null, "a retrying job reports no error");
  assert.equal(shouldKickJob(status.job, RUNNABLE_STEPS, Date.now()), false);
  assert.equal(shouldKickJob(status.job, RUNNABLE_STEPS, Date.now() + 601_000), true);
});

test("the status poll kicks only active, due, unleased jobs at a runnable step", () => {
  const base: IngestionJob = {
    id: "55555555-5555-4555-8555-555555555555", paperId: "11111111-1111-4111-8111-111111111111", paperVersionId: null, requestedVersion: null,
    pipelineKey: "k", status: "queued", step: "resolve", attempts: 0, maxAttempts: 5, leaseExpiresAt: null,
    nextAttemptAt: "2026-11-18T00:00:00Z", lastErrorCode: null, progress: {}, createdAt: "2026-11-18T00:00:00Z", updatedAt: "2026-11-18T00:00:00Z",
  };
  const now = Date.parse("2026-11-18T00:01:00Z");
  const runnable: ReadonlySet<IngestionStep> = new Set(["resolve"]);
  assert.equal(shouldKickJob(base, runnable, now), true);
  assert.equal(shouldKickJob({ ...base, status: "running", leaseExpiresAt: "2026-11-18T00:00:30Z" }, runnable, now), true, "a stale lease resumes");
  assert.equal(shouldKickJob({ ...base, status: "running", leaseExpiresAt: "2026-11-18T00:05:00Z" }, runnable, now), false);
  assert.equal(shouldKickJob({ ...base, nextAttemptAt: "2026-11-18T00:02:00Z" }, runnable, now), false);
  assert.equal(shouldKickJob({ ...base, step: "download_pdf" }, runnable, now), false);
  for (const status of ["succeeded", "failed", "dead"] as const) assert.equal(shouldKickJob({ ...base, status }, runnable, now), false);
  assert.deepEqual(jobErrorFor({ status: "dead", lastErrorCode: null }), { code: "INGESTION_FAILED", error: "This paper couldn't be processed. Try again later." });
  assert.equal(jobErrorFor({ status: "queued", lastErrorCode: "ARXIV_UNAVAILABLE" }), null);
});

test("the per-account daily limit refuses new requests with Retry-After but allows rejoining a job", async (t) => {
  const w = await world(t);
  const joined = await w.submit(userA, "2401.12345v2");
  // Earlier requests today (finished jobs for other papers), so A reaches the limit with this one.
  for (let index = 1; index < MAX_INGESTION_REQUESTS_PER_DAY; index++) {
    const [job] = await w.rows(
      `insert into public.ingestion_jobs (paper_id, pipeline_key, status)
       values (public.get_or_create_paper($1), $2, 'succeeded') returning id`,
      [`2402.${String(10_000 + index)}`, `2402.${String(10_000 + index)}|v1|doc-v1|chunk-v1|gemini-embedding-2@768`],
    );
    await w.pg.query("insert into public.ingestion_job_requests (job_id, user_id, created_at) values ($1, $2, $3)", [job["id"], userA, new Date(Date.now() - index * 1000).toISOString()]);
  }
  await assert.rejects(w.submit(userA, "2401.12345v1"), (error: unknown) => {
    const result = researchErrorResult(error);
    assert.equal(result.status, 429);
    assert.equal(result.body.code, "INGESTION_LIMIT_REACHED");
    assert.ok((result.body.retryAfterSeconds ?? 0) > 86_000);
    assert.equal(result.headers?.["Retry-After"], String(result.body.retryAfterSeconds));
    return true;
  });
  const again = await w.submit(userA, "https://arxiv.org/abs/2401.12345v2");
  assert.equal(again.body.job?.id, joined.body.job?.id, "an account already waiting on the job may submit it again");
  assert.equal((await w.submit(userB, "2401.12345v1")).status, 202, "the limit is per account");
});

test("the library lists the caller's versions newest first with a validated cursor", async (t) => {
  const w = await world(t, { "2401.12345": { latest: 2 }, "hep-th/9901001": { latest: 1 } });
  await w.run((await w.submit(userA, "2401.12345v1")).runJobId ?? "");
  await w.run((await w.submit(userA, "hep-th/9901001")).runJobId ?? "");
  const page = await getLibraryPage(w.db, userA, null);
  assert.deepEqual(page.body.items.map((item) => `${item.paperVersion.arxivId}v${item.paperVersion.version}`), ["hep-th/9901001v1", "2401.12345v1"]);
  assert.equal(page.body.nextCursor, null);
  assert.deepEqual(Object.keys(page.body.items[0]).sort(), ["addedAt", "lastOpenedAt", "paperVersion"]);
  await rejectsWith(getLibraryPage(w.db, userA, "not a cursor!"), "INVALID_CURSOR", 400);
});

test("a status poll reads the library instead of writing it, and adds a missing item once (T0131)", async (t) => {
  const w = await world(t);
  const submitted = await w.submit(userA, "2401.12345v2");
  const jobId = submitted.runJobId ?? "";
  await w.run(jobId);
  const libraryWrites = () => w.calls.filter((call) => call.kind === "rpc" && call.target === "add_library_item").length;
  const before = libraryWrites();

  await getIngestionStatus(w.db, userA, jobId);
  await getIngestionStatus(w.db, userA, jobId);
  assert.equal(libraryWrites(), before, "the resolve step already added the item, so polls only read it");

  // An account that attached after resolve listed the job's requesters has no item yet: the next poll adds it, once.
  await w.pg.query("delete from public.library_items where user_id = $1", [userA]);
  await getIngestionStatus(w.db, userA, jobId);
  await getIngestionStatus(w.db, userA, jobId);
  assert.equal(libraryWrites(), before + 1);
  assert.equal((await w.table("library_items")).filter((item) => item["user_id"] === userA).length, 1);
});
