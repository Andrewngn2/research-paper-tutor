/**
 * Reading a build for the chunker, and storing and finding chunk sets (T0047; plan §5.4 `chunk`, §9.1). Server-only:
 * functions take the service-role client as a parameter (as `build-store.ts` does) so tests can pass a fake.
 *
 * A chunk set is stored in one transaction by the SQL function `insert_chunk_set` (migration
 * `20261118130000_chunk_sets.sql`): the set, every chunk and every provenance row, or nothing. The set becomes
 * `ready` only when the database finds its provenance complete. Sets are immutable and unique on
 * `(build_id, chunker_version)`; storing again returns the stored set (`created: false`), and a stored set still in
 * `building`/`failed` is replaced.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ElementIdSchema, ElementKindSchema, UuidSchema } from "../research/contracts.ts";
import { checkChunkSet, type ChunkSet, type ChunkerElement } from "./chunker.ts";

export const ChunkSetStatusSchema = z.enum(["building", "ready", "failed", "retired"]);
export type ChunkSetStatus = z.infer<typeof ChunkSetStatusSchema>;
const ChunkerVersionSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
/** Rows per request: Supabase's Data API returns at most 1,000 rows by default. */
export const ELEMENT_PAGE_SIZE = 1_000;
/** §5.4 limit on elements per build (`MAX_ELEMENTS` in pdf-structure.ts). */
const MAX_BUILD_ELEMENTS = 20_000;

export class ChunkSetInvalidError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`The chunk set is invalid: ${problems.slice(0, 5).join("; ")}`);
    this.name = "ChunkSetInvalidError";
    this.problems = problems;
  }
}

const elementRow = z.object({
  id: ElementIdSchema, ordinal: z.int().min(0).max(999_999), kind: ElementKindSchema,
  section_path: z.array(ElementIdSchema).max(20), text: z.string(),
});

/**
 * Every element of the build in reading order, read in keyset pages of {@link ELEMENT_PAGE_SIZE} by ordinal. Throws a
 * `ZodError` when a row does not have the stored shape (a build the chunker must not use), and the PostgREST error
 * when a request fails.
 */
export async function loadChunkerElements(client: SupabaseClient, buildId: string): Promise<ChunkerElement[]> {
  const id = UuidSchema.parse(buildId);
  const elements: ChunkerElement[] = [];
  for (let after = -1; elements.length <= MAX_BUILD_ELEMENTS;) {
    const { data, error } = await client.from("document_elements").select("id,ordinal,kind,section_path,text")
      .eq("build_id", id).gt("ordinal", after).order("ordinal", { ascending: true }).limit(ELEMENT_PAGE_SIZE);
    if (error) throw error;
    const rows = z.array(elementRow).max(ELEMENT_PAGE_SIZE).parse(data);
    for (const row of rows) elements.push({ id: row.id, ordinal: row.ordinal, kind: row.kind, sectionPath: row.section_path, text: row.text });
    if (rows.length < ELEMENT_PAGE_SIZE) return elements;
    after = rows[rows.length - 1].ordinal;
  }
  throw new RangeError("The build has more elements than the §5.4 limit.");
}

export type StoredChunkSet = { chunkSetId: string; status: ChunkSetStatus; created: boolean; chunkCount: number | null };
const storedRow = z.object({ chunk_set_id: UuidSchema, status: ChunkSetStatusSchema, created: z.boolean(), chunk_count: z.int().min(0).nullable() });

/**
 * Checks the set against the elements it was made from ({@link checkChunkSet}), then stores it in one transaction.
 * Throws {@link ChunkSetInvalidError} before any request when a check fails, and the PostgREST error when the
 * database rejects the set.
 */
export async function storeChunkSet(client: SupabaseClient, buildId: string, set: ChunkSet, elements: readonly ChunkerElement[]): Promise<StoredChunkSet> {
  const id = UuidSchema.parse(buildId);
  const version = ChunkerVersionSchema.parse(set.chunkerVersion);
  const problems = checkChunkSet(set, elements);
  if (problems.length > 0) throw new ChunkSetInvalidError(problems);
  const { data, error } = await client.rpc("insert_chunk_set", {
    p_build_id: id, p_chunker_version: version, p_stats: set.stats, p_chunks: [...set.parents, ...set.children],
  });
  if (error) throw error;
  const row = z.array(storedRow).length(1).parse(data)[0];
  return { chunkSetId: row.chunk_set_id, status: row.status, created: row.created, chunkCount: row.chunk_count };
}

export type ChunkSetSummary = { chunkSetId: string; status: ChunkSetStatus; chunkCount: number | null };
const summaryRow = z.object({ id: UuidSchema, status: ChunkSetStatusSchema, chunk_count: z.int().min(0).nullable() });

/** The stored chunk set for this build and chunker version, or null. */
export async function findChunkSet(client: SupabaseClient, buildId: string, chunkerVersion: string): Promise<ChunkSetSummary | null> {
  const { data, error } = await client.from("chunk_sets").select("id,status,chunk_count")
    .eq("build_id", UuidSchema.parse(buildId)).eq("chunker_version", ChunkerVersionSchema.parse(chunkerVersion)).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = summaryRow.parse(data);
  return { chunkSetId: row.id, status: row.status, chunkCount: row.chunk_count };
}
