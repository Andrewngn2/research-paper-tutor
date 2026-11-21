/**
 * Hybrid retrieval for one question over the caller's authorized papers (T0049; plan §6.4–6.6, §8.1, §8.6).
 *
 * 1. **Scope** (§8.6): `requirePaperScope()` (T0042) keeps only versions in the caller's library; anything else is a
 *    404, never a 403. Every version must be askable (an active index version), else 409 `PAPER_NOT_READY`.
 *    `describe_search_scope()` must then return every one of those index versions as ready and still active, else
 *    409 as well (a re-publish between the two reads; a retry succeeds). The SQL search functions receive only these
 *    index version IDs; no client-supplied index, build or chunk set ever reaches them.
 * 2. **Route** (§8.1): `routeQuery()` (deterministic) gives the categories, labels, reference inclusion and priors.
 * 3. **Query embedding** (§6.3): one reservation of one item in the project's embedding budget, then one embedding
 *    of `task: search result | query: <question>`. If either fails (budget, quota, provider, configuration, invalid
 *    output), the search continues with full-text and label lookup only and says so in `degraded` (§6.6, §11.2).
 * 4. **Search**, in parallel: exact dense (cosine), English and simple full-text search, label lookup.
 * 5. **Fuse** (§6.5, `fuse.ts`): label matches pinned first; RRF (k = 60) over the other three lists; the fusion pool
 *    is loaded with provenance in one query; deduplicated by element overlap; rank bonuses; per-paper alternation for
 *    comparisons.
 *
 * Server-only in use (the caller passes the service-role client and, through {@link defaultSearchDependencies}, the
 * Gemini embedder); the module itself imports nothing server-only, so tests run it under Node with fakes.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { AiUsageLimitedError, AiUsageUnavailableError, readEmbeddingUsageLimits } from "../ai-usage-policy.ts";
import { GeminiConfigurationError } from "../gemini-errors.ts";
import { WorkspaceError } from "../paper-workspaces-http.ts";
import { ElementIdSchema, PageSpanSchema, UuidSchema } from "../research/contracts.ts";
import { requirePaperScope } from "../research/papers-store.ts";
import type { ChunkKind } from "./chunker.ts";
import { RETRIEVAL_CONFIG, retrievalConfigHash, type RetrievalConfig } from "./config.ts";
import { EmbeddingRateLimitedError, GEMINI_EMBEDDING_SPACE, queryEmbeddingText } from "./embeddings.ts";
import type { EvidenceAssemblyInput, PaperEvidenceCandidate, ParentSpan } from "./evidence.ts";
import {
  applyRankBonuses, dedupeByElementOverlap, interleaveByPaper, reciprocalRankFusion, sourcesOf,
  type FusionCandidate, type ListName, type MergedHit, type ProvenancePiece, type SearchSource,
} from "./fuse.ts";
import { reserveEmbeddingUsage } from "./index-store.ts";
import { routeQuery, type QueryRoute } from "./route-query.ts";

// ---------------------------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------------------------

/** Embeds one query text; returns the vector (production: `embedText([text])[0]`, unit length). */
export type QueryEmbedder = (text: string, signal?: AbortSignal) => Promise<readonly number[]>;

export type SearchDependencies = {
  /** The service-role client. */
  client: SupabaseClient;
  /** Reserves one item in the project's embedding budget; throws `AiUsageLimitedError` or `AiUsageUnavailableError`. */
  reserveQueryEmbedding: () => Promise<void>;
  embedQuery: QueryEmbedder;
  config?: Readonly<RetrievalConfig>;
  /** Milliseconds, for the timings only. */
  now?: () => number;
};

export type HybridSearchRequest = {
  /** An account ID the route has already verified. */
  userId: string;
  paperVersionIds: readonly string[];
  question: string;
  signal?: AbortSignal;
};

/** Why dense search did not run (§6.6 `retrieval_degraded`). */
export type DegradedReason =
  | "embedding_budget_exhausted"
  | "embedding_usage_unavailable"
  | "embedding_not_configured"
  | "embedding_rate_limited"
  | "embedding_failed"
  | "embedding_space_unsupported";

