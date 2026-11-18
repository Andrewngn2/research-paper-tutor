/**
 * The `embed` step (T0048; plan §5.4, §6.3): embeds the version's chunk set in the embedding space
 * (`gemini-embedding-2@768`), batch by batch, and hands the job on to `validate`.
 *
 * **What is embedded.** Child chunks that are not references (T0048 decision 1: reference chunks stay findable
 * through full-text search, which saves about 40% of the embedding quota; parents are never embedded, §6.2). The
 * database refuses an embedding for any other chunk.
 *
 * **Resumable and idempotent (§5.4).** The index version for `(chunk set, space)` is get-or-create, and each run asks
 * the database for the children still missing an embedding, so a run after a partial failure embeds only those. A
 * batch is stored in one statement that keeps existing rows, so a duplicate run after a lost lease is harmless.
 *
 * **Quota-aware (T0048 decision 2).** Each batch reserves its items in the project's embedding budget first
 * (`reserve_embedding_usage`, one request per item, as Gemini counts them), in batches of at most
 * {@link EMBED_BATCH_SIZE}. With the default 50 items per clock minute, any rolling 60 s sees at most 100 items, the
 * measured free-tier limit. When the budget or Gemini (429) asks for a short wait that fits in the invocation, the
 * step sleeps; otherwise it stops: with progress made, it completes back to `embed` (the runner continues, or hands
 * off to a fresh invocation); without progress, it defers until the reset (`defer`: no attempt is used, F039).
 *
 * Failures: no ready chunk set → back to `chunk`; a retired chunk set without a published index version →
 * `dead: CHUNK_SET_RETIRED`; the usage pause, invalid limits, a missing key or a
 * rejected key → defer one hour (an operator fix, not a paper problem); Gemini 400 → `dead: EMBEDDING_REJECTED`;
 * 5xx, invalid output, timeouts and database errors → retry with backoff.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { AiUsageLimitedError, AiUsageUnavailableError, readEmbeddingUsageLimits, type EmbeddingUsageLimits } from "../ai-usage-policy.ts";
import { GeminiConfigurationError, GeminiInvalidResponseError, GeminiProviderError } from "../gemini-errors.ts";
import { findDocumentBuild } from "../document/build-store.ts";
import { PDF_BUILDER_VERSION } from "../document/pdf-structure.ts";
import { CHUNKER_VERSION } from "../retrieval/chunker.ts";
import { findChunkSet } from "../retrieval/chunk-store.ts";
import { EmbeddingRateLimitedError, GEMINI_EMBEDDING_SPACE, documentEmbeddingText } from "../retrieval/embeddings.ts";
import { ensureIndexVersion, findIndexVersion, listMissingEmbeddings, reserveEmbeddingUsage, storeEmbeddings } from "../retrieval/index-store.ts";
import { loadPdfSourceId, loadTitle } from "./chunk.ts";
import { IngestionStepError, type StepContext, type StepFailure, type StepHandler, type StepResult } from "./jobs.ts";
import { stepFailureForError } from "./resolve.ts";

/** Items per batch call: half of Gemini's 100-per-minute free-tier quota (T0039 §8), so one batch never exceeds it. */
export const EMBED_BATCH_SIZE = 50;
/** One batch call's timeout. */
export const EMBED_CALL_TIMEOUT_MS = 30_000;
/** The longest wait the step sleeps through inside one invocation (a clock-minute reset, or Gemini's ~35 s delay). */
export const MAX_IN_STEP_WAIT_MS = 65_000;
/** Gemini 429s slept through per run before the step defers. */
export const MAX_PROVIDER_WAITS = 2;
/** Budget refusals slept through per batch before the step stops. */
const MAX_RESERVATION_WAITS = 3;
/** How long an operator-fixable condition (usage paused, invalid limits, missing or rejected key) defers the job. */
export const OPERATOR_DEFER_MS = 60 * 60 * 1000;
/** The step leaves this much of the invocation for recording its result. */
const DEADLINE_MARGIN_MS = 10_000;

/** Embeds texts in the space; one provider call, unit vectors in input order. Production: `embedText()`. */
export type EmbedFunction = (texts: readonly string[], signal: AbortSignal) => Promise<number[][]>;

/** The server-only Gemini module is loaded on first use, so this module (and the step registry) load under Node tests. */
const defaultEmbed: EmbedFunction = async (texts, signal) => (await import("../gemini-embeddings.ts")).embedText(texts, signal);

export type IndexTarget = { paperVersionId: string; chunkSetId: string; chunkSetStatus: "ready" | "retired" };

