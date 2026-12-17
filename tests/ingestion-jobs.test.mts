/** T0043 (ported to PostgreSQL in T0138): the job store and step loop on the real ingestion SQL functions. */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import type { Db } from "../src/lib/db.ts";
import {
  INGESTION_RUN_PATH, INGESTION_SIGNATURE_HEADER, IngestionStepError, MAX_LEASE_SECONDS,
  MIN_LEASE_SECONDS, MIN_STEP_BUDGET_MS, claimIngestionStep, completeIngestionStep, enqueueIngestionJob, failIngestionStep,
  getIngestionJobForUser, ingestionJobFromRow, ingestionRunUrl, isConfiguredSecret, kickIngestionJob, leaseSecondsFor,
  INGESTION_SIGNATURE_MAX_AGE_MS, listDueIngestionJobs, parseRunRequest, runSteps, signIngestionRun, verifyCronAuthorization, verifyIngestionRunSignature,
  type StepHandlers,
} from "../src/lib/ingestion/jobs.ts";
import { INGESTION_STEP_HANDLERS } from "../src/lib/ingestion/steps.ts";
import type { IngestionStep } from "../src/lib/research/contracts.ts";
import { dbError, select, seedUser, spyDb, testDb, type DbCall, type TestDb } from "./test-db.mts";

const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const userB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const paperId = "11111111-1111-4111-8111-111111111111";
const jobId = "55555555-5555-4555-8555-555555555555";
const otherJobId = "66666666-6666-4666-8666-666666666666";
const otherToken = "88888888-8888-4888-8888-888888888888";
const secret = "s".repeat(32);
const pipelineKey = "2401.12345|v2|doc-v1|chunk-v1|gemini-embedding-001-768";

type JobRow = Record<string, unknown> & { id: string; status: string; step: string; attempts: number; lease_token: string | null };
const jobRow = (overrides: Partial<JobRow> = {}): JobRow => ({
  id: jobId, paper_id: paperId, paper_version_id: null, requested_version: 2, pipeline_key: pipelineKey,
  status: "queued", step: "resolve", attempts: 0, max_attempts: 5, lease_token: null, lease_expires_at: null,
  next_attempt_at: "2026-11-17T12:00:00.123456+00:00", last_error_code: null, progress: {},
  created_at: "2026-11-17T12:00:00.123456+00:00", updated_at: "2026-11-17T12:00:00.123456+00:00", ...overrides,
});

type StoredJob = {
  id: string; status: string; step: string; attempts: number; lease_token: string | null; lease_expires_at: Date | null;
  next_attempt_at: Date; last_error_code: string | null; progress: Record<string, unknown>;
};

/** A fresh database with users A and B and the shared paper the jobs belong to. */
async function setup(t: { after: (fn: () => Promise<void>) => void }): Promise<TestDb> {
  const s = await testDb();
  t.after(s.close);
  await seedUser(s.pg, userA);
  await seedUser(s.pg, userB);
  await s.pg.query("insert into public.papers (id, arxiv_id) values ($1, '2401.12345')", [paperId]);
  return s;
}

/** A queued job (id {@link jobId}) at `resolve` that user A is attached to, then shaped by `columns`. */
async function seedJob(s: TestDb, columns: Record<string, unknown> = {}): Promise<string> {
  await s.pg.query("insert into public.ingestion_jobs (id, paper_id, requested_version, pipeline_key) values ($1, $2, 2, $3)", [jobId, paperId, pipelineKey]);
  await s.pg.query("insert into public.ingestion_job_requests (job_id, user_id) values ($1, $2)", [jobId, userA]);
  const entries = Object.entries(columns);
  if (entries.some(([column]) => !/^[a-z_]+$/.test(column))) throw new Error("Unexpected column name.");
  if (entries.length > 0) {
    // One statement, so the lease checks see the final row.
    const assignments = entries.map(([column], index) => `${column} = $${index + 2}`).join(", ");
    await s.pg.query(`update public.ingestion_jobs set ${assignments} where id = $1`, [jobId, ...entries.map(([, value]) => value)]);
  }
  return jobId;
}