export type SearchHit = {
  /** 1-based final rank (`retrieval.fusedRank` in evidence). */
  rank: number;
  paperVersionId: string;
  indexVersionId: string;
  buildId: string;
  /** One chunk, or several merged by element overlap, in reading order. */
  chunkIds: string[];
  kind: ChunkKind;
  /** Heading titles, outermost first. */
  sectionPath: string[];
  text: string;
  label?: string;
  latex?: string;
  /** Reading-order ordinal of the hit's first element. */
  ordinal: number;
  pages: number[];
  /** Element IDs, ranges and PDF spans of every piece of the text (§6.4 provenance). */
  provenance: ProvenancePiece[];
  sources: SearchSource[];
  /** Best rank of the hit's chunks in each list (1-based). */
  ranks: Partial<Record<ListName, number>>;
  rrfScore: number;
  /** Places gained from the router's priors. */
  bonus: number;
  /** An explicit label match, pinned before fusion. */
  pinned: boolean;
  /** Cosine similarity (1 − distance) of the best dense match among the hit's chunks. */
  denseSimilarity?: number;
  /** Most distinct query terms a full-text match of the hit contains. */
  matchedTerms?: number;
  /** The section parent, when every chunk of the hit has the same one (§6.2 expansion, used by evidence assembly). */
  parent?: ParentSpan;
};

export type SearchScopeEntry = { paperVersionId: string; indexVersionId: string; buildId: string; embeddingSpaceId: string };

export type HybridSearchResult = {
  question: string;
  route: QueryRoute;
  scope: SearchScopeEntry[];
  paperVersionIds: string[];
  indexVersionIds: string[];
  configVersion: string;
  configHash: string;
  hits: SearchHit[];
  /** Non-null when dense search did not run: the hits come from full-text search and label lookup only. */
  degraded: { reason: DegradedReason } | null;
  /** References the question names that no element matches, as written ("Table 7"), for a "could not find" note. */
  missingReferences: string[];
  /** §6.6: no label match, no full-text hit with enough query terms, and dense weak or unavailable. */
  weakRetrieval: boolean;
  counts: { dense: number; ftsEnglish: number; ftsSimple: number; label: number; pool: number; hits: number };
  timings: { scopeMs: number; embedMs: number; searchMs: number; loadMs: number; totalMs: number };
};

// ---------------------------------------------------------------------------------------------------------------
// Database calls (each validates its rows; every row must belong to the scope)
// ---------------------------------------------------------------------------------------------------------------

const countSchema = z.int().min(0);
const ChunkKindSchema = z.enum(["text", "equation", "table", "figure_caption", "reference"]);

const scopeRowSchema = z.object({
  index_version_id: UuidSchema, paper_version_id: UuidSchema, build_id: UuidSchema, chunk_set_id: UuidSchema,
  embedding_space_id: z.string().min(1), child_count: countSchema.nullable(),
});
const denseRowSchema = z.object({ chunk_id: UuidSchema, index_version_id: UuidSchema, distance: z.number().refine(Number.isFinite) });
const ftsRowSchema = z.object({
  chunk_id: UuidSchema, index_version_id: UuidSchema, score: z.number().refine(Number.isFinite), matched_terms: countSchema, query_terms: countSchema,
});
const labelRowSchema = z.object({ chunk_id: UuidSchema, index_version_id: UuidSchema, element_id: ElementIdSchema, label: z.string().min(1) });
const pieceSchema = z.object({
  elementId: ElementIdSchema, chunkStart: countSchema, chunkEnd: countSchema, elementStart: countSchema, elementEnd: countSchema,
  ordinal: countSchema, kind: z.string().min(1), label: z.string().min(1).nullable(), latex: z.string().min(1).nullable(),
  pdfSpans: z.array(PageSpanSchema),
});
const chunkRowSchema = z.object({
  chunk_id: UuidSchema, index_version_id: UuidSchema, level: z.enum(["child", "parent"]), ordinal: countSchema, kind: ChunkKindSchema,
  parent_chunk_id: UuidSchema.nullable(), section_titles: z.array(z.string()), text: z.string().min(1), elements: z.array(pieceSchema).min(1),
});

type ScopeRow = z.infer<typeof scopeRowSchema>;
type DenseRow = z.infer<typeof denseRowSchema>;
type FtsRow = z.infer<typeof ftsRowSchema>;
type LabelRow = z.infer<typeof labelRowSchema>;
type ChunkRow = z.infer<typeof chunkRowSchema>;

async function callRows<T>(client: SupabaseClient, fn: string, args: Record<string, unknown>, schema: z.ZodType<T>, max: number): Promise<T[]> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw error;
  return z.array(schema).max(max).parse(data);
}

