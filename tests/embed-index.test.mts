/**
 * T0048: the Gemini batch embedding request, the embedding budget, and the `embed`, `validate` and `publish` steps on
 * the in-memory database fake (the SQL itself is verified on a PostgreSQL with a stub `vector` type; see
 * docs/verification/T0048.md). No live Gemini call: every embedding comes from a fake. Uses the committed CC BY sample.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  AiUsageLimitedError, AiUsageUnavailableError, DEFAULT_EMBEDDING_USAGE_LIMITS, readEmbeddingUsageLimits,
} from "../src/lib/ai-usage-policy.ts";
import { GeminiConfigurationError, GeminiInvalidResponseError, GeminiProviderError } from "../src/lib/gemini-errors.ts";
import { createBuildPdfStep } from "../src/lib/ingestion/build-pdf.ts";
import { createChunkStep } from "../src/lib/ingestion/chunk.ts";
import { EMBED_BATCH_SIZE, MAX_IN_STEP_WAIT_MS, OPERATOR_DEFER_MS, createEmbedStep, type EmbedFunction } from "../src/lib/ingestion/embed.ts";
import { IngestionStepError, ingestionJobFromRow, runSteps, type StepContext, type StepHandlers } from "../src/lib/ingestion/jobs.ts";
import { createPublishStep, createValidateStep } from "../src/lib/ingestion/publish.ts";
import { EMBEDDING_SPACE } from "../src/lib/ingestion/resolve.ts";
import { storeSource } from "../src/lib/ingestion/sources.ts";
import { getIngestionStatus } from "../src/lib/research/submission.ts";
import {
  DEFAULT_RATE_LIMIT_DELAY_MS, EmbeddingRateLimitedError, GEMINI_EMBEDDING_SPACE, MAX_BATCH_ITEMS, batchEmbedRequestBody,
  documentEmbeddingText, parseBatchEmbedResponse, queryEmbeddingText, rateLimitDelayMs, requestGeminiEmbeddings,
} from "../src/lib/retrieval/embeddings.ts";
import { publishIndexVersion, reserveEmbeddingUsage, storeEmbeddings } from "../src/lib/retrieval/index-store.ts";
import { fakeResearchDb } from "./research-fake-db.mts";

const SAMPLE = new Uint8Array(readFileSync(new URL("../fixtures/papers/sample-paper.pdf", import.meta.url)));
const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ARXIV_ID = "2401.12345";
const TITLE = "A  sample\npaper";
const quiet = () => {};
const DIMS = GEMINI_EMBEDDING_SPACE.dimensions;

/** A deterministic stand-in vector per text (not unit length; the real client normalizes). */
function vectorFor(text: string): number[] {
  let hash = 0;
  for (const character of text) hash = (hash * 31 + character.codePointAt(0)!) % 1_000_003;
  return Array.from({ length: DIMS }, (_, i) => ((hash + i) % 13) + 1);
}

/** A fake embedder recording each call's texts; `script` can replace the n-th call (0-based). */
function fakeEmbedder(script: Record<number, () => never> = {}) {
  const calls: string[][] = [];
  const embed: EmbedFunction = async (texts) => {
    const n = calls.length;
    calls.push([...texts]);
    const scripted = script[n];
    if (scripted) scripted();
    return texts.map(vectorFor);
  };
  return { embed, calls };
}

/** A clock that moves only when the step sleeps (or a test advances it). */
function manualClock(start = Date.now()) {
  let now = start;
  const sleeps: number[] = [];
  return {
    now: () => now,
    sleep: async (ms: number) => { sleeps.push(ms); now += ms; },
    advance: (ms: number) => { now += ms; },
    sleeps,
  };
}