/** A lease held by another worker: running, its own token, not expired. */
const leasedElsewhere = { status: "running", lease_token: otherToken, lease_expires_at: "2999-01-01T00:00:00Z" };

async function storedJob(s: TestDb, id = jobId): Promise<StoredJob> {
  const [row] = await select<StoredJob>(s.pg, "select * from public.ingestion_jobs where id = $1", [id]);
  assert.ok(row, "the job row exists");
  return row;
}

const rpcCalls = (calls: readonly DbCall[], fn: string) => calls.filter((call) => call.kind === "rpc" && call.target === fn);
const argOf = (call: DbCall | undefined, name: string): unknown => (call?.kind === "rpc" ? call.params[name] : undefined);

/** A clock that advances only when a test says so. */
function manualClock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => { now += ms; } };
}

const PIPELINE: IngestionStep[] = ["resolve", "download_pdf", "store"];
/** Handlers that walk the three-step test pipeline in order, recording each run. */
function pipelineHandlers(ran: string[], onRun: (step: IngestionStep) => void | Promise<void> = () => {}): StepHandlers {
  const handlers: StepHandlers = {};
  PIPELINE.forEach((step, index) => {
    handlers[step] = async ({ job, leaseToken }) => {
      ran.push(`${step}:${job.attempts}:${leaseToken.length}`);
      await onRun(step);
      return { nextStep: PIPELINE[index + 1] ?? null, progress: index === 2 ? { pdfStored: true } : {} };
    };
  });
  return handlers;
}

// -- Store functions -------------------------------------------------------------------------------------------

test("enqueue validates its input before any request and converges duplicate submissions on one job", async (t) => {
  const s = await setup(t);
  const spy = spyDb(s.db);
  const first = await enqueueIngestionJob(spy.db, { userId: userA, paperId, pipelineKey });
  assert.deepEqual({ ...first, jobId: "" }, { jobId: "", status: "queued", step: "resolve", created: true });
  assert.deepEqual(rpcCalls(spy.calls, "enqueue_ingestion_job").map((call) => call.params), [{
    p_user_id: userA, p_paper_id: paperId, p_pipeline_key: pipelineKey, p_requested_version: null, p_paper_version_id: null, p_first_step: "resolve",
  }]);
  assert.deepEqual(await enqueueIngestionJob(spy.db, { userId: userB, paperId, pipelineKey }), { ...first, created: false });
  assert.deepEqual(await enqueueIngestionJob(spy.db, { userId: userA, paperId, pipelineKey }), { ...first, created: false });
  assert.equal((await select(s.pg, "select id from public.ingestion_jobs")).length, 1);
  assert.deepEqual((await select<{ user_id: string }>(s.pg, "select user_id from public.ingestion_job_requests order by user_id")).map((row) => row.user_id), [userA, userB]);
  for (const bad of [{ userId: "x" }, { pipelineKey: "has space" }, { pipelineKey: "" }, { firstStep: "fetch" }, { requestedVersion: 0 }, { extra: 1 }]) {
    await assert.rejects(enqueueIngestionJob(spy.db, { userId: userA, paperId, pipelineKey, ...bad }), JSON.stringify(bad));
  }
  assert.equal(spy.calls.length, 3);
});

test("job rows: the lease token is dropped, and unknown statuses, steps or progress keys are rejected", () => {
  const job = ingestionJobFromRow(jobRow({ status: "running", lease_token: "77777777-7777-4777-8777-777777777777", progress: { pages: 3 } }));
  assert.equal(job.status, "running");
  assert.deepEqual(job.progress, { pages: 3 });
  assert.equal(Object.values(job).includes("77777777-7777-4777-8777-777777777777"), false);
  assert.throws(() => ingestionJobFromRow(jobRow({ status: "paused" })));
  assert.throws(() => ingestionJobFromRow(jobRow({ step: "fetch" })));
  assert.throws(() => ingestionJobFromRow(jobRow({ progress: { secretNote: "x" } })));
});