const inScope = <T extends { index_version_id: string }>(rows: T[], ids: ReadonlySet<string>) => rows.filter((row) => ids.has(row.index_version_id));

export async function describeSearchScope(client: SupabaseClient, indexVersionIds: readonly string[]): Promise<ScopeRow[]> {
  return callRows(client, "describe_search_scope", { p_index_version_ids: indexVersionIds }, scopeRowSchema, indexVersionIds.length);
}

export async function searchDense(client: SupabaseClient, indexVersionIds: readonly string[], spaceId: string, vector: readonly number[], limit: number): Promise<DenseRow[]> {
  return callRows(client, "search_chunks_dense", {
    p_index_version_ids: indexVersionIds, p_embedding_space_id: spaceId, p_query_embedding: vector, p_limit: limit,
  }, denseRowSchema, limit);
}

export async function searchFullText(
  client: SupabaseClient, indexVersionIds: readonly string[], question: string, config: "english" | "simple", includeReferences: boolean, limit: number,
): Promise<FtsRow[]> {
  return callRows(client, "search_chunks_fts", {
    p_index_version_ids: indexVersionIds, p_query: question, p_config: config, p_include_references: includeReferences, p_limit: limit,
  }, ftsRowSchema, limit);
}

export async function searchLabels(
  client: SupabaseClient, indexVersionIds: readonly string[], labels: readonly string[], includeReferences: boolean, limit: number,
): Promise<LabelRow[]> {
  return callRows(client, "search_elements_by_label", {
    p_index_version_ids: indexVersionIds, p_labels: labels, p_include_references: includeReferences, p_limit: limit,
  }, labelRowSchema, limit);
}

export async function loadSearchChunks(client: SupabaseClient, indexVersionIds: readonly string[], chunkIds: readonly string[]): Promise<ChunkRow[]> {
  // At most every requested child plus one parent each.
  return callRows(client, "load_search_chunks", { p_index_version_ids: indexVersionIds, p_chunk_ids: chunkIds }, chunkRowSchema, chunkIds.length * 2);
}

// ---------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------

const notReady = () => new WorkspaceError("PAPER_NOT_READY", "This paper isn't ready for questions yet. Try again shortly.", 409);
const collapse = (value: string) => value.replace(/\s+/g, " ").trim();
/** Same bound as the chunker's heading text in the context header. */
const MAX_SECTION_TITLE_CHARS = 200;

function unique<T>(values: Iterable<T>): T[] {
  return [...new Set(values)];
}

/** Maps an embedding failure to its degraded reason (§6.6). */
export function degradedReasonFor(error: unknown): DegradedReason {
  if (error instanceof AiUsageLimitedError) return "embedding_budget_exhausted";
  if (error instanceof AiUsageUnavailableError) return "embedding_usage_unavailable";
  if (error instanceof GeminiConfigurationError) return "embedding_not_configured";
  if (error instanceof EmbeddingRateLimitedError) return "embedding_rate_limited";
  return "embedding_failed";
}

function sectionTitles(row: ChunkRow): string[] {
  return row.section_titles.map((title) => collapse(title).slice(0, MAX_SECTION_TITLE_CHARS)).filter((title) => title.length > 0);
}

function piecesOf(row: ChunkRow): ProvenancePiece[] {
  return row.elements.map((piece) => ({
    chunkId: row.chunk_id, elementId: piece.elementId, chunkStart: piece.chunkStart, chunkEnd: piece.chunkEnd,
    elementStart: piece.elementStart, elementEnd: piece.elementEnd, elementOrdinal: piece.ordinal, elementKind: piece.kind,
    ...(piece.label === null ? {} : { label: piece.label }), ...(piece.latex === null ? {} : { latex: piece.latex }),
    pdfSpans: piece.pdfSpans,
  }));
}

const pagesOf = (pieces: readonly ProvenancePiece[]) => unique(pieces.flatMap((piece) => piece.pdfSpans.map((span) => span.page))).sort((a, b) => a - b);

function parentSpan(row: ChunkRow): ParentSpan {
  const pieces = piecesOf(row);
  return {
    id: row.chunk_id, ordinal: Math.min(...pieces.map((piece) => piece.elementOrdinal)),
    elementIds: unique(pieces.map((piece) => piece.elementId)).sort(), sectionPath: sectionTitles(row), pages: pagesOf(pieces), text: row.text,
  };
}