/** The version's `chunk-v1` chunk set of its `doc-v1` PDF build, when it is ready or retired; otherwise null. */
export async function findIndexTarget(client: SupabaseClient, paperVersionId: string): Promise<IndexTarget | null> {
  const sourceId = await loadPdfSourceId(client, paperVersionId);
  if (!sourceId) return null;
  const build = await findDocumentBuild(client, paperVersionId, PDF_BUILDER_VERSION, sourceId);
  if (!build || (build.status !== "ready" && build.status !== "retired")) return null;
  const set = await findChunkSet(client, build.buildId, CHUNKER_VERSION);
  if (!set || (set.status !== "ready" && set.status !== "retired")) return null;
  return { paperVersionId, chunkSetId: set.chunkSetId, chunkSetStatus: set.status };
}

const iso = (ms: number) => new Date(ms).toISOString();

/** A PostgREST error carrying a SQLSTATE of class 22 (data), 23 (constraint) or P0 (raised by a function). */
export function isDatabaseRejection(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error) || typeof error.code !== "string") return false;
  return /^(?:22|23|P0)[0-9A-Z]{3}$/.test(error.code);
}

function failureFor(error: unknown, now: number): StepFailure {
  if (error instanceof IngestionStepError) return error.failure;
  const operator = (code: string): StepFailure => ({ outcome: "defer", code, retryAt: iso(now + OPERATOR_DEFER_MS) });
  if (error instanceof GeminiConfigurationError) return operator("GEMINI_NOT_CONFIGURED");
  if (error instanceof GeminiProviderError) {
    if (error.status === 401 || error.status === 403) return operator("GEMINI_AUTHENTICATION_FAILED");
    if (error.status === 400) return { outcome: "dead", code: "EMBEDDING_REJECTED" };
    return { outcome: "retry", code: "EMBEDDING_PROVIDER_ERROR" };
  }
  if (error instanceof GeminiInvalidResponseError) return { outcome: "retry", code: "EMBEDDING_INVALID_RESPONSE" };
  if (error instanceof AiUsageUnavailableError) return { outcome: "retry", code: "EMBEDDING_USAGE_UNAVAILABLE" };
  if (isDatabaseRejection(error)) return { outcome: "retry", code: "EMBEDDINGS_REJECTED" };
  return stepFailureForError(error, now);
}