test("claim takes the lease with the token, bounded lease and offered steps; an empty step list makes no request", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  const token = "77777777-7777-4777-8777-777777777777";
  const spy = spyDb(s.db);
  const before = Date.now();
  const job = await claimIngestionStep(spy.db, jobId, token, 120, ["resolve", "store"]);
  assert.deepEqual([job?.id, job?.status, job?.attempts], [jobId, "running", 1]);
  assert.equal(Object.values(job ?? {}).includes(token), false, "the token is not part of the job");
  assert.deepEqual(rpcCalls(spy.calls, "claim_ingestion_step")[0]?.params, { p_job_id: jobId, p_token: token, p_lease_seconds: 120, p_steps: ["resolve", "store"] });
  const stored = await storedJob(s);
  assert.equal(stored.lease_token, token);
  const leaseMs = (stored.lease_expires_at?.getTime() ?? 0) - before;
  assert.ok(leaseMs > 110_000 && leaseMs < 130_000, `lease of ${leaseMs} ms`);
  assert.equal(await claimIngestionStep(spy.db, jobId, otherToken, 120, ["resolve"]), null, "a held lease is not claimed again");
  assert.equal(await claimIngestionStep(spy.db, jobId, token, 120, []), null);
  assert.equal(await claimIngestionStep(spy.db, "not-a-uuid", token, 120, ["resolve"]), null);
  await assert.rejects(claimIngestionStep(spy.db, jobId, token, MAX_LEASE_SECONDS + 1, ["resolve"]));
  assert.equal(spy.calls.length, 2);
});

test("a claim the database refuses is thrown, not read as idle", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  const spy = spyDb(s.db, (call) => (call.target === "claim_ingestion_step" ? dbError("57014", "canceling statement due to statement timeout") : null));
  await assert.rejects(claimIngestionStep(spy.db, jobId, otherToken, 120, ["resolve"]), (error: unknown) => (error as { code?: unknown }).code === "57014");
  assert.equal((await storedJob(s)).attempts, 0);
});

test("lease length is the remaining budget plus 30 s, within the database's bounds", () => {
  assert.equal(leaseSecondsFor(240_000), 270);
  assert.equal(leaseSecondsFor(0), MIN_LEASE_SECONDS);
  assert.equal(leaseSecondsFor(10_000_000), MAX_LEASE_SECONDS);
});

test("complete and fail return null for a stale token, change nothing, and validate what they write", async (t) => {
  const s = await setup(t);
  await seedJob(s, leasedElsewhere);
  const spy = spyDb(s.db);
  const token = "77777777-7777-4777-8777-777777777777";
  assert.equal(await completeIngestionStep(spy.db, jobId, token, { nextStep: "store", progress: { pages: 2 } }), null);
  assert.equal(await failIngestionStep(spy.db, jobId, token, { outcome: "retry", code: "ARXIV_UNAVAILABLE", retryAt: "2026-11-17T13:00:00Z" }), null);
  assert.deepEqual(spy.calls.map((call) => call.params), [
    { p_job_id: jobId, p_token: token, p_next_step: "store", p_progress: { pages: 2 }, p_paper_version_id: null },
    { p_job_id: jobId, p_token: token, p_outcome: "retry", p_error_code: "ARXIV_UNAVAILABLE", p_retry_at: "2026-11-17T13:00:00Z" },
  ]);
  const stored = await storedJob(s);
  assert.deepEqual([stored.status, stored.step, stored.lease_token, stored.last_error_code, stored.progress], ["running", "resolve", otherToken, null, {}]);
  await assert.rejects(completeIngestionStep(spy.db, jobId, token, { nextStep: "store", progress: { pages: -1 } }));
  await assert.rejects(failIngestionStep(spy.db, jobId, token, { outcome: "retry", code: "lower_case" }));
  await assert.rejects(failIngestionStep(spy.db, jobId, token, { outcome: "retry", code: "X".repeat(65) }));
  assert.equal(spy.calls.length, 2);
});