/** A version with its PDF built and chunked (as T0047 leaves it), its job waiting at embed, and the account attached. */
async function chunked() {
  const db = fakeResearchDb();
  const { data } = await db.client.rpc("get_or_create_paper_version", {
    p_arxiv_id: ARXIV_ID, p_version: 1, p_title: TITLE, p_authors: ["A"], p_abstract: "", p_categories: [], p_license_url: null, p_submitted_at: null, p_metadata: {},
  });
  const version = (data as Array<{ id: string; paper_id: string }>)[0];
  await db.client.rpc("add_library_item", { p_user_id: userA, p_paper_version_id: version.id });
  await storeSource(db.client, version.id, "pdf", SAMPLE, `https://export.arxiv.org/pdf/${ARXIV_ID}v1`);
  const enqueued = await db.client.rpc("enqueue_ingestion_job", {
    p_user_id: userA, p_paper_id: version.paper_id, p_pipeline_key: `${ARXIV_ID}|v1`, p_requested_version: 1, p_paper_version_id: version.id, p_first_step: "build_pdf",
  });
  const jobId = (enqueued.data as Array<{ job_id: string }>)[0].job_id;
  await runSteps(db.client, jobId, { build_pdf: createBuildPdfStep({ log: quiet }), chunk: createChunkStep({ log: quiet }) }, { deadline: Date.now() + 300_000 });
  assert.equal(db.jobById(jobId)?.["step"], "embed");
  const children = db.tables.chunks.filter((row) => row["level"] === "child");
  const embeddable = children.filter((row) => row["kind"] !== "reference");
  const job = () => db.jobById(jobId) ?? {};
  /** Makes a deferred or backed-off job due again (the fake's job times use the real clock). */
  const due = () => { job()["next_attempt_at"] = new Date(0).toISOString(); };
  const context = (overrides: Partial<StepContext> = {}): StepContext => ({
    client: db.client, job: { ...ingestionJobFromRow(job()), attempts: 1 },
    leaseToken: "77777777-7777-4777-8777-777777777777", deadline: Date.now() + 300_000, ...overrides,
  });
  return { db, versionId: version.id, jobId, children, embeddable, job, due, context };
}

type World = Awaited<ReturnType<typeof chunked>>;

function indexHandlers(embed: EmbedFunction, clock = manualClock(), env: Record<string, string | undefined> = {}, log: (event: Record<string, unknown>) => void = quiet): StepHandlers {
  return {
    embed: createEmbedStep({ embed, env, now: clock.now, sleep: clock.sleep, log }),
    validate: createValidateStep({ log }), publish: createPublishStep({ log }),
  };
}

const run = (w: World, handlers: StepHandlers, clock = manualClock()) =>
  runSteps(w.db.client, w.jobId, handlers, { deadline: clock.now() + 300_000, now: clock.now });

async function stepRejects(promise: Promise<unknown>, outcome: string, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof IngestionStepError, String(error));
    assert.deepEqual([error.failure.outcome, error.failure.code], [outcome, code]);
    return true;
  });
}

async function askable(w: World) {
  const status = await getIngestionStatus(w.db.client, userA, w.jobId);
  return { status: status.body.status, step: status.body.step, readable: status.body.readable, askable: status.body.askable, progress: status.body.progress, error: status.body.error };
}

// -- The Gemini request ---------------------------------------------------------------------------------------------

test("the space is gemini-embedding-2 at 768 dimensions, the pipeline key's space, with the §6.3 prefixes", () => {
  assert.equal(GEMINI_EMBEDDING_SPACE.id, EMBEDDING_SPACE);
  assert.deepEqual([GEMINI_EMBEDDING_SPACE.model, GEMINI_EMBEDDING_SPACE.dimensions, GEMINI_EMBEDDING_SPACE.normalized], ["gemini-embedding-2", 768, true]);
  assert.equal(documentEmbeddingText("  Attention  is\nall ", "Attention › 3 Model", "We use\n\nheads."), "title: Attention is all | text: Attention › 3 Model\nWe use\n\nheads.");
  assert.equal(queryEmbeddingText("Why scale?"), "task: search result | query: Why scale?");
  assert.deepEqual(batchEmbedRequestBody(["a", "b"]), {
    requests: [
      { model: "models/gemini-embedding-2", content: { parts: [{ text: "a" }] }, outputDimensionality: 768 },
      { model: "models/gemini-embedding-2", content: { parts: [{ text: "b" }] }, outputDimensionality: 768 },
    ],
  });
});

