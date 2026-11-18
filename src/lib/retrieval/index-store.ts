/**
 * Index versions, chunk embeddings, publishing and the embedding usage budget (T0048; plan §5.4 embed/validate/
 * publish, §6.3, §9.1). Server-only: functions take the service-role client as a parameter (as `chunk-store.ts` does)
 * so tests can pass a fake.
 *
 * The race-safe and completeness logic lives in the SQL functions of migration `20261118140000_embeddings_index.sql`:
 * an index version can be validated or published only when `index_version_problems()` finds nothing, embeddings can
 * be written only while it is `building`, and publishing is one compare-and-set transaction. This module validates
 * inputs and maps rows to domain types.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { UuidSchema } from "../research/contracts.ts";
import { AiUsageLimitedError, AiUsageUnavailableError, type EmbeddingUsageLimits } from "../ai-usage-policy.ts";
import { GEMINI_EMBEDDING_SPACE, MAX_BATCH_ITEMS } from "./embeddings.ts";

export const IndexVersionStatusSchema = z.enum(["building", "validating", "ready", "failed", "retired"]);
export type IndexVersionStatus = z.infer<typeof IndexVersionStatusSchema>;
const SpaceIdSchema = z.string().min(1).max(100);
const countSchema = z.int().min(0);

export type IndexVersion = {
  indexVersionId: string;
  status: IndexVersionStatus;
  created: boolean;
  /** Children of the chunk set that are embedded (not references). */
  embeddableCount: number;
  /** Of those, how many already have an embedding in the space. */
  embeddedCount: number;
};
const ensuredRow = z.object({
  index_version_id: UuidSchema, status: IndexVersionStatusSchema, created: z.boolean(), embeddable_count: countSchema, embedded_count: countSchema,
});

/** The chunk set's index version in the space, created on first use; a failed one is reopened for embedding. */
export async function ensureIndexVersion(client: SupabaseClient, chunkSetId: string, spaceId: string = GEMINI_EMBEDDING_SPACE.id): Promise<IndexVersion> {
  const { data, error } = await client.rpc("ensure_index_version", { p_chunk_set_id: UuidSchema.parse(chunkSetId), p_embedding_space_id: SpaceIdSchema.parse(spaceId) });
  if (error) throw error;
  const row = z.array(ensuredRow).length(1).parse(data)[0];
  return {
    indexVersionId: row.index_version_id, status: row.status, created: row.created,
    embeddableCount: row.embeddable_count, embeddedCount: row.embedded_count,
  };
}

export type IndexVersionSummary = { indexVersionId: string; status: IndexVersionStatus };
const summaryRow = z.object({ id: UuidSchema, status: IndexVersionStatusSchema });

/** The stored index version of the chunk set in the space, or null. */
export async function findIndexVersion(client: SupabaseClient, chunkSetId: string, spaceId: string = GEMINI_EMBEDDING_SPACE.id): Promise<IndexVersionSummary | null> {
  const { data, error } = await client.from("index_versions").select("id,status")
    .eq("chunk_set_id", UuidSchema.parse(chunkSetId)).eq("embedding_space_id", SpaceIdSchema.parse(spaceId)).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = summaryRow.parse(data);
  return { indexVersionId: row.id, status: row.status };
}

export type MissingChunk = { chunkId: string; ordinal: number; contextHeader: string; text: string };
const missingRow = z.object({ chunk_id: UuidSchema, ordinal: countSchema, context_header: z.string().min(1), text: z.string().min(1) });

/** The next (at most `limit`) embeddable children without an embedding in the version's space, in reading order. */
export async function listMissingEmbeddings(client: SupabaseClient, indexVersionId: string, limit: number): Promise<MissingChunk[]> {
  const size = z.int().min(1).max(MAX_BATCH_ITEMS).parse(limit);
  const { data, error } = await client.rpc("list_missing_chunk_embeddings", { p_index_version_id: UuidSchema.parse(indexVersionId), p_limit: size });
  if (error) throw error;
  return z.array(missingRow).max(size).parse(data)
    .map((row) => ({ chunkId: row.chunk_id, ordinal: row.ordinal, contextHeader: row.context_header, text: row.text }));
}

export type ChunkEmbedding = { chunkId: string; embedding: readonly number[] };
const embeddingSchema = z.array(z.number().refine(Number.isFinite, "Embedding values must be finite."));
const storedRow = z.object({ inserted: countSchema, missing: countSchema });

/**
 * Stores one batch in one statement. A chunk that already has an embedding keeps it, so a duplicate run is harmless.
 * Throws before any request when an item is malformed or has the wrong dimensions, and the PostgREST error when the
 * database refuses the batch (for example, the version is no longer building).
 */