test("a user sees a job only when attached to it", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  const spy = spyDb(s.db);
  assert.equal((await getIngestionJobForUser(spy.db, userA, jobId))?.id, jobId);
  assert.equal(await getIngestionJobForUser(spy.db, userB, jobId), null);
  assert.equal(await getIngestionJobForUser(spy.db, userA, otherJobId), null);
  assert.equal(await getIngestionJobForUser(spy.db, userA, "not-a-uuid"), null);
  assert.equal(await getIngestionJobForUser(spy.db, "not-a-uuid", jobId), null);
  assert.equal(spy.calls.length, 3);
});

test("a returned row for a different job is never handed to the caller", async (t) => {
  const s = await setup(t);
  // The SQL filters by job ID; this guards the mapping against a function that ever answered another row.
  const wrong: Db = { ...s.db, rpc: async () => ({ data: [jobRow({ id: otherJobId })], error: null }) };
  assert.equal(await getIngestionJobForUser(wrong, userA, jobId), null);
});

test("due jobs are listed oldest first with their stale-lease flag; leased and future jobs are not", async (t) => {
  const s = await setup(t);
  await seedJob(s, { status: "running", step: "store", attempts: 2, lease_token: otherToken, lease_expires_at: "2026-01-01T00:00:00Z", next_attempt_at: "2026-01-01T00:00:00Z" });
  const second = await enqueueIngestionJob(s.db, { userId: userB, paperId, pipelineKey: `${pipelineKey}-b` });
  await s.pg.query("update public.ingestion_jobs set next_attempt_at = '2026-02-01T00:00:00Z' where id = $1", [second.jobId]);
  const future = await enqueueIngestionJob(s.db, { userId: userB, paperId, pipelineKey: `${pipelineKey}-c` });
  await s.pg.query("update public.ingestion_jobs set next_attempt_at = '2999-01-01T00:00:00Z' where id = $1", [future.jobId]);
  const leased = await enqueueIngestionJob(s.db, { userId: userB, paperId, pipelineKey: `${pipelineKey}-d` });
  await s.pg.query("update public.ingestion_jobs set status = 'running', lease_token = $2, lease_expires_at = '2999-01-01T00:00:00Z', next_attempt_at = '2026-01-01T00:00:00Z' where id = $1", [leased.jobId, otherToken]);
  const spy = spyDb(s.db);
  assert.deepEqual(await listDueIngestionJobs(spy.db, 100), [
    { jobId, step: "store", attempts: 2, staleLease: true },
    { jobId: second.jobId, step: "resolve", attempts: 0, staleLease: false },
  ]);
  assert.deepEqual(spy.calls[0]?.params, { p_limit: 100 });
  assert.equal((await listDueIngestionJobs(spy.db, 1)).length, 1);
  await assert.rejects(listDueIngestionJobs(spy.db, 101));
  assert.equal(spy.calls.length, 2);
});

// -- Step loop -------------------------------------------------------------------------------------------------

test("runSteps runs each step under its own fresh lease until the pipeline succeeds", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  const spy = spyDb(s.db);
  const clock = manualClock();
  const ran: string[] = [];
  const result = await runSteps(spy.db, jobId, pipelineHandlers(ran, () => clock.advance(5_000)), { deadline: clock.now() + 300_000, now: clock.now });

  assert.equal(result.outcome, "succeeded");
  assert.equal(result.stepsCompleted, 3);
  assert.deepEqual(ran, ["resolve:1:36", "download_pdf:1:36", "store:1:36"]);
  const stored = await storedJob(s);
  assert.deepEqual([stored.status, stored.progress, stored.lease_token], ["succeeded", { pdfStored: true }, null]);
  const claims = rpcCalls(spy.calls, "claim_ingestion_step");
  assert.equal(new Set(claims.map((call) => argOf(call, "p_token"))).size, 3, "every claim uses a new fencing token");
  assert.deepEqual(claims.map((call) => argOf(call, "p_lease_seconds")), [330, 325, 320]);
});