test("requestGeminiEmbeddings sends the key in a header, never the URL, and returns unit vectors in order", async () => {
  const seen: { url: string; init: RequestInit | undefined }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    seen.push({ url: String(input), init });
    return Response.json({ embeddings: [{ values: Array(DIMS).fill(2) }, { values: [3, 4, ...Array(DIMS - 2).fill(0)] }] });
  };
  const vectors = await requestGeminiEmbeddings({ apiKey: "test-key-123", texts: ["one", "two"], fetch: fetcher });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents");
  assert.ok(!seen[0].url.includes("test-key-123"));
  const headers = new Headers(seen[0].init?.headers);
  assert.equal(headers.get("x-goog-api-key"), "test-key-123");
  assert.deepEqual(JSON.parse(String(seen[0].init?.body)), batchEmbedRequestBody(["one", "two"]));
  assert.deepEqual([seen[0].init?.method, seen[0].init?.redirect, seen[0].init?.cache], ["POST", "error", "no-store"]);
  assert.equal(vectors.length, 2);
  for (const vector of vectors) assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-9, "unit length");
  assert.deepEqual(vectors[1].slice(0, 3), [0.6, 0.8, 0]);
});

test("requestGeminiEmbeddings validates its input before any request and the response strictly", async () => {
  let calls = 0;
  const never: typeof fetch = async () => { calls += 1; return Response.json({}); };
  for (const texts of [[], Array(MAX_BATCH_ITEMS + 1).fill("x"), [""]]) {
    await assert.rejects(requestGeminiEmbeddings({ apiKey: "k", texts, fetch: never }));
  }
  assert.equal(calls, 0, "too many, none or an empty text is never sent");

  const good = Array(DIMS).fill(0.1);
  const invalid: unknown[] = [
    {}, { embeddings: [] }, { embeddings: [{ values: good }, { values: good }] }, { embeddings: [{ values: good.slice(1) }] },
    { embeddings: [{ values: [...good.slice(1), "0.1"] }] }, { embeddings: [{ values: Array(DIMS).fill(0) }] }, { embeddings: [{}] },
  ];
  for (const body of invalid) assert.throws(() => parseBatchEmbedResponse(body, 1), GeminiInvalidResponseError, JSON.stringify(body).slice(0, 60));
  assert.throws(() => parseBatchEmbedResponse({ embeddings: [{ values: [...good.slice(1), Number.POSITIVE_INFINITY] }] }, 1), GeminiInvalidResponseError);
  const notJson: typeof fetch = async () => new Response("<html>", { status: 200 });
  await assert.rejects(requestGeminiEmbeddings({ apiKey: "k", texts: ["x"], fetch: notJson }), GeminiInvalidResponseError);
});

test("a 429 carries Gemini's retry delay; other failures are provider errors", async () => {
  const quota = {
    error: {
      code: 429, status: "RESOURCE_EXHAUSTED",
      details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure" }, { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "35s" }],
    },
  };
  const limited: typeof fetch = async () => Response.json(quota, { status: 429 });
  await assert.rejects(requestGeminiEmbeddings({ apiKey: "k", texts: ["x"], fetch: limited }), (error: unknown) => {
    assert.ok(error instanceof EmbeddingRateLimitedError);
    assert.equal(error.retryAfterMs, 35_000);
    return true;
  });
  assert.equal(rateLimitDelayMs({ error: { details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "1.2s" }] } }, null), 1_200);
  assert.equal(rateLimitDelayMs(null, "20"), 20_000);
  assert.equal(rateLimitDelayMs("not json", "soon"), DEFAULT_RATE_LIMIT_DELAY_MS);
  for (const status of [400, 403, 500, 503]) {
    const failing: typeof fetch = async () => new Response("{}", { status });
    await assert.rejects(requestGeminiEmbeddings({ apiKey: "k", texts: ["x"], fetch: failing }), (error: unknown) => error instanceof GeminiProviderError && error.status === status);
  }
});