export type EmbedStepDependencies = {
  /** For tests; production uses `embedText()` from `src/lib/gemini-embeddings.ts`. */
  embed?: EmbedFunction;
  /** Read for `AI_USAGE_PAUSED`, `AI_EMBED_MINUTE_LIMIT` and `AI_EMBED_DAY_LIMIT`; production uses `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (event: Record<string, unknown>) => void;
};

const defaultLog = (event: Record<string, unknown>) => console.warn(JSON.stringify(event));
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function usageLimits(env: Readonly<Record<string, string | undefined>>, now: number): EmbeddingUsageLimits {
  try {
    return readEmbeddingUsageLimits(env);
  } catch {
    const code = env["AI_USAGE_PAUSED"] === "true" ? "AI_USAGE_PAUSED" : "EMBEDDING_LIMITS_INVALID";
    throw new IngestionStepError({ outcome: "defer", code, retryAt: iso(now + OPERATOR_DEFER_MS) });
  }
}

export function createEmbedStep(dependencies: EmbedStepDependencies = {}): StepHandler {
  const embed = dependencies.embed ?? defaultEmbed;
  const env = dependencies.env ?? process.env;
  const now = dependencies.now ?? Date.now;
  const sleep = dependencies.sleep ?? defaultSleep;
  const log = dependencies.log ?? defaultLog;

  return async (context: StepContext): Promise<StepResult> => {
    const { client, job, deadline } = context;
    try {
      const paperVersionId = job.paperVersionId;
      if (!paperVersionId) throw new IngestionStepError({ outcome: "dead", code: "VERSION_MISSING" });
      const target = await findIndexTarget(client, paperVersionId);
      if (!target) return { nextStep: "chunk" };
      if (target.chunkSetStatus === "retired") {
        // Only a superseded pipeline reaches a retired set: finish it through publish, which reports it superseded.
        const existing = await findIndexVersion(client, target.chunkSetId);
        if (existing && (existing.status === "ready" || existing.status === "retired")) return { nextStep: "publish" };
        // The chunk step would reuse the retired set and hand back to embed, so this cannot be repaired here.
        throw new IngestionStepError({ outcome: "dead", code: "CHUNK_SET_RETIRED" });
      }
      const index = await ensureIndexVersion(client, target.chunkSetId, GEMINI_EMBEDDING_SPACE.id);
      const total = index.embeddableCount;
      let embedded = index.embeddedCount;
      if (index.status === "validating") return { nextStep: "validate", progress: { embedded, total } };
      if (index.status === "ready" || index.status === "retired") return { nextStep: "publish", progress: { embedded, total } };
      const limits = usageLimits(env, now());

      const title = await loadTitle(client, paperVersionId);
      const batchSize = Math.min(EMBED_BATCH_SIZE, limits.minute);
      const startedAt = now();
      let storedThisRun = 0;
      let providerWaits = 0;
      let calls = 0;
      const canWait = (ms: number) => ms <= MAX_IN_STEP_WAIT_MS && now() + ms + EMBED_CALL_TIMEOUT_MS + DEADLINE_MARGIN_MS <= deadline;
      /** Stops this run: progress is recorded by completing back to `embed`; without progress the job defers. */
      const stop = (code: string, waitMs: number): StepResult => {
        log({ event: "ingestion_embed_paused", jobId: job.id, indexVersionId: index.indexVersionId, code, waitMs, storedThisRun, embedded, total });
        if (storedThisRun > 0) return { nextStep: "embed", progress: { embedded, total } };
        throw new IngestionStepError({ outcome: "defer", code, retryAt: iso(now() + waitMs) });
      };

      for (;;) {
        if (now() + EMBED_CALL_TIMEOUT_MS + DEADLINE_MARGIN_MS > deadline) return stop("EMBEDDING_BUDGET", 0);
        const batch = await listMissingEmbeddings(client, index.indexVersionId, batchSize);
        if (batch.length === 0) {
          log({ event: "ingestion_embedded", jobId: job.id, indexVersionId: index.indexVersionId, created: index.created, total, storedThisRun, calls, totalMs: now() - startedAt });
          return { nextStep: "validate", progress: { embedded: total, total } };
        }

        let reserved = false;
        for (let waits = 0; !reserved;) {
          try {
            await reserveEmbeddingUsage(client, batch.length, limits);
            reserved = true;
          } catch (error: unknown) {
            if (!(error instanceof AiUsageLimitedError)) throw error;
            const waitMs = error.retryAfterSeconds * 1000;
            if (waits >= MAX_RESERVATION_WAITS || !canWait(waitMs)) {
              return stop(waitMs > MAX_IN_STEP_WAIT_MS ? "EMBEDDING_DAILY_LIMIT" : "EMBEDDING_QUOTA_WAIT", waitMs);
            }
            waits += 1;
            log({ event: "ingestion_embed_wait", jobId: job.id, reason: "budget", waitMs });
            await sleep(waitMs);
          }
        }

        let vectors: number[][];
        const callStartedAt = now();
        try {
          calls += 1;
          vectors = await embed(batch.map((chunk) => documentEmbeddingText(title, chunk.contextHeader, chunk.text)), AbortSignal.timeout(EMBED_CALL_TIMEOUT_MS));
        } catch (error: unknown) {
          if (!(error instanceof EmbeddingRateLimitedError)) throw error;
          if (providerWaits < MAX_PROVIDER_WAITS && canWait(error.retryAfterMs)) {
            providerWaits += 1;
            log({ event: "ingestion_embed_wait", jobId: job.id, reason: "provider_429", waitMs: error.retryAfterMs });
            await sleep(error.retryAfterMs);
            continue;
          }
          return stop("EMBEDDING_RATE_LIMITED", error.retryAfterMs);
        }
        if (vectors.length !== batch.length) throw new GeminiInvalidResponseError();
        const stored = await storeEmbeddings(client, index.indexVersionId, batch.map((chunk, i) => ({ chunkId: chunk.chunkId, embedding: vectors[i] })));
        const before = embedded;
        storedThisRun += stored.inserted;
        embedded = total - stored.missing;
        // The listed chunks were missing, so a batch must make progress; anything else would loop.
        if (stored.inserted === 0 && embedded <= before) throw new Error("A stored batch made no progress.");
        log({ event: "ingestion_embed_batch", jobId: job.id, indexVersionId: index.indexVersionId, items: batch.length, inserted: stored.inserted, embedded, total, callMs: now() - callStartedAt });
      }
    } catch (error: unknown) {
      const failure = failureFor(error, now());
      if (failure.outcome !== "defer") log({ event: "ingestion_embed_failed", jobId: job.id, outcome: failure.outcome, code: failure.code });
      throw error instanceof IngestionStepError ? error : new IngestionStepError(failure);
    }
  };
}
