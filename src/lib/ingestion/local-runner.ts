/**
 * Runs ingestion jobs inside this server process (T0141). A hosted deployment continued long jobs through signed
 * HTTP hand-offs between serverless invocations and a daily Vercel Cron sweep; a local server simply keeps working.
 *
 * - {@link startIngestionJob} runs a job's steps in the background, round after round, until it finishes, fails or
 *   waits (for a quota reset, say). It never throws.
 * - {@link sweepIngestionJobs} starts every job that is due, including one whose lease expired because the server
 *   stopped mid-step; {@link startIngestionScheduler} runs it when the server starts and every 10 minutes.
 *
 * Each step still runs under its database lease and fencing token, so a duplicate start (a status poll racing the
 * sweep, two server processes) cannot run a step twice; the in-memory set only avoids pointless claims.
 */
import { getDb, type Db } from "../db.ts";
import { listDueIngestionJobs, MAX_LEASE_SECONDS, MAX_SWEEP_JOBS, runSteps, type RunResult, type StepHandlers } from "./jobs.ts";

/**
 * One round's budget. A step's lease lasts the round's remaining budget plus 30 s, so a job interrupted by a server
 * stop is due again (to the next sweep or status poll) at most about 5.5 minutes later.
 */
export const ROUND_BUDGET_MS = 5 * 60_000;
/** A job that is still `handoff` after this many rounds (100 minutes of steps) waits for the next sweep. */
export const MAX_ROUNDS = 20;
/** How often the scheduler sweeps for due jobs. */
export const SWEEP_INTERVAL_MS = 10 * 60_000;
/** At most this many jobs run at once; further jobs queue in memory. */
export const MAX_CONCURRENT_JOBS = 2;

if (ROUND_BUDGET_MS / 1000 > MAX_LEASE_SECONDS) throw new Error("ROUND_BUDGET_MS must fit in a lease.");

export type RunnerDeps = {
  db: () => Db;
  handlers: () => Promise<StepHandlers>;
  now: () => number;
  log: (event: Record<string, unknown>) => void;
};

type RunnerState = { active: Set<string>; queue: string[]; running: number; scheduler: ReturnType<typeof setInterval> | null };

const STATE_KEY = Symbol.for("hugrpt.ingestion-runner");

/** One state per process, kept on globalThis so `next dev` module reloads do not start a second runner. */
function state(): RunnerState {
  const holder = globalThis as typeof globalThis & { [STATE_KEY]?: RunnerState };
  holder[STATE_KEY] ??= { active: new Set(), queue: [], running: 0, scheduler: null };
  return holder[STATE_KEY];
}

const defaultDeps: RunnerDeps = {
  db: getDb,
  // Imported lazily: the step registry pulls in pdf.js and the embedding client, which the scheduler start does not need.
  handlers: async () => (await import("./steps.ts")).INGESTION_STEP_HANDLERS,
  now: Date.now,
  log: (event) => console.warn(JSON.stringify(event)),
};

/** Runs rounds until the job leaves `handoff`, or {@link MAX_ROUNDS} is reached. Never throws. */
export async function driveIngestionJob(jobId: string, deps: RunnerDeps = defaultDeps): Promise<RunResult | null> {
  const startedAt = deps.now();
  let stepsCompleted = 0;
  try {
    const db = deps.db();
    const handlers = await deps.handlers();
    let result: RunResult | null = null;
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      result = await runSteps(db, jobId, handlers, { deadline: deps.now() + ROUND_BUDGET_MS, now: deps.now });
      stepsCompleted += result.stepsCompleted;
      if (result.outcome !== "handoff") break;
    }
    deps.log({ event: "ingestion_run", jobId, outcome: result?.outcome ?? "idle", stepsCompleted, durationMs: deps.now() - startedAt });
    return result;
  } catch (error: unknown) {
    // The lease expires on its own, so the next poll or sweep retries the step.
    deps.log({ event: "ingestion_run_failed", jobId, stepsCompleted, error: error instanceof Error ? error.name : "unknown" });
    return null;
  }
}

function pump(deps: RunnerDeps): void {
  const runner = state();
  while (runner.running < MAX_CONCURRENT_JOBS && runner.queue.length) {
    const jobId = runner.queue.shift();
    if (jobId === undefined) break;
    runner.running += 1;
    void driveIngestionJob(jobId, deps).finally(() => {
      runner.running -= 1;
      runner.active.delete(jobId);
      pump(deps);
    });
  }
}

/**
 * Starts the job in the background unless this process is already running or queueing it. Returns at once.
 */
export function startIngestionJob(jobId: string, deps: RunnerDeps = defaultDeps): "started" | "already_running" {
  const runner = state();
  if (runner.active.has(jobId)) return "already_running";
  runner.active.add(jobId);
  runner.queue.push(jobId);
  pump(deps);
  return "started";
}

/** Starts every due job (at most {@link MAX_SWEEP_JOBS}). Never throws; a database error is logged and skipped. */
export async function sweepIngestionJobs(deps: RunnerDeps = defaultDeps): Promise<{ due: number; started: number } | null> {
  try {
    const due = await listDueIngestionJobs(deps.db(), MAX_SWEEP_JOBS);
    const started = due.filter((job) => startIngestionJob(job.jobId, deps) === "started").length;
    if (due.length) deps.log({ event: "ingestion_sweep", due: due.length, staleLeases: due.filter((job) => job.staleLease).length, started });
    return { due: due.length, started };
  } catch (error: unknown) {
    deps.log({ event: "ingestion_sweep_failed", error: error instanceof Error ? error.name : "unknown" });
    return null;
  }
}

/** Sweeps now and every {@link SWEEP_INTERVAL_MS}; a second call in the same process does nothing. */
export function startIngestionScheduler(deps: RunnerDeps = defaultDeps): boolean {
  const runner = state();
  if (runner.scheduler) return false;
  runner.scheduler = setInterval(() => void sweepIngestionJobs(deps), SWEEP_INTERVAL_MS);
  runner.scheduler.unref();
  void sweepIngestionJobs(deps);
  return true;
}

/** For tests: stops the scheduler and forgets queued jobs (running ones finish on their own). */
export function resetIngestionRunner(): void {
  const runner = state();
  if (runner.scheduler) clearInterval(runner.scheduler);
  runner.scheduler = null;
  runner.queue.length = 0;
  runner.active.clear();
}