// -- The embedding budget --------------------------------------------------------------------------------------------

test("embedding limits default to 50 per minute and 1,000 per day, are configurable, and pause with AI_USAGE_PAUSED", () => {
  assert.deepEqual(readEmbeddingUsageLimits({}), { minute: 50, day: 1_000 });
  assert.deepEqual(DEFAULT_EMBEDDING_USAGE_LIMITS, { minute: 50, day: 1_000 });
  assert.deepEqual(readEmbeddingUsageLimits({ AI_EMBED_MINUTE_LIMIT: " 40 ", AI_EMBED_DAY_LIMIT: "500", AI_ACCOUNT_DAY_LIMIT: "1" }), { minute: 40, day: 500 });
  assert.deepEqual(readEmbeddingUsageLimits({ AI_EMBED_MINUTE_LIMIT: "" }), { minute: 50, day: 1_000 }, "an empty value is unset");
  for (const env of [{ AI_EMBED_MINUTE_LIMIT: "0" }, { AI_EMBED_DAY_LIMIT: "1.5" }, { AI_EMBED_MINUTE_LIMIT: "lots" }, { AI_EMBED_DAY_LIMIT: "2000000" }, { AI_USAGE_PAUSED: "true" }]) {
    assert.throws(() => readEmbeddingUsageLimits(env), AiUsageUnavailableError, JSON.stringify(env));
  }
});

test("reserveEmbeddingUsage reserves the batch's items in the project's windows and maps the answer", async () => {
  const db = fakeResearchDb();
  await reserveEmbeddingUsage(db.client, 50, { minute: 50, day: 1000 });
  const reservation = db.requests.find((request) => request.path === "rpc/reserve_embedding_usage");
  assert.deepEqual(reservation?.body, { p_items: 50, p_minute_limit: 50, p_day_limit: 1000 }, "no account ID is sent: the project is charged");
  db.embedReservations.respond = () => 42;
  await assert.rejects(reserveEmbeddingUsage(db.client, 4, { minute: 50, day: 1000 }), (error: unknown) => error instanceof AiUsageLimitedError && error.retryAfterSeconds === 42);
  db.embedReservations.respond = () => -1;
  await assert.rejects(reserveEmbeddingUsage(db.client, 4, { minute: 50, day: 1000 }), AiUsageUnavailableError);
  await assert.rejects(reserveEmbeddingUsage(db.client, 51, { minute: 50, day: 1000 }), "more than the minute limit is refused before any request");
  assert.deepEqual(db.embedReservations.calls, [50, 4, 4]);
});

// -- The steps --------------------------------------------------------------------------------------------------------

test("embed, validate and publish: only non-reference children are embedded, in reserved batches of 50, then the paper is askable", async () => {
  const w = await chunked();
  const before = await askable(w);
  assert.deepEqual([before.status, before.step, before.readable, before.askable], ["queued", "embed", true, false]);
  const fake = fakeEmbedder();
  const events: Record<string, unknown>[] = [];
  const result = await run(w, indexHandlers(fake.embed, manualClock(), {}, (event) => events.push(event)));
  assert.deepEqual([result.outcome, result.stepsCompleted], ["succeeded", 3]);

  const n = w.embeddable.length;
  assert.ok(n > EMBED_BATCH_SIZE && n < 2 * EMBED_BATCH_SIZE, `the sample has ${n} embeddable children`);
  assert.ok(w.children.length - n > 0, "and reference children");
  assert.deepEqual(fake.calls.map((texts) => texts.length), [50, n - 50]);
  assert.deepEqual(w.db.embedReservations.calls, [50, n - 50], "one reservation per batch call, counting items");
  const first = w.embeddable.sort((a, b) => Number(a["ordinal"]) - Number(b["ordinal"]))[0];
  assert.equal(fake.calls[0][0], `title: A sample paper | text: ${String(first["context_header"])}\n${String(first["text"])}`);

  const { chunk_embeddings: embeddings, index_versions: versions, paper_versions: paperVersions } = w.db.tables;
  assert.equal(embeddings.length, n);
  assert.deepEqual(new Set(embeddings.map((row) => row["chunk_id"])), new Set(w.embeddable.map((row) => row["id"])), "no reference or parent chunk is embedded");
  assert.equal(versions.length, 1);
  assert.deepEqual([versions[0]["status"], versions[0]["embedding_space_id"], versions[0]["embedded_count"]], ["ready", "gemini-embedding-2@768", n]);
  assert.deepEqual([paperVersions[0]["active_index_version_id"], paperVersions[0]["active_build_id"], paperVersions[0]["status"]], [versions[0]["id"], versions[0]["build_id"], "ready"]);

  const after = await askable(w);
  assert.deepEqual([after.status, after.readable, after.askable, after.error], ["succeeded", true, true, null]);
  assert.deepEqual([after.progress.embedded, after.progress.total], [n, n]);
  assert.deepEqual(events.filter((event) => String(event["event"]).startsWith("ingestion_index")).map((event) => [event["event"], event["status"] ?? event["state"]]),
    [["ingestion_index_validated", "validating"], ["ingestion_index_publish", "published"]]);
});