function toHit(hit: MergedHit, rank: number, parents: ReadonlyMap<string, ChunkRow>): SearchHit {
  const label = hit.pieces.find((piece) => piece.label !== undefined)?.label;
  const latex = unique(hit.pieces.flatMap((piece) => (piece.latex === undefined ? [] : [piece.latex]))).join("\n");
  const parentRow = hit.parentChunkIds.length === 1 ? parents.get(hit.parentChunkIds[0]) : undefined;
  return {
    rank, paperVersionId: hit.paperVersionId, indexVersionId: hit.indexVersionId, buildId: hit.buildId, chunkIds: hit.chunkIds,
    kind: hit.kind, sectionPath: hit.sectionTitles, text: hit.text,
    ...(label === undefined ? {} : { label }), ...(latex === "" ? {} : { latex }),
    ordinal: Math.min(...hit.pieces.map((piece) => piece.elementOrdinal)), pages: pagesOf(hit.pieces), provenance: hit.pieces,
    sources: sourcesOf(hit.ranks), ranks: hit.ranks, rrfScore: hit.rrfScore, bonus: hit.bonus, pinned: hit.pinned,
    ...(hit.denseSimilarity === undefined ? {} : { denseSimilarity: hit.denseSimilarity }),
    ...(hit.matchedTerms === undefined ? {} : { matchedTerms: hit.matchedTerms }),
    ...(parentRow === undefined ? {} : { parent: parentSpan(parentRow) }),
  };
}

/** Unit-length check of the query vector, so a broken embedder degrades instead of searching with garbage. */
function validQueryVector(vector: readonly number[]): boolean {
  if (vector.length !== GEMINI_EMBEDDING_SPACE.dimensions || !vector.every(Number.isFinite)) return false;
  const norm = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0));
  return Math.abs(norm - 1) < 1e-3;
}

// ---------------------------------------------------------------------------------------------------------------
// The search
// ---------------------------------------------------------------------------------------------------------------

/** Production dependencies: the project's embedding budget and `embedText()` (loaded lazily; it is server-only). */
export function defaultSearchDependencies(client: SupabaseClient, environment: Record<string, string | undefined>): SearchDependencies {
  return {
    client,
    reserveQueryEmbedding: async () => reserveEmbeddingUsage(client, 1, readEmbeddingUsageLimits(environment)),
    embedQuery: async (text, signal) => {
      const [vector] = await (await import("../gemini-embeddings.ts")).embedText([text], signal);
      return vector;
    },
  };
}

/** Validates the question: trimmed, 1 to `maxQueryChars` characters. */
export function normalizeQuestion(question: string, config: Readonly<RetrievalConfig> = RETRIEVAL_CONFIG): string {
  const trimmed = question.trim();
  if (trimmed.length === 0 || trimmed.length > config.maxQueryChars) {
    throw new WorkspaceError("INVALID_QUESTION", `Ask a question of at most ${config.maxQueryChars} characters.`, 400);
  }
  return trimmed;
}

/**
 * Resolves the searchable scope (§8.6): library check (404), askable check (409), then the database's own view of the
 * index versions (409 unless every one is ready and still active). Returns them in request order.
 */
export async function resolveSearchScope(
  client: SupabaseClient, userId: string, paperVersionIds: readonly string[], config: Readonly<RetrievalConfig> = RETRIEVAL_CONFIG,
): Promise<SearchScopeEntry[]> {
  if (new Set(paperVersionIds).size > config.maxScopeVersions) {
    throw new WorkspaceError("TOO_MANY_PAPERS", `Ask about at most ${config.maxScopeVersions} papers at a time.`, 400);
  }
  const authorized = await requirePaperScope(client, userId, paperVersionIds);
  const pairs = authorized.flatMap((entry) => (entry.activeIndexVersionId === null ? [] : [{ paperVersionId: entry.paperVersionId, indexVersionId: entry.activeIndexVersionId }]));
  if (pairs.length !== authorized.length) throw notReady();
  const rows = await describeSearchScope(client, pairs.map((pair) => pair.indexVersionId));
  const byIndex = new Map(rows.map((row) => [row.index_version_id, row]));
  return pairs.map((pair) => {
    const row = byIndex.get(pair.indexVersionId);
    if (!row || row.paper_version_id !== pair.paperVersionId) throw notReady();
    return { paperVersionId: pair.paperVersionId, indexVersionId: pair.indexVersionId, buildId: row.build_id, embeddingSpaceId: row.embedding_space_id };
  });
}