test("runSteps hands off when no more than 60 s of budget remains", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  const clock = manualClock();
  const ran: string[] = [];
  // The first step uses most of the budget, so the loop must stop before claiming the second.
  const result = await runSteps(s.db, jobId, pipelineHandlers(ran, () => clock.advance(240_000)), { deadline: clock.now() + 300_000, now: clock.now });
  assert.equal(result.outcome, "handoff");
  assert.equal(result.stepsCompleted, 1);
  const stored = await storedJob(s);
  assert.deepEqual([stored.status, stored.step], ["queued", "download_pdf"]);
  assert.equal(stored.lease_token, null, "no lease is held across the hand-off");

  const spy = spyDb(s.db);
  const short = await runSteps(spy.db, jobId, pipelineHandlers(ran), { deadline: clock.now() + MIN_STEP_BUDGET_MS, now: clock.now });
  assert.deepEqual([short.outcome, short.stepsCompleted], ["handoff", 0]);
  assert.equal(ran.length, 1);
  assert.equal(spy.calls.length, 0);
});

test("a resumed run continues from the stored step", async (t) => {
  const s = await setup(t);
  await seedJob(s, { step: "store" });
  const ran: string[] = [];
  const result = await runSteps(s.db, jobId, pipelineHandlers(ran), { deadline: Date.now() + 300_000 });
  assert.deepEqual([result.outcome, ran], ["succeeded", ["store:1:36"]]);
});

test("a step whose lease was taken over cannot complete, and the run stops", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  const spy = spyDb(s.db);
  const ran: string[] = [];
  const handlers = pipelineHandlers(ran, async () => {
    // Simulates the lease expiring mid-step and another worker re-claiming it.
    await s.pg.query("update public.ingestion_jobs set lease_token = $2, attempts = attempts + 1 where id = $1", [jobId, otherToken]);
  });
  const result = await runSteps(spy.db, jobId, handlers, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "lease_lost");
  assert.equal(result.stepsCompleted, 0);
  const stored = await storedJob(s);
  assert.equal(stored.step, "resolve", "the stale worker's result was not applied");
  assert.deepEqual([stored.status, stored.lease_token], ["running", otherToken]);
  assert.equal(rpcCalls(spy.calls, "claim_ingestion_step").length, 1);
});

test("a failure recorded after the lease was taken over is discarded too", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  const result = await runSteps(s.db, jobId, {
    resolve: async () => {
      await s.pg.query("update public.ingestion_jobs set lease_token = $2 where id = $1", [jobId, otherToken]);
      throw new IngestionStepError({ outcome: "failed", code: "NOT_FOUND" });
    },
  }, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "lease_lost");
  const stored = await storedJob(s);
  assert.deepEqual([stored.status, stored.last_error_code], ["running", null]);
});

test("an idle job (leased elsewhere, final, not due, or no handler for its step) makes one claim and stops", async (t) => {
  const s = await setup(t);
  for (const columns of [leasedElsewhere, { status: "succeeded" }, { next_attempt_at: "2999-01-01T00:00:00Z" }, { step: "embed" }]) {
    await s.pg.query("delete from public.ingestion_jobs");
    await seedJob(s, columns);
    const spy = spyDb(s.db);
    const result = await runSteps(spy.db, jobId, pipelineHandlers([]), { deadline: Date.now() + 300_000 });
    assert.deepEqual([result.outcome, result.stepsCompleted], ["idle", 0], JSON.stringify(columns));
    assert.equal(spy.calls.length, 1);
    assert.equal((await storedJob(s)).attempts, 0, "an idle claim uses no attempt");
  }
});