test("Scenario 14: an embedding failure halfway leaves the paper not askable; the retry embeds only what is missing", async () => {
  const w = await chunked();
  const n = w.embeddable.length;
  const failing = fakeEmbedder({ 1: () => { throw new GeminiProviderError(503); } });
  const first = await run(w, indexHandlers(failing.embed));
  assert.equal(first.outcome, "retry");
  assert.equal(w.db.tables.chunk_embeddings.length, 50, "the first batch is stored");
  assert.deepEqual([w.job()["status"], w.job()["step"], w.job()["attempts"], w.job()["last_error_code"]], ["queued", "embed", 1, "EMBEDDING_PROVIDER_ERROR"]);
  const midway = await askable(w);
  assert.deepEqual([midway.readable, midway.askable, w.db.tables.paper_versions[0]["active_index_version_id"]], [true, false, null]);

  w.due();
  const retry = fakeEmbedder();
  const second = await run(w, indexHandlers(retry.embed));
  assert.equal(second.outcome, "succeeded");
  assert.deepEqual(retry.calls.map((texts) => texts.length), [n - 50], "only the missing chunks");
  assert.equal(w.db.tables.chunk_embeddings.length, n, "no duplicates");
  assert.equal(new Set(w.db.tables.chunk_embeddings.map((row) => row["chunk_id"])).size, n);
  assert.equal((await askable(w)).askable, true);
});

test("a database failure after a batch was embedded is retried, and the rerun re-embeds only the unstored batch", async () => {
  const w = await chunked();
  const n = w.embeddable.length;
  const fake = fakeEmbedder();
  w.db.embeddingFault.remaining = 1;
  const first = await run(w, indexHandlers(fake.embed));
  assert.deepEqual([first.outcome, w.job()["last_error_code"], w.db.tables.chunk_embeddings.length], ["retry", "STEP_ERROR", 0]);
  w.due();
  w.db.embeddingFault.remaining = 0;
  const again = fakeEmbedder();
  assert.equal((await run(w, indexHandlers(again.embed))).outcome, "succeeded");
  assert.deepEqual(again.calls.map((texts) => texts.length), [50, n - 50]);
});