export async function storeEmbeddings(
  client: SupabaseClient, indexVersionId: string, items: readonly ChunkEmbedding[], dimensions: number = GEMINI_EMBEDDING_SPACE.dimensions,
): Promise<{ inserted: number; missing: number }> {
  const embeddings = z.array(z.strictObject({ chunkId: UuidSchema, embedding: embeddingSchema.length(dimensions) })).min(1).max(MAX_BATCH_ITEMS).parse(items);
  const { data, error } = await client.rpc("insert_chunk_embeddings", { p_index_version_id: UuidSchema.parse(indexVersionId), p_embeddings: embeddings });
  if (error) throw error;
  return z.array(storedRow).length(1).parse(data)[0];
}

export type IndexValidation = { status: IndexVersionStatus; problemCount: number; problems: string[]; pageCount: number; pagesCovered: number };
const validationRow = z.object({
  status: IndexVersionStatusSchema, problem_count: countSchema, problems: z.array(z.string()).max(20).nullable(),
  page_count: countSchema, pages_covered: countSchema,
});

/** Runs the SQL completeness check: `building` becomes `validating` when complete and `failed` otherwise. */
export async function validateIndexVersion(client: SupabaseClient, indexVersionId: string): Promise<IndexValidation> {
  const { data, error } = await client.rpc("validate_index_version", { p_index_version_id: UuidSchema.parse(indexVersionId) });
  if (error) throw error;
  const row = z.array(validationRow).length(1).parse(data)[0];
  return { status: row.status, problemCount: row.problem_count, problems: row.problems ?? [], pageCount: row.page_count, pagesCovered: row.pages_covered };
}

export const PublishStateSchema = z.enum(["published", "already_active", "superseded", "not_validated", "conflict"]);
export type PublishState = z.infer<typeof PublishStateSchema>;
export type PublishResult = { state: PublishState; paperVersionId: string; activeIndexVersionId: string | null; previousIndexVersionId: string | null };
const publishRow = z.object({
  state: PublishStateSchema, paper_version_id: UuidSchema, active_index_version_id: UuidSchema.nullable(), previous_index_version_id: UuidSchema.nullable(),
});

/**
 * Publishes the validated index version in one transaction, only if the paper version's active pointer is still
 * `expectedActive` (compare-and-set; null for a first publish). See `publish_index_version` for the states.
 */
export async function publishIndexVersion(client: SupabaseClient, indexVersionId: string, expectedActive: string | null): Promise<PublishResult> {
  const { data, error } = await client.rpc("publish_index_version", {
    p_index_version_id: UuidSchema.parse(indexVersionId), p_expected_active: expectedActive === null ? null : UuidSchema.parse(expectedActive),
  });
  if (error) throw error;
  const row = z.array(publishRow).length(1).parse(data)[0];
  return { state: row.state, paperVersionId: row.paper_version_id, activeIndexVersionId: row.active_index_version_id, previousIndexVersionId: row.previous_index_version_id };
}

const pointerRow = z.object({ active_index_version_id: UuidSchema.nullable() });

/** The paper version's active index version (the compare-and-set's expected value), or null; throws when it is missing. */
export async function readActiveIndexVersion(client: SupabaseClient, paperVersionId: string): Promise<string | null> {
  const { data, error } = await client.from("paper_versions").select("active_index_version_id").eq("id", UuidSchema.parse(paperVersionId)).maybeSingle();
  if (error) throw error;
  if (!data) throw new RangeError("The paper version does not exist.");
  return pointerRow.parse(data).active_index_version_id;
}

/**
 * Reserves `items` embedding requests in the project's embedding windows, all or nothing. Throws
 * {@link AiUsageLimitedError} with the seconds until the full window resets, and {@link AiUsageUnavailableError}
 * when the reservation cannot be made (a database error or an unexpected answer).
 */
export async function reserveEmbeddingUsage(client: SupabaseClient, items: number, limits: EmbeddingUsageLimits): Promise<void> {
  const count = z.int().min(1).max(Math.min(MAX_BATCH_ITEMS, limits.minute)).parse(items);
  const { data, error } = await client.rpc("reserve_embedding_usage", { p_items: count, p_minute_limit: limits.minute, p_day_limit: limits.day });
  if (error) throw new AiUsageUnavailableError();
  if (data === 0) return;
  if (typeof data === "number" && Number.isSafeInteger(data) && data > 0 && data <= 90_000) throw new AiUsageLimitedError(data);
  throw new AiUsageUnavailableError();
}