test("a crashed step with no attempts left is marked dead by the next claim", async (t) => {
  const s = await setup(t);
  await seedJob(s, { status: "running", attempts: 5, lease_token: otherToken, lease_expires_at: "2026-01-01T00:00:00Z" });
  const result = await runSteps(s.db, jobId, pipelineHandlers([]), { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "idle");
  const stored = await storedJob(s);
  assert.deepEqual([stored.status, stored.last_error_code, stored.lease_token], ["dead", "LEASE_EXPIRED", null]);
});

test("the shipped registry offers every Phase 1 step through publish, so a job at build_html is not claimed (T0048)", async (t) => {
  const shipped = ["resolve", "download_pdf", "download_html", "store", "build_pdf", "chunk", "embed", "validate", "publish"];
  assert.deepEqual(Object.keys(INGESTION_STEP_HANDLERS), shipped);
  const s = await setup(t);
  await seedJob(s, { step: "build_html" });
  const spy = spyDb(s.db);
  const result = await runSteps(spy.db, jobId, INGESTION_STEP_HANDLERS, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "idle");
  assert.deepEqual(spy.calls.map((call) => [call.target, argOf(call, "p_steps")]), [["claim_ingestion_step", shipped]]);
  assert.equal((await storedJob(s)).attempts, 0);
});

test("a deferred step is recorded with the defer outcome and its retry time, and gives its attempt back (F039)", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  const spy = spyDb(s.db);
  const retryAt = new Date(Date.now() + 60_000).toISOString();
  const result = await runSteps(spy.db, jobId, {
    resolve: async () => { throw new IngestionStepError({ outcome: "defer", code: "EMBEDDING_QUOTA_WAIT", retryAt }); },
  }, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "defer");
  const failed = rpcCalls(spy.calls, "fail_ingestion_step")[0];
  assert.deepEqual([argOf(failed, "p_outcome"), argOf(failed, "p_error_code"), argOf(failed, "p_retry_at")], ["defer", "EMBEDDING_QUOTA_WAIT", retryAt]);
  const stored = await storedJob(s);
  assert.deepEqual([stored.status, stored.attempts, stored.last_error_code], ["queued", 0, "EMBEDDING_QUOTA_WAIT"]);
  assert.equal(stored.next_attempt_at.toISOString(), retryAt);
});

test("step failures are recorded with the outcome the step chose", async (t) => {
  const s = await setup(t);
  const cases: { error: unknown; expected: { outcome: string; code: string; status: string } }[] = [
    { error: new IngestionStepError({ outcome: "failed", code: "NOT_FOUND" }), expected: { outcome: "failed", code: "NOT_FOUND", status: "failed" } },
    { error: new IngestionStepError({ outcome: "dead", code: "PDF_UNPARSEABLE" }), expected: { outcome: "dead", code: "PDF_UNPARSEABLE", status: "dead" } },
    { error: new TypeError("boom"), expected: { outcome: "retry", code: "STEP_ERROR", status: "queued" } },
  ];
  for (const { error, expected } of cases) {
    await s.pg.query("delete from public.ingestion_jobs");
    await seedJob(s);
    const spy = spyDb(s.db);
    const before = Date.now();
    const result = await runSteps(spy.db, jobId, { resolve: async () => { throw error; } }, { deadline: Date.now() + 300_000 });
    assert.equal(result.outcome, expected.outcome);
    const stored = await storedJob(s);
    assert.deepEqual([stored.status, stored.last_error_code, stored.lease_token], [expected.status, expected.code, null]);
    assert.equal(argOf(rpcCalls(spy.calls, "fail_ingestion_step")[0], "p_outcome"), expected.outcome);
    // A retry backs off 2^attempts × 30 s (one attempt used: 60 s).
    if (expected.outcome === "retry") assert.ok(stored.next_attempt_at.getTime() - before >= 55_000, "the retry backs off");
  }
});

