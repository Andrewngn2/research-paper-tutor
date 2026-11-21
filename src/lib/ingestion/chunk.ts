/**
 * The `chunk` step (T0047; plan §5.4, §6.2): loads the version's ready `doc-v1` build, chunks it, stores the chunk set
 * with its provenance and full-text vectors in one transaction, and hands the job on to `embed` (T0048).
 *
 * Idempotent (§5.4): a ready chunk set for `(build, CHUNKER_VERSION)` is reused without loading the build; storing
 * again returns the stored set; a leftover `building`/`failed` set is replaced by the SQL function.
 *
 * Failures (§5.4: the chunker is deterministic, so a failure is a bug and retrying cannot help):
 * - the chunker breaks an invariant or throws → `dead: CHUNKER_INVARIANT` / `dead: CHUNKER_ERROR`;
 * - the stored build's rows do not have the expected shape → `dead: BUILD_INVALID`;
 * - the database rejects the set (a data or constraint error, including incomplete provenance) →
 *   `dead: CHUNK_SET_REJECTED`;
 * - the version is missing on the job → `dead: VERSION_MISSING`; its build is retired → `dead: BUILD_RETIRED`;
 * - no ready build (missing, or left `building`/`failed`) → back to `build_pdf`, which builds or replaces it;
 * - any other database error (connection, timeout) → retry with backoff.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z, ZodError } from "zod";
import { UuidSchema } from "../research/contracts.ts";
import { findDocumentBuild } from "../document/build-store.ts";
import { PDF_BUILDER_VERSION } from "../document/pdf-structure.ts";
import { CHUNKER_VERSION, ChunkerInvariantError, chunkDocument, type ChunkSet, type ChunkerElement } from "../retrieval/chunker.ts";
import { ChunkSetInvalidError, findChunkSet, loadChunkerElements, storeChunkSet } from "../retrieval/chunk-store.ts";
import { IngestionStepError, type StepContext, type StepHandler, type StepResult } from "./jobs.ts";
import { stepFailureForError } from "./resolve.ts";

/** The step after `chunk` (§5.4). */
export const NEXT_STEP_AFTER_CHUNK = "embed";

const sourceRow = z.object({ id: UuidSchema });
const versionRow = z.object({ title: z.string() });

/** The version's PDF source row ID, or null when no PDF is stored. Also used by the T0048 index steps. */
export async function loadPdfSourceId(client: SupabaseClient, paperVersionId: string): Promise<string | null> {
  const { data, error } = await client.from("source_files").select("id").eq("paper_version_id", paperVersionId).eq("kind", "pdf").maybeSingle();
  if (error) throw error;
  return data ? sourceRow.parse(data).id : null;
}

/** The version's title; `dead: VERSION_MISSING` when the version row is gone. Also used by the T0048 embed step. */
export async function loadTitle(client: SupabaseClient, paperVersionId: string): Promise<string> {
  const { data, error } = await client.from("paper_versions").select("title").eq("id", paperVersionId).maybeSingle();
  if (error) throw error;
  if (!data) throw new IngestionStepError({ outcome: "dead", code: "VERSION_MISSING" });
  return versionRow.parse(data).title;
}

/** A PostgREST error carrying a SQLSTATE of class 22 (data), 23 (constraint) or P0 (raised by a function). */
function isDatabaseRejection(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error) || typeof error.code !== "string") return false;
  return /^(?:22|23|P0)[0-9A-Z]{3}$/.test(error.code);
}

function failureFor(error: unknown, now: number): IngestionStepError {
  if (error instanceof IngestionStepError) return error;
  if (error instanceof ChunkerInvariantError || error instanceof ChunkSetInvalidError) return new IngestionStepError({ outcome: "dead", code: "CHUNKER_INVARIANT" });
  if (error instanceof ZodError) return new IngestionStepError({ outcome: "dead", code: "BUILD_INVALID" });
  if (isDatabaseRejection(error)) return new IngestionStepError({ outcome: "dead", code: "CHUNK_SET_REJECTED" });
  return new IngestionStepError(stepFailureForError(error, now));
}

/** Runs the chunker; anything it throws other than its own invariant check is a bug too (§5.4). */
function runChunker(chunk: ChunkFunction, title: string, elements: readonly ChunkerElement[]): ChunkSet {
  try {
    return chunk(title, elements);
  } catch (error: unknown) {
    if (error instanceof ChunkerInvariantError) throw error;
    throw new IngestionStepError({ outcome: "dead", code: "CHUNKER_ERROR" });
  }
}

type ChunkFunction = (title: string, elements: readonly ChunkerElement[]) => ChunkSet;
const defaultChunk: ChunkFunction = (title, elements) => chunkDocument({ title, elements });

export type ChunkStepDependencies = {
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
  /** For tests; production uses {@link chunkDocument}. */
  chunk?: ChunkFunction;
};

const defaultLog = (event: Record<string, unknown>) => console.warn(JSON.stringify(event));

export function createChunkStep(dependencies: ChunkStepDependencies = {}): StepHandler {
  const now = dependencies.now ?? Date.now;
  const log = dependencies.log ?? defaultLog;
  const chunk = dependencies.chunk ?? defaultChunk;
  return async (context: StepContext): Promise<StepResult> => {
    const { client, job } = context;
    try {
      const paperVersionId = job.paperVersionId;
      if (!paperVersionId) throw new IngestionStepError({ outcome: "dead", code: "VERSION_MISSING" });
      const sourceId = await loadPdfSourceId(client, paperVersionId);
      if (!sourceId) return { nextStep: "build_pdf" };
      const build = await findDocumentBuild(client, paperVersionId, PDF_BUILDER_VERSION, sourceId);
      if (build?.status === "retired") throw new IngestionStepError({ outcome: "dead", code: "BUILD_RETIRED" });
      if (!build || build.status !== "ready") return { nextStep: "build_pdf" };

      const existing = await findChunkSet(client, build.buildId, CHUNKER_VERSION);
      if (existing && (existing.status === "ready" || existing.status === "retired")) {
        log({ event: "ingestion_chunks_reused", jobId: job.id, buildId: build.buildId, chunkSetId: existing.chunkSetId, status: existing.status });
        return { nextStep: NEXT_STEP_AFTER_CHUNK, progress: { chunks: existing.chunkCount ?? 0 } };
      }

      const startedAt = now();
      const title = await loadTitle(client, paperVersionId);
      const elements = await loadChunkerElements(client, build.buildId);
      const set = runChunker(chunk, title, elements);
      const chunkedAt = now();
      const stored = await storeChunkSet(client, build.buildId, set, elements);
      log({
        event: "ingestion_chunks_stored", jobId: job.id, buildId: build.buildId, chunkSetId: stored.chunkSetId, created: stored.created,
        children: set.children.length, parents: set.parents.length, retrievable: set.stats["retrievableChildren"],
        elements: elements.length, chunkMs: chunkedAt - startedAt, totalMs: now() - startedAt,
      });
      return { nextStep: NEXT_STEP_AFTER_CHUNK, progress: { chunks: stored.chunkCount ?? set.children.length } };
    } catch (error: unknown) {
      const failure = failureFor(error, now());
      if (failure.failure.outcome !== "retry") log({ event: "ingestion_chunk_failed", jobId: job.id, code: failure.failure.code });
      throw failure;
    }
  };
}