test("pacing: with 50 items per clock minute the step sleeps to the next minute, never exceeding 100 items in any 60 s", async () => {
  const w = await chunked();
  const clock = manualClock(Date.UTC(2026, 10, 18, 12, 0, 40));
  const minuteCounts = new Map<number, number>();
  const reserved: { at: number; items: number }[] = [];
  w.db.embedReservations.respond = (items) => {
    const minute = Math.floor(clock.now() / 60_000);
    const used = minuteCounts.get(minute) ?? 0;
    if (used + items > 50) return Math.ceil(((minute + 1) * 60_000 - clock.now()) / 1000);
    minuteCounts.set(minute, used + items);
    reserved.push({ at: clock.now(), items });
    return 0;
  };
  // Another paper already used part of this minute.
  minuteCounts.set(Math.floor(clock.now() / 60_000), 10);
  const fake = fakeEmbedder();
  const result = await run(w, indexHandlers(fake.embed, clock), clock);
  assert.equal(result.outcome, "succeeded");
  assert.deepEqual(clock.sleeps, [20_000, 60_000], "sleeps to 12:01:00 and to 12:02:00");
  for (const { at } of reserved) {
    const inWindow = reserved.filter((other) => other.at > at - 60_000 && other.at <= at).reduce((sum, other) => sum + other.items, 0) + (at < Date.UTC(2026, 10, 18, 12, 1) ? 10 : 0);
    assert.ok(inWindow <= 100, `${inWindow} items in the 60 s up to ${new Date(at).toISOString()}`);
  }
  assert.equal(w.db.embedReservations.calls.length, 4, "two refused, two reserved");
});

test("F039: waiting for the daily budget defers without using attempts, however often it happens", async () => {
  const w = await chunked();
  w.db.embedReservations.respond = () => 3_600;
  const fake = fakeEmbedder();
  for (let i = 0; i < 8; i += 1) {
    w.due();
    const result = await run(w, indexHandlers(fake.embed));
    assert.equal(result.outcome, "defer");
    assert.deepEqual([w.job()["status"], w.job()["step"], w.job()["attempts"], w.job()["last_error_code"]], ["queued", "embed", 0, "EMBEDDING_DAILY_LIMIT"]);
  }
  const wait = Date.parse(String(w.job()["next_attempt_at"])) - Date.now();
  assert.ok(wait > 3_500_000 && wait <= 3_600_000, `next attempt in ${wait} ms`);
  assert.equal(fake.calls.length, 0, "no Gemini call without a reservation");
  const status = await askable(w);
  assert.deepEqual([status.status, status.askable, status.error], ["queued", false, null], "a deferred job is not an error");

  w.due();
  w.db.embedReservations.respond = () => 0;
  assert.equal((await run(w, indexHandlers(fake.embed))).outcome, "succeeded", "it completes once the budget resets");
});

test("progress before a long wait is recorded: the step completes back to embed, then defers with the count kept", async () => {
  const w = await chunked();
  let reservations = 0;
  w.db.embedReservations.respond = () => (reservations++ === 0 ? 0 : 3_600);
  const fake = fakeEmbedder();
  const result = await run(w, indexHandlers(fake.embed));
  assert.deepEqual([result.outcome, result.stepsCompleted], ["defer", 1]);
  assert.deepEqual([w.job()["step"], w.job()["attempts"], (w.job()["progress"] as Record<string, unknown>)["embedded"]], ["embed", 0, 50]);
  assert.equal(fake.calls.length, 1);
});

test("Gemini 429: the step sleeps through a short delay that fits its budget, and defers otherwise", async () => {
  const w = await chunked();
  const clock = manualClock();
  const once = fakeEmbedder({ 0: () => { throw new EmbeddingRateLimitedError(35_000); } });
  assert.equal((await run(w, indexHandlers(once.embed, clock), clock)).outcome, "succeeded");
  assert.deepEqual(clock.sleeps, [35_000]);
  assert.deepEqual(once.calls.map((texts) => texts.length), [50, 50, w.embeddable.length - 50], "the limited batch is sent again");

  const v = await chunked();
  const long = fakeEmbedder({ 0: () => { throw new EmbeddingRateLimitedError(MAX_IN_STEP_WAIT_MS + 1); } });
  const step = createEmbedStep({ embed: long.embed, env: {}, log: quiet, sleep: async () => assert.fail("no sleep") });
  await stepRejects(step(v.context()), "defer", "EMBEDDING_RATE_LIMITED");
  const short = fakeEmbedder({ 0: () => { throw new EmbeddingRateLimitedError(30_000); } });
  const nearDeadline = createEmbedStep({ embed: short.embed, env: {}, log: quiet, sleep: async () => assert.fail("no sleep") });
  await stepRejects(nearDeadline(v.context({ deadline: Date.now() + 65_000 })), "defer", "EMBEDDING_RATE_LIMITED");
});