test("a retry on the last attempt reports the job dead", async (t) => {
  const s = await setup(t);
  await seedJob(s, { attempts: 4 });
  const result = await runSteps(s.db, jobId, { resolve: async () => { throw new Error("transient"); } }, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "dead");
  assert.equal(result.job?.status, "dead");
  assert.equal((await storedJob(s)).status, "dead");
});

test("a malformed step result is a bug: the job goes dead with INVALID_STEP_RESULT", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  const handlers: StepHandlers = { resolve: async () => ({ nextStep: "fetch" as IngestionStep }) };
  const result = await runSteps(s.db, jobId, handlers, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "dead");
  const stored = await storedJob(s);
  assert.deepEqual([stored.status, stored.last_error_code], ["dead", "INVALID_STEP_RESULT"]);
});

test("a duplicate run of the same job after success is harmless", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  const ran: string[] = [];
  const handlers = pipelineHandlers(ran);
  await runSteps(s.db, jobId, handlers, { deadline: Date.now() + 300_000 });
  const again = await runSteps(s.db, jobId, handlers, { deadline: Date.now() + 300_000 });
  assert.equal(again.outcome, "idle");
  assert.equal(ran.length, 3);
  assert.equal((await storedJob(s)).status, "succeeded");
});

// -- Signed hand-off and cron authorization --------------------------------------------------------------------

test("run signatures: only the right secret, job and a fresh time verify, compared in constant time (T0119, F145)", () => {
  const at = 1_765_000_000_000;
  const signature = signIngestionRun(jobId, secret, at);
  assert.equal(signature, `${at}.${createHmac("sha256", secret).update(`${jobId}.${at}`).digest("hex")}`);
  assert.equal(verifyIngestionRunSignature(jobId, signature, secret, at), true);
  assert.equal(verifyIngestionRunSignature(jobId, signature, secret, at + INGESTION_SIGNATURE_MAX_AGE_MS), true);
  assert.equal(verifyIngestionRunSignature(otherJobId, signature, secret, at), false);
  assert.equal(verifyIngestionRunSignature(jobId, signIngestionRun(jobId, "t".repeat(32), at), secret, at), false);
  const [stamp, mac] = signature.split(".");
  const flipped = `${stamp}.${mac.slice(0, -1)}${mac.endsWith("0") ? "1" : "0"}`;
  for (const bad of [null, "", flipped, signature.toUpperCase(), `${stamp}.${mac.slice(0, 62)}`, `${signature}00`, `${stamp}.${"z".repeat(64)}`, mac, `${at + 1}.${mac}`, `x.${mac}`]) {
    assert.equal(verifyIngestionRunSignature(jobId, bad, secret, at), false, String(bad));
  }
  assert.equal(verifyIngestionRunSignature("not-a-uuid", signature, secret, at), false);
});

test("a captured run signature stops working after a few minutes (T0119, F145)", () => {
  const at = 1_765_000_000_000;
  const signature = signIngestionRun(jobId, secret, at);
  assert.equal(verifyIngestionRunSignature(jobId, signature, secret, at + INGESTION_SIGNATURE_MAX_AGE_MS + 1), false, "too old");
  assert.equal(verifyIngestionRunSignature(jobId, signature, secret, at - 60_001), false, "more than a minute in the future");
  assert.equal(verifyIngestionRunSignature(jobId, signature, secret, at - 30_000), true, "small clock skew is allowed");
  // The old format, an HMAC of the job id alone, is no longer accepted.
  assert.equal(verifyIngestionRunSignature(jobId, createHmac("sha256", secret).update(jobId).digest("hex"), secret, at), false);
});

test("an unset or short secret fails closed", () => {
  for (const unset of [undefined, "", " ".repeat(40), "short-secret"]) {
    assert.equal(isConfiguredSecret(unset), false);
    assert.throws(() => signIngestionRun(jobId, unset));
    assert.equal(verifyIngestionRunSignature(jobId, `${Date.now()}.${createHmac("sha256", unset ?? "").update(`${jobId}.${Date.now()}`).digest("hex")}`, unset), false);
    assert.equal(verifyCronAuthorization(`Bearer ${unset ?? ""}`, unset), false);
  }
});

