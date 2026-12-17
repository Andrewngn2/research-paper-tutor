/** T0141: the in-process ingestion runner and its sweep, on the real ingestion SQL functions. */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Db } from "../src/lib/db.ts";
import type { StepHandlers } from "../src/lib/ingestion/jobs.ts";
import {
  MAX_ROUNDS, ROUND_BUDGET_MS, driveIngestionJob, resetIngestionRunner, startIngestionJob, startIngestionScheduler, sweepIngestionJobs,
  type RunnerDeps,
} from "../src/lib/ingestion/local-runner.ts";
import { dbError, seedUser, select, spyDb, testDb, type TestDb } from "./test-db.mts";

const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const paperId = "11111111-1111-4111-8111-111111111111";
const jobId = "55555555-5555-4555-8555-555555555555";
const otherJobId = "66666666-6666-4666-8666-666666666666";

afterEach(() => resetIngestionRunner());

async function setup(t: { after: (fn: () => Promise<void>) => void }): Promise<TestDb> {
  const s = await testDb();
  t.after(s.close);
  await seedUser(s.pg, userA);
  await s.pg.query("insert into public.papers (id, arxiv_id) values ($1, '2401.12345')", [paperId]);
  return s;
}

async function seedJob(s: TestDb, id = jobId, version = 2): Promise<void> {
  await s.pg.query(
    "insert into public.ingestion_jobs (id, paper_id, requested_version, pipeline_key) values ($1, $2, $3, $4)",
    [id, paperId, version, `2401.12345|v${version}|doc-v1|chunk-v1|gemini-embedding-001-768`],
  );
  await s.pg.query("insert into public.ingestion_job_requests (job_id, user_id) values ($1, $2)", [id, userA]);
}

const status = async (s: TestDb, id = jobId) =>
  (await select<{ status: string; step: string }>(s.pg, "select status, step from public.ingestion_jobs where id = $1", [id]))[0];

/** resolve → download_pdf → store (done), each step advancing the clock by `stepMs`. */
function pipeline(ran: string[], clock: { advance: (ms: number) => void }, stepMs: number): StepHandlers {
  return {
    resolve: async () => { ran.push("resolve"); clock.advance(stepMs); return { nextStep: "download_pdf" }; },
    download_pdf: async () => { ran.push("download_pdf"); clock.advance(stepMs); return { nextStep: "store" }; },
    store: async () => { ran.push("store"); clock.advance(stepMs); return { nextStep: null, progress: { pdfStored: true } }; },
  };
}

function deps(db: Db, handlers: StepHandlers, clock = manualClock(), log: Array<Record<string, unknown>> = []): RunnerDeps & { log: (e: Record<string, unknown>) => void } {
  return { db: () => db, handlers: async () => handlers, now: clock.now, log: (event) => { log.push(event); } };
}

function manualClock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => { now += ms; } };
}

/** Waits until `check` passes (the runner works in the background). */
async function eventually(check: () => Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("a job that runs out of round budget continues in the next round until it succeeds", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  const clock = manualClock();
  const ran: string[] = [];
  const log: Array<Record<string, unknown>> = [];
  // Each step uses most of a round, so every round runs one step and ends in handoff.
  const result = await driveIngestionJob(jobId, deps(s.db, pipeline(ran, clock, ROUND_BUDGET_MS - 90_000), clock, log));
  assert.equal(result?.outcome, "succeeded");
  assert.deepEqual(ran, ["resolve", "download_pdf", "store"]);
  assert.equal((await status(s)).status, "succeeded");
  assert.deepEqual(log.map((event) => [event.event, event.outcome, event.stepsCompleted]), [["ingestion_run", "succeeded", 3]]);
});

test("a job still handing off after the round limit is left for the sweep", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  const clock = manualClock();
  const spy = spyDb(s.db);
  // The step never finishes in time: every round is too short to claim after the clock jumps.
  const handlers: StepHandlers = { resolve: async () => ({ nextStep: "resolve" }) };
  const jumpy = { now: () => { clock.advance(ROUND_BUDGET_MS); return clock.now(); } };
  const result = await driveIngestionJob(jobId, { ...deps(spy.db, handlers), now: jumpy.now });
  assert.equal(result?.outcome, "handoff");
  assert.equal(spy.calls.filter((call) => call.target === "claim_ingestion_step").length, 0);
  assert.ok(MAX_ROUNDS >= 2);
  assert.equal((await status(s)).status, "queued");
});

test("a database failure is logged, never thrown", async (t) => {
  const s = await setup(t);
  const log: Array<Record<string, unknown>> = [];
  const failing = spyDb(s.db, () => dbError("08006", "down")).db;
  assert.equal(await driveIngestionJob(jobId, deps(failing, { resolve: async () => ({ nextStep: null }) }, manualClock(), log)), null);
  assert.equal(log[0]?.event, "ingestion_run_failed");
  const broken: RunnerDeps = { ...deps(s.db, {}), db: () => { throw new Error("no DATABASE_URL"); } };
  assert.equal(await driveIngestionJob(jobId, broken), null);
  assert.equal(await sweepIngestionJobs({ ...broken, log: (event) => { log.push(event); } }), null);
  assert.equal(log.at(-1)?.event, "ingestion_sweep_failed");
});

test("startIngestionJob runs in the background and ignores a duplicate start", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  const clock = manualClock();
  const ran: string[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const handlers = pipeline(ran, clock, 1_000);
  const slow: StepHandlers = { ...handlers, resolve: async (context) => { await gate; return handlers.resolve!(context); } };
  const d = deps(s.db, slow, clock);
  assert.equal(startIngestionJob(jobId, d), "started");
  assert.equal(startIngestionJob(jobId, d), "already_running");
  release();
  await eventually(async () => (await status(s)).status === "succeeded");
  assert.deepEqual(ran, ["resolve", "download_pdf", "store"]);
  await eventually(async () => startIngestionJob(jobId, d) === "started");
});

test("the sweep starts every due job, which is how a restart resumes stuck work", async (t) => {
  const s = await setup(t);
  await seedJob(s);
  await seedJob(s, otherJobId, 3);
  // A lease left behind by a server that stopped mid-step.
  await s.pg.query("update public.ingestion_jobs set status = 'running', lease_token = gen_random_uuid(), lease_expires_at = now() - interval '1 minute' where id = $1", [otherJobId]);
  const clock = manualClock();
  const ran: string[] = [];
  const log: Array<Record<string, unknown>> = [];
  const summary = await sweepIngestionJobs(deps(s.db, pipeline(ran, clock, 1_000), clock, log));
  assert.deepEqual(summary, { due: 2, started: 2 });
  await eventually(async () => (await status(s)).status === "succeeded" && (await status(s, otherJobId)).status === "succeeded");
  assert.deepEqual(log.find((event) => event.event === "ingestion_sweep"), { event: "ingestion_sweep", due: 2, staleLeases: 1, started: 2 });
});

test("the scheduler starts once per process", async (t) => {
  const s = await setup(t);
  const d = deps(s.db, {});
  assert.equal(startIngestionScheduler(d), true);
  assert.equal(startIngestionScheduler(d), false);
  resetIngestionRunner();
  assert.equal(startIngestionScheduler(d), true);
  // Let the immediate sweep finish before the database closes.
  await new Promise((resolve) => setTimeout(resolve, 50));
});