/** One hybrid search (see the module comment). Throws `WorkspaceError` 400/404/409 for a refused request. */
export async function hybridSearch(deps: SearchDependencies, request: HybridSearchRequest): Promise<HybridSearchResult> {
  const config = deps.config ?? RETRIEVAL_CONFIG;
  const now = deps.now ?? (() => performance.now());
  const { client } = deps;
  const started = now();
  const question = normalizeQuestion(request.question, config);

  const scope = await resolveSearchScope(client, request.userId, request.paperVersionIds, config);
  const indexVersionIds = scope.map((entry) => entry.indexVersionId);
  const scopeIds = new Set(indexVersionIds);
  const scopeByIndex = new Map(scope.map((entry) => [entry.indexVersionId, entry]));
  const route = routeQuery(question, { paperCount: scope.length, config });
  const scoped = now();

  // §6.3: the query is embedded once, in the one space this code supports; other spaces are searched without dense.
  const denseIds = scope.filter((entry) => entry.embeddingSpaceId === GEMINI_EMBEDDING_SPACE.id).map((entry) => entry.indexVersionId);
  let degraded: HybridSearchResult["degraded"] = denseIds.length < scope.length ? { reason: "embedding_space_unsupported" } : null;
  let vector: readonly number[] | null = null;
  if (denseIds.length > 0) {
    try {
      await deps.reserveQueryEmbedding();
      const embedded = await deps.embedQuery(queryEmbeddingText(question), request.signal);
      if (validQueryVector(embedded)) vector = embedded;
      else degraded = { reason: "embedding_failed" };
    } catch (error) {
      if (request.signal?.aborted) throw error;
      degraded = { reason: degradedReasonFor(error) };
    }
  }
  const embeddedAt = now();

  const [dense, english, simple, labels] = await Promise.all([
    vector === null ? Promise.resolve<DenseRow[]>([]) : searchDense(client, denseIds, GEMINI_EMBEDDING_SPACE.id, vector, config.denseLimit),
    searchFullText(client, indexVersionIds, question, "english", route.includeReferences, config.ftsLimit),
    searchFullText(client, indexVersionIds, question, "simple", route.includeReferences, config.ftsLimit),
    route.labels.length === 0 ? Promise.resolve<LabelRow[]>([]) : searchLabels(client, indexVersionIds, route.labels, route.includeReferences, config.labelLimit),
  ]).then(([a, b, c, d]) => [inScope(a, scopeIds), inScope(b, scopeIds), inScope(c, scopeIds), inScope(d, scopeIds)] as const);
  const searchedAt = now();

  // Pinned label matches, then the fusion pool.
  const pinnedIds = unique(labels.map((row) => row.chunk_id));
  const pinned = new Set(pinnedIds);
  const fused = reciprocalRankFusion([
    { retriever: "dense", chunkIds: dense.map((row) => row.chunk_id) },
    { retriever: "fts_english", chunkIds: english.map((row) => row.chunk_id) },
    { retriever: "fts_simple", chunkIds: simple.map((row) => row.chunk_id) },
  ], config.rrfK);
  const fusedById = new Map(fused.map((entry) => [entry.chunkId, entry]));
  const pool = [...pinnedIds, ...fused.map((entry) => entry.chunkId).filter((id) => !pinned.has(id)).slice(0, config.fusionPool)];

  const loaded = pool.length === 0 ? [] : inScope(await loadSearchChunks(client, indexVersionIds, pool), scopeIds);
  const loadedAt = now();
  const children = new Map(loaded.filter((row) => row.level === "child").map((row) => [row.chunk_id, row]));
  const parents = new Map(loaded.filter((row) => row.level === "parent").map((row) => [row.chunk_id, row]));

  const similarity = new Map(dense.map((row) => [row.chunk_id, 1 - row.distance]));
  const matched = new Map<string, number>();
  for (const row of [...english, ...simple]) matched.set(row.chunk_id, Math.max(matched.get(row.chunk_id) ?? 0, row.matched_terms));

  const candidates: FusionCandidate[] = pool.flatMap((chunkId, index) => {
    const row = children.get(chunkId);
    const entry = scopeByIndex.get(row?.index_version_id ?? "");
    if (!row || !entry) return [];
    const labelRank = pinnedIds.indexOf(chunkId);
    const denseSimilarity = similarity.get(chunkId);
    const matchedTerms = matched.get(chunkId);
    return [{
      chunkId, indexVersionId: entry.indexVersionId, paperVersionId: entry.paperVersionId, buildId: entry.buildId,
      kind: row.kind, chunkOrdinal: row.ordinal, sectionTitles: sectionTitles(row), text: row.text, pieces: piecesOf(row),
      parentChunkId: row.parent_chunk_id, position: index + 1, pinned: pinned.has(chunkId),
      rrfScore: fusedById.get(chunkId)?.rrfScore ?? 0,
      ranks: { ...fusedById.get(chunkId)?.ranks, ...(labelRank >= 0 ? { label: labelRank + 1 } : {}) },
      ...(denseSimilarity === undefined ? {} : { denseSimilarity }),
      ...(matchedTerms === undefined ? {} : { matchedTerms }),
    }];
  });
  const boosted = applyRankBonuses(dedupeByElementOverlap(candidates), route.bonuses);
  const ordered = route.categories.includes("comparison") ? interleaveByPaper(boosted) : boosted;
  const hits = ordered.map((hit, index) => toHit(hit, index + 1, parents));

  const foundLabels = new Set(labels.map((row) => row.label.toLowerCase()));
  const missingReferences = route.references
    .filter((reference) => reference.labels.length > 0 && !reference.labels.some((label) => foundLabels.has(label)))
    .map((reference) => reference.text);

  const ftsRows = [...english, ...simple];
  const queryTerms = Math.max(0, ...ftsRows.map((row) => row.query_terms));
  const strongFts = ftsRows.some((row) => row.matched_terms >= Math.min(config.weakMinMatchedTerms, Math.max(queryTerms, 1)));
  const bestSimilarity = dense.length > 0 ? 1 - dense[0].distance : null;
  const weakDense = bestSimilarity === null || (config.weakDenseSimilarity !== null && bestSimilarity < config.weakDenseSimilarity);
  const weakRetrieval = pinnedIds.length === 0 && !strongFts && weakDense;

  const finished = now();
  return {
    question, route, scope, paperVersionIds: scope.map((entry) => entry.paperVersionId), indexVersionIds,
    configVersion: config.version, configHash: retrievalConfigHash(config), hits, degraded, missingReferences, weakRetrieval,
    counts: { dense: dense.length, ftsEnglish: english.length, ftsSimple: simple.length, label: labels.length, pool: pool.length, hits: hits.length },
    timings: {
      scopeMs: scoped - started, embedMs: embeddedAt - scoped, searchMs: searchedAt - embeddedAt, loadMs: loadedAt - searchedAt, totalMs: finished - started,
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Hand-off to evidence assembly (T0050)
// ---------------------------------------------------------------------------------------------------------------

const EVIDENCE_KIND: Record<ChunkKind, PaperEvidenceCandidate["kind"]> = {
  text: "paper_text", reference: "paper_text", equation: "equation", table: "table", figure_caption: "figure_caption",
};

/** The hits as T0050's candidates, best first. A hit without a located page is left out (evidence needs pages). */
export function toEvidenceCandidates(result: Pick<HybridSearchResult, "hits">): PaperEvidenceCandidate[] {
  return result.hits.flatMap((hit) => (hit.pages.length === 0 ? [] : [{
    kind: EVIDENCE_KIND[hit.kind],
    paperVersionId: hit.paperVersionId,
    buildId: hit.buildId,
    elementIds: unique(hit.provenance.map((piece) => piece.elementId)).sort(),
    sectionPath: [...hit.sectionPath],
    pages: [...hit.pages],
    ...(hit.label === undefined ? {} : { label: hit.label }),
    text: hit.text,
    ...(hit.latex === undefined ? {} : { latex: hit.latex }),
    retrieval: { sources: [...hit.sources], fusedRank: hit.rank },
    ordinal: hit.ordinal,
    ...(hit.parent === undefined ? {} : { parent: hit.parent }),
  }]));
}

/** `assembleEvidencePack()` input for an `ask` question (no selection, no notes). */
export function evidenceAssemblyInput(result: Pick<HybridSearchResult, "hits" | "paperVersionIds" | "indexVersionIds">): EvidenceAssemblyInput {
  return { authorizedPaperVersionIds: [...result.paperVersionIds], indexVersionIds: [...result.indexVersionIds], candidates: toEvidenceCandidates(result) };
}