test("cron authorization requires the exact bearer secret", () => {
  assert.equal(verifyCronAuthorization(`Bearer ${secret}`, secret), true);
  for (const bad of [null, "", secret, `bearer ${secret}`, `Bearer ${secret} `, `Bearer ${secret}x`, "Bearer "]) {
    assert.equal(verifyCronAuthorization(bad, secret), false, String(bad));
  }
});

test("the hand-off target comes only from Vercel system variables", () => {
  assert.equal(ingestionRunUrl({ VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "hugrpt.com", VERCEL_URL: "app-abc.vercel.app" }), `https://hugrpt.com${INGESTION_RUN_PATH}`);
  assert.equal(ingestionRunUrl({ VERCEL_ENV: "preview", VERCEL_PROJECT_PRODUCTION_URL: "hugrpt.com", VERCEL_URL: "app-git-x.vercel.app" }), `https://app-git-x.vercel.app${INGESTION_RUN_PATH}`);
  assert.equal(ingestionRunUrl({ VERCEL_ENV: "preview", VERCEL_URL: "evil.example/path?x" }), null);
  assert.equal(ingestionRunUrl({ NODE_ENV: "development", PORT: "3100" }), `http://localhost:3100${INGESTION_RUN_PATH}`);
  assert.equal(ingestionRunUrl({ NODE_ENV: "development", PORT: "abc" }), `http://localhost:3000${INGESTION_RUN_PATH}`);
  assert.equal(ingestionRunUrl({ NODE_ENV: "production" }), null);
});

test("a kick sends one signed POST and reports the outcome without throwing", async () => {
  const env = { VERCEL_ENV: "preview", VERCEL_URL: "app-git-x.vercel.app", INGESTION_HMAC_SECRET: secret, VERCEL_AUTOMATION_BYPASS_SECRET: "bypass-value" };
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  let status = 202;
  const fakeFetch: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response("{}", { status });
  };
  assert.equal(await kickIngestionJob(jobId, { env, fetch: fakeFetch }), "kicked");
  const headers = new Headers(calls[0].init?.headers);
  assert.equal(calls[0].url, `https://app-git-x.vercel.app${INGESTION_RUN_PATH}`);
  assert.equal(calls[0].init?.method, "POST");
  assert.equal(calls[0].init?.redirect, "error");
  assert.equal(calls[0].init?.body, JSON.stringify({ jobId }));
  // The kick signs with its own clock reading, so check that the header verifies rather than matching a second signature.
  assert.equal(verifyIngestionRunSignature(jobId, headers.get(INGESTION_SIGNATURE_HEADER), secret), true);
  assert.equal(headers.get("x-vercel-protection-bypass"), "bypass-value");

  status = 401;
  assert.equal(await kickIngestionJob(jobId, { env, fetch: fakeFetch }), "rejected");
  assert.equal(await kickIngestionJob(jobId, { env, fetch: async () => { throw new TypeError("network"); } }), "unreachable");
  assert.equal(await kickIngestionJob(jobId, { env: { ...env, INGESTION_HMAC_SECRET: "" }, fetch: fakeFetch }), "not_configured");
  assert.equal(await kickIngestionJob(jobId, { env: { INGESTION_HMAC_SECRET: secret }, fetch: fakeFetch }), "not_configured");
  assert.equal(calls.length, 2);
});

test("the run body must be exactly { jobId: <uuid> } and small", () => {
  assert.equal(parseRunRequest(JSON.stringify({ jobId })), jobId);
  for (const bad of ["", "not json", "null", JSON.stringify({ jobId: "x" }), JSON.stringify({ jobId, extra: 1 }), JSON.stringify({ jobId, pad: "x".repeat(300) })]) {
    assert.equal(parseRunRequest(bad), null, bad.slice(0, 40));
  }
});
