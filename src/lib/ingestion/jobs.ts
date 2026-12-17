/**
 * The ingestion job runner (T0043; plan §5.4, §9.2, §9.5, ADR-09): shared jobs with leased, fenced steps, a
 * time-budgeted step loop. `local-runner.ts` drives jobs in this server process (T0141; a signed HTTP hand-off
 * between serverless invocations before).
 *
 * Server-only: the store functions take the database from `getDb()` as a parameter (as `papers-store.ts` does)
 * so tests can pass a test database. The race-safe and fencing logic lives in the SQL functions of
 * migration `20261117130000_ingestion_jobs.sql`; this module validates inputs and maps rows to domain types.
 *
 * Step handlers are injected. The shipped registry is `INGESTION_STEP_HANDLERS` in `steps.ts`, kept apart so this
 * module does not import the steps that import it; T0044 registers `resolve`, and later tickets add the rest. A step
 * handler must be idempotent: it checks for its own output by unique key, so a duplicate run after a lost lease is
 * harmless (§5.4).
 */
import { randomUUID } from "node:crypto";
import type { Db } from "../db.ts";
import { z } from "zod";
import {
  ApiErrorSchema, IngestionJobStatusSchema, IngestionStatusSchema, IngestionStepSchema, UuidSchema,
  type IngestionJobStatus, type IngestionStep,
} from "../research/contracts.ts";

/** A step is claimed only while the round has more than this much time left; otherwise the round ends in `handoff`. */
export const MIN_STEP_BUDGET_MS = 60_000;
/** The lease outlives the round's remaining budget by this much (§9.2: step budget + 30 s). */
export const LEASE_GRACE_SECONDS = 30;
/** Matches the bounds `claim_ingestion_step` accepts. */
export const MIN_LEASE_SECONDS = 30;
export const MAX_LEASE_SECONDS = 900;
/** Matches the sweep function's cap. */
export const MAX_SWEEP_JOBS = 100;

export const IngestionProgressSchema = IngestionStatusSchema.shape.progress;
export type IngestionProgress = z.infer<typeof IngestionProgressSchema>;
const ErrorCodeSchema = ApiErrorSchema.shape.code.max(64);
/** Printable ASCII without spaces, as the migration's check requires. */
const PipelineKeySchema = z.string().min(1).max(300).regex(/^[!-~]+$/);

/** A job as server code sees it. The lease token is deliberately not part of it. */
export type IngestionJob = {
  id: string;
  paperId: string;
  paperVersionId: string | null;
  requestedVersion: number | null;
  pipelineKey: string;
  status: IngestionJobStatus;
  step: IngestionStep;
  attempts: number;
  maxAttempts: number;
  leaseExpiresAt: string | null;
  nextAttemptAt: string;
  lastErrorCode: string | null;
  progress: IngestionProgress;
  createdAt: string;
  updatedAt: string;
};

const timestampSchema = z.string().min(1);
const jobRow = z.object({
  id: UuidSchema, paper_id: UuidSchema, paper_version_id: UuidSchema.nullable(), requested_version: z.int().positive().nullable(),
  pipeline_key: z.string(), status: IngestionJobStatusSchema, step: IngestionStepSchema,
  attempts: z.int().min(0), max_attempts: z.int().min(1), lease_expires_at: timestampSchema.nullable(),
  next_attempt_at: timestampSchema, last_error_code: z.string().nullable(), progress: IngestionProgressSchema,
  created_at: timestampSchema, updated_at: timestampSchema,
});