test("operator problems defer for an hour; a rejected request is dead; provider and output errors are retried", async () => {
  const w = await chunked();
  const step = (embed: EmbedFunction, env: Record<string, string> = {}) => createEmbedStep({ embed, env, log: quiet })(w.context());
  const throwing = (error: Error): EmbedFunction => async () => { throw error; };
  const ok = fakeEmbedder().embed;
  await assert.rejects(step(ok, { AI_USAGE_PAUSED: "true" }), (error: unknown) => {
    assert.ok(error instanceof IngestionStepError);
    assert.deepEqual([error.failure.outcome, error.failure.code], ["defer", "AI_USAGE_PAUSED"]);
    const wait = Date.parse(error.failure.retryAt ?? "") - Date.now();
    assert.ok(wait > OPERATOR_DEFER_MS - 5_000 && wait <= OPERATOR_DEFER_MS);
    return true;
  });
  await stepRejects(step(ok, { AI_EMBED_MINUTE_LIMIT: "zero" }), "defer", "EMBEDDING_LIMITS_INVALID");
  await stepRejects(step(throwing(new GeminiConfigurationError())), "defer", "GEMINI_NOT_CONFIGURED");
  await stepRejects(step(throwing(new GeminiProviderError(403))), "defer", "GEMINI_AUTHENTICATION_FAILED");
  await stepRejects(step(throwing(new GeminiProviderError(400))), "dead", "EMBEDDING_REJECTED");
  await stepRejects(step(throwing(new GeminiProviderError(500))), "retry", "EMBEDDING_PROVIDER_ERROR");
  await stepRejects(step(throwing(new GeminiInvalidResponseError())), "retry", "EMBEDDING_INVALID_RESPONSE");
  await stepRejects(step(throwing(Object.assign(new Error("timeout"), { name: "TimeoutError" }))), "retry", "STEP_TIMEOUT");
  assert.equal(w.db.tables.paper_versions[0]["active_index_version_id"], null);
  const context = w.context();
  await stepRejects(createEmbedStep({ embed: ok, env: {}, log: quiet })({ ...context, job: { ...context.job, paperVersionId: null } }), "dead", "VERSION_MISSING");
});

test("without a ready chunk set embed goes back to chunk; a retired one without a published index is dead", async () => {
  const w = await chunked();
  const step = createEmbedStep({ embed: fakeEmbedder().embed, env: {}, log: quiet });
  w.db.tables.chunk_sets[0]["status"] = "building";
  assert.deepEqual(await step(w.context()), { nextStep: "chunk" });
  w.db.tables.chunk_sets[0]["status"] = "retired";
  await stepRejects(step(w.context()), "dead", "CHUNK_SET_RETIRED");
  assert.equal(w.db.tables.index_versions.length, 0);
});

test("nothing publishes with a missing vector: validate fails the job, a new job embeds the gap and publishes", async () => {
  const w = await chunked();
  const fake = fakeEmbedder();
  await run(w, { embed: createEmbedStep({ embed: fake.embed, env: {}, log: quiet }) });
  assert.equal(w.job()["step"], "validate");
  w.db.tables.chunk_embeddings.splice(3, 1);
  const result = await run(w, indexHandlers(fake.embed));
  assert.equal(result.outcome, "failed");
  assert.equal(w.db.tables.index_versions[0]["status"], "failed");
  const status = await askable(w);
  assert.deepEqual([status.status, status.askable, status.error?.code], ["failed", false, "INDEX_INCOMPLETE"]);
  assert.equal(w.db.tables.paper_versions[0]["active_index_version_id"], null);

  // The owner retries: a new job for the version (as submitPaper enqueues it) resumes at embed.
  Object.assign(w.job(), { status: "queued", step: "embed", attempts: 0, last_error_code: null });
  w.due();
  const gap = fakeEmbedder();
  assert.equal((await run(w, indexHandlers(gap.embed))).outcome, "succeeded");
  assert.deepEqual(gap.calls.map((texts) => texts.length), [1], "the failed version is reopened and only the gap is embedded");
  assert.equal((await askable(w)).askable, true);
});