export function ingestionJobFromRow(value: unknown): IngestionJob {
  const row = jobRow.parse(value);
  return {
    id: row.id, paperId: row.paper_id, paperVersionId: row.paper_version_id, requestedVersion: row.requested_version,
    pipelineKey: row.pipeline_key, status: row.status, step: row.step, attempts: row.attempts, maxAttempts: row.max_attempts,
    leaseExpiresAt: row.lease_expires_at, nextAttemptAt: row.next_attempt_at, lastErrorCode: row.last_error_code,
    progress: row.progress, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

/** Zero or one job from a `setof ingestion_jobs` function. */
function optionalJob(data: unknown): IngestionJob | null {
  const rows = z.array(z.unknown()).max(1).parse(data);
  return rows.length === 0 ? null : ingestionJobFromRow(rows[0]);
}

// ---------------------------------------------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------------------------------------------

export const EnqueueInputSchema = z.strictObject({
  userId: UuidSchema,
  paperId: UuidSchema,
  pipelineKey: PipelineKeySchema,
  requestedVersion: z.int().min(1).max(2_147_483_647).nullable().default(null),
  paperVersionId: UuidSchema.nullable().default(null),
  firstStep: IngestionStepSchema.default("resolve"),
});
export type EnqueueInput = z.input<typeof EnqueueInputSchema>;
export type EnqueuedJob = { jobId: string; status: IngestionJobStatus; step: IngestionStep; created: boolean };
const enqueuedRow = z.object({ job_id: UuidSchema, status: IngestionJobStatusSchema, step: IngestionStepSchema, created: z.boolean() });

/**
 * Returns the active job for the pipeline key, creating it on first use, and attaches the account to it privately.
 * Duplicate and concurrent submissions converge on one active job; exactly one caller sees `created: true`.
 * `input` is an {@link EnqueueInput}; it is validated here, so anything else is rejected before any request.
 */
export async function enqueueIngestionJob(db: Db, input: unknown): Promise<EnqueuedJob> {
  const value = EnqueueInputSchema.parse(input);
  const { data, error } = await db.rpc("enqueue_ingestion_job", {
    p_user_id: value.userId, p_paper_id: value.paperId, p_pipeline_key: value.pipelineKey,
    p_requested_version: value.requestedVersion, p_paper_version_id: value.paperVersionId, p_first_step: value.firstStep,
  });
  if (error) throw error;
  const row = z.array(enqueuedRow).length(1).parse(data)[0];
  return { jobId: row.job_id, status: row.status, step: row.step, created: row.created };
}

/** Lease length for a claim made with `remainingMs` of invocation budget left (§9.2: step budget + 30 s). */
export function leaseSecondsFor(remainingMs: number): number {
  const seconds = Math.ceil(Math.max(remainingMs, 0) / 1000) + LEASE_GRACE_SECONDS;
  return Math.min(Math.max(seconds, MIN_LEASE_SECONDS), MAX_LEASE_SECONDS);
}

/**
 * Takes the lease on the job's current step under a fresh fencing token. Returns null when the job is not active,
 * not due, leased by another worker, its step is not in `steps`, or the claim found a crashed step with no attempts
 * left (the job is then dead).
 */
export async function claimIngestionStep(
  db: Db, jobId: string, token: string, leaseSeconds: number, steps: readonly IngestionStep[],
): Promise<IngestionJob | null> {
  if (!UuidSchema.safeParse(jobId).success || steps.length === 0) return null;
  const { data, error } = await db.rpc("claim_ingestion_step", {
    p_job_id: jobId, p_token: UuidSchema.parse(token),
    p_lease_seconds: z.int().min(MIN_LEASE_SECONDS).max(MAX_LEASE_SECONDS).parse(leaseSeconds),
    p_steps: z.array(IngestionStepSchema).parse(steps),
  });
  if (error) throw error;
  return optionalJob(data);
}

/** What a step reports when it finished. `nextStep: null` ends the pipeline (the job succeeds). */
export const StepResultSchema = z.strictObject({
  nextStep: IngestionStepSchema.nullable(),
  progress: IngestionProgressSchema.default({}),
  /** The resolved paper version, recorded on the job (the `resolve` step). */
  paperVersionId: UuidSchema.optional(),
});
export type StepResult = z.input<typeof StepResultSchema>;

/** Finishes the leased step. Returns null when the token no longer holds the lease (fencing). */
export async function completeIngestionStep(db: Db, jobId: string, token: string, result: StepResult): Promise<IngestionJob | null> {
  const value = StepResultSchema.parse(result);
  const { data, error } = await db.rpc("complete_ingestion_step", {
    p_job_id: UuidSchema.parse(jobId), p_token: UuidSchema.parse(token), p_next_step: value.nextStep,
    p_progress: value.progress, p_paper_version_id: value.paperVersionId ?? null,
  });
  if (error) throw error;
  return optionalJob(data);
}

/**
 * `retry`, `failed` and `dead` are failures. `defer` (T0048, F039) is not: the step is waiting for a quota or a reset
 * (for example the embedding budget), so the job waits until `retryAt` and the attempt is given back.
 */
export const FailureOutcomeSchema = z.enum(["retry", "failed", "dead", "defer"]);
export type FailureOutcome = z.infer<typeof FailureOutcomeSchema>;
export const StepFailureSchema = z.strictObject({
  outcome: FailureOutcomeSchema,
  code: ErrorCodeSchema,
  /**
   * For `retry`: the earliest next attempt, for example from Retry-After. For `defer`: required, when to try again.
   * The database caps both at one day.
   */
  retryAt: z.iso.datetime({ offset: true }).optional(),
}).refine((failure) => failure.outcome !== "defer" || failure.retryAt !== undefined, { message: "defer needs retryAt.", path: ["retryAt"] });
export type StepFailure = z.infer<typeof StepFailureSchema>;

/**
 * Records a failed attempt of the leased step: `retry` backs off for least(2^attempts × 30 s, 1 h) and goes dead at
 * max attempts; `failed` and `dead` are final; `defer` queues the job until `retryAt` without using an attempt
 * (migration `20261118140000_embeddings_index.sql`). Returns null when the token no longer holds the lease (fencing).
 */
export async function failIngestionStep(db: Db, jobId: string, token: string, failure: StepFailure): Promise<IngestionJob | null> {
  const value = StepFailureSchema.parse(failure);
  const { data, error } = await db.rpc("fail_ingestion_step", {
    p_job_id: UuidSchema.parse(jobId), p_token: UuidSchema.parse(token), p_outcome: value.outcome,
    p_error_code: value.code, p_retry_at: value.retryAt ?? null,
  });
  if (error) throw error;
  return optionalJob(data);
}

/**
 * §9.5: the job as this account may see it, or null when the account is not attached to it (or either ID is
 * malformed). Status routes must look jobs up only through this function and answer 404 for null.
 */
export async function getIngestionJobForUser(db: Db, userId: string, jobId: string): Promise<IngestionJob | null> {
  if (!UuidSchema.safeParse(userId).success || !UuidSchema.safeParse(jobId).success) return null;
  const { data, error } = await db.rpc("get_ingestion_job_for_user", { p_user_id: userId, p_job_id: jobId });
  if (error) throw error;
  const job = optionalJob(data);
  return job && job.id === jobId ? job : null;
}

export type DueJob = { jobId: string; step: IngestionStep; attempts: number; staleLease: boolean };
const dueRow = z.object({ job_id: UuidSchema, step: IngestionStepSchema, attempts: z.int().min(0), stale_lease: z.boolean() });

/** Active jobs that are due and unleased, or whose lease expired, oldest due first. */
export async function listDueIngestionJobs(db: Db, limit: number): Promise<DueJob[]> {
  const { data, error } = await db.rpc("list_due_ingestion_jobs", { p_limit: z.int().min(1).max(MAX_SWEEP_JOBS).parse(limit) });
  if (error) throw error;
  return z.array(dueRow).max(MAX_SWEEP_JOBS).parse(data)
    .map((row) => ({ jobId: row.job_id, step: row.step, attempts: row.attempts, staleLease: row.stale_lease }));
}

// ---------------------------------------------------------------------------------------------------------------
// Step loop
// ---------------------------------------------------------------------------------------------------------------

/** A step handler throws this to choose how its failure is recorded. Any other error is retried as `STEP_ERROR`. */
export class IngestionStepError extends Error {
  // Explicit fields rather than parameter properties, so Node's type-stripping test runner can load this file.
  readonly failure: StepFailure;

  constructor(failure: StepFailure, message = failure.code) {
    super(message);
    this.name = "IngestionStepError";
    this.failure = StepFailureSchema.parse(failure);
  }
}

export type StepContext = {
  db: Db;
  /** The job as claimed: `step` is the step to run and `attempts` includes this attempt. */
  job: IngestionJob;
  /** The fencing token for this attempt, for steps that fence their own writes. */
  leaseToken: string;
  /** Epoch milliseconds by which the step should have finished. */
  deadline: number;
};
export type StepHandler = (context: StepContext) => Promise<StepResult>;
export type StepHandlers = Partial<Record<IngestionStep, StepHandler>>;

export type RunBudget = {
  /** Epoch milliseconds when the invocation's duration limit is reached. */
  deadline: number;
  now?: () => number;
};

export type RunOutcome =
  /** Nothing to claim: not due, leased elsewhere, final, no handler for its step, or just marked dead by the claim. */
  | "idle"
  | "succeeded"
  /** The step was recorded as failed with this outcome. */
  | "retry" | "failed" | "dead"
  /** The step is waiting for a quota or a reset; the job resumes at its next attempt time, from a poll or the sweep. */
  | "defer"
  /** Another worker holds the lease now; this worker's result was discarded. */
  | "lease_lost"
  /** The budget ran low with the job still active; continue it in a fresh invocation. */
  | "handoff";
export type RunResult = { outcome: RunOutcome; stepsCompleted: number; job: IngestionJob | null };

function failureFor(error: unknown): StepFailure {
  return error instanceof IngestionStepError ? error.failure : { outcome: "retry", code: "STEP_ERROR" };
}

/**
 * Claims and runs the job's steps one at a time while more than {@link MIN_STEP_BUDGET_MS} of budget remains. Each
 * step runs under its own lease and fencing token, and its result is kept only if that token still holds the lease.
 * Returns `handoff` when the budget runs low with work left; the caller then starts another round (`local-runner.ts`).
 */
export async function runSteps(db: Db, jobId: string, handlers: StepHandlers, budget: RunBudget): Promise<RunResult> {
  const now = budget.now ?? Date.now;
  const steps = IngestionStepSchema.options.filter((step) => handlers[step] !== undefined);
  let stepsCompleted = 0;
  let last: IngestionJob | null = null;

  while (budget.deadline - now() > MIN_STEP_BUDGET_MS) {
    const token = randomUUID();
    const job = await claimIngestionStep(db, jobId, token, leaseSecondsFor(budget.deadline - now()), steps);
    if (!job) return { outcome: "idle", stepsCompleted, job: last };
    const handler = handlers[job.step];
    if (!handler) throw new Error(`No handler for claimed step ${job.step}.`);

    let result: StepResult;
    try {
      const returned = await handler({ db, job, leaseToken: token, deadline: budget.deadline });
      const parsed = StepResultSchema.safeParse(returned);
      // A malformed result is a bug in the step, so retrying cannot help (§5.4: failure = bug → dead).
      if (!parsed.success) throw new IngestionStepError({ outcome: "dead", code: "INVALID_STEP_RESULT" });
      result = parsed.data;
    } catch (error: unknown) {
      const failure = failureFor(error);
      const failed = await failIngestionStep(db, jobId, token, failure);
      if (!failed) return { outcome: "lease_lost", stepsCompleted, job: last };
      return { outcome: failed.status === "dead" ? "dead" : failure.outcome, stepsCompleted, job: failed };
    }

    const completed = await completeIngestionStep(db, jobId, token, result);
    if (!completed) return { outcome: "lease_lost", stepsCompleted, job: last };
    stepsCompleted += 1;
    last = completed;
    if (completed.status === "succeeded") return { outcome: "succeeded", stepsCompleted, job: completed };
  }
  return { outcome: "handoff", stepsCompleted, job: last };
}