test("publish refuses an incomplete version even when its status says validated (the SQL check), and is idempotent", async () => {
  const w = await chunked();
  const fake = fakeEmbedder();
  await run(w, { embed: createEmbedStep({ embed: fake.embed, env: {}, log: quiet }), validate: createValidateStep({ log: quiet }) });
  assert.deepEqual([w.job()["step"], w.db.tables.index_versions[0]["status"]], ["publish", "validating"]);
  const removed = w.db.tables.chunk_embeddings.pop();
  await stepRejects(createPublishStep({ log: quiet })(w.context()), "failed", "INDEX_INCOMPLETE");
  assert.equal(w.db.tables.paper_versions[0]["active_index_version_id"], null, "nothing was published");
  if (removed) w.db.tables.chunk_embeddings.push(removed);

  const publish = createPublishStep({ log: quiet });
  assert.deepEqual(await publish(w.context()), { nextStep: null });
  const active = w.db.tables.paper_versions[0]["active_index_version_id"];
  assert.deepEqual(await publish(w.context()), { nextStep: null }, "a duplicate run finds it already active");
  assert.equal(w.db.tables.paper_versions[0]["active_index_version_id"], active);

  const indexId = String(w.db.tables.index_versions[0]["id"]);
  const stale = await publishIndexVersion(w.db.client, indexId, null);
  assert.equal(stale.state, "already_active");
});

test("publish is compare-and-set: a stale expected pointer changes nothing; publishing before validation goes back to validate", async () => {
  const w = await chunked();
  await run(w, { embed: createEmbedStep({ embed: fakeEmbedder().embed, env: {}, log: quiet }) });
  const indexId = String(w.db.tables.index_versions[0]["id"]);
  assert.deepEqual(await createPublishStep({ log: quiet })(w.context()), { nextStep: "validate" }, "still building");
  await run(w, { validate: createValidateStep({ log: quiet }) });
  const other = "99999999-9999-4999-8999-999999999999";
  const conflict = await publishIndexVersion(w.db.client, indexId, other);
  assert.deepEqual([conflict.state, conflict.activeIndexVersionId], ["conflict", null]);
  assert.deepEqual([w.db.tables.index_versions[0]["status"], w.db.tables.paper_versions[0]["active_index_version_id"]], ["validating", null]);
  const published = await publishIndexVersion(w.db.client, indexId, null);
  assert.deepEqual([published.state, published.activeIndexVersionId, published.previousIndexVersionId], ["published", indexId, null]);
});

test("storeEmbeddings validates dimensions and finiteness before any request", async () => {
  const w = await chunked();
  const before = w.db.requests.length;
  const chunkId = String(w.embeddable[0]["id"]);
  const indexId = "88888888-8888-4888-8888-888888888888";
  await assert.rejects(storeEmbeddings(w.db.client, indexId, [{ chunkId, embedding: Array(DIMS - 1).fill(0.1) }]));
  await assert.rejects(storeEmbeddings(w.db.client, indexId, [{ chunkId, embedding: [...Array(DIMS - 1).fill(0.1), Number.NaN] }]));
  await assert.rejects(storeEmbeddings(w.db.client, indexId, []));
  await assert.rejects(storeEmbeddings(w.db.client, indexId, [{ chunkId: "x", embedding: Array(DIMS).fill(0.1) }]));
  assert.equal(w.db.requests.length, before);
});

test("a defer needs a retry time", () => {
  assert.throws(() => new IngestionStepError({ outcome: "defer", code: "EMBEDDING_QUOTA_WAIT" }));
  assert.equal(new IngestionStepError({ outcome: "defer", code: "EMBEDDING_QUOTA_WAIT", retryAt: new Date().toISOString() }).failure.outcome, "defer");
});
