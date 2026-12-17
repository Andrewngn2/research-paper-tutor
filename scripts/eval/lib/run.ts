/**
 * What retrieval.mts and generation.mts share: choosing the embedder, planning and paying for the embeddings
 * (cached, paced, budgeted), the dry-run estimate, and indexing the split's papers in the evaluation database.
 */
import type { Db } from "../../../src/lib/db.ts";
import { GEMINI_EMBEDDING_SPACE } from "../../../src/lib/retrieval/embeddings.ts";
import type { BenchmarkItem } from "../../../src/lib/research/contracts.ts";
import { papersOf, type Split } from "./benchmark.ts";
import { JsonlCache, VectorSchema, embeddingCachePath } from "./cache.ts";
import { CACHE_DIR, UsageError, intOption, type ParsedArgs } from "./common.ts";
import { chunkBuild, loadBuild, loadCorpus, type BuildSource } from "./corpus.ts";
import { ensureEmbeddings, fakeEmbedder, geminiEmbedder, missingEmbeddings, type BatchEmbedder, type EmbeddingRunStats } from "./embedders.ts";
import { corpusLookup, type CorpusLookup } from "./evaluate.ts";
import { embeddableChildren, ensureIndexedCorpus, planEmbeddingRequests, type CorpusEntry, type IndexedPaper } from "./ingest.ts";
import type { EmbedderKind } from "./metrics.ts";
import { Pacer, estimatePace, type PaceEstimate } from "./pacer.ts";
import { assertEvalDatabase, connectEvalDb, instrumentEvalDb, pgTargetFromEnv, type PgTarget } from "./pg-rpc.ts";

export type RunMode = "dry-run" | "fake" | "live";

/** T0048: free tier 100 embedding requests (batch items) per minute; the harness defaults to half. */
export const DEFAULT_EMBED_ITEMS_PER_MINUTE = 50;
/** Assumed free-tier daily embedding limit for the estimate (unpublished; T0048 could not measure it). */
export const ASSUMED_DAILY_EMBED_LIMIT = 1_000;
/** The pace of a fake run: effectively none. */
const UNPACED_PER_MINUTE = 1_000_000;
/** Default per-run embedding budget: half the assumed daily limit. */
export const DEFAULT_MAX_EMBED_ITEMS = 500;

/** Generation sample size and pace defaults (free-tier generation is ~15 RPM; the harness uses 10). */
export const DEFAULT_GENERATION_SAMPLE = 20;
export const DEFAULT_GENERATE_PER_MINUTE = 10;
/** §14.1 r: the expected repair-call rate, for the estimate. */
export const EXPECTED_REPAIR_RATE = 0.1;

export const RUN_OPTIONS = {
  "dry-run": "flag", "fake-embeddings": "flag", live: "flag", split: "value", "i-have-verified": "flag", "build-source": "value",
  "embed-per-minute": "value", "max-embed-items": "value", out: "value", help: "flag",
} as const;

export function runMode(args: ParsedArgs): RunMode {
  const chosen = (["dry-run", "fake-embeddings", "live"] as const).filter((flag) => args.flags.has(flag));
  if (chosen.length !== 1) throw new UsageError("Choose exactly one of --dry-run, --fake-embeddings (harness validation) or --live (Gemini).");
  return chosen[0] === "fake-embeddings" ? "fake" : chosen[0];
}

export function buildSourceOption(args: ParsedArgs): "auto" | BuildSource {
  const value = args.values.get("build-source") ?? "auto";
  if (value !== "auto" && value !== "pdf" && value !== "fixture") throw new UsageError("--build-source must be auto, pdf or fixture.");
  return value;
}

export function outDir(args: ParsedArgs): string {
  return (args.values.get("out") ?? `${CACHE_DIR}results`).replace(/\/?$/, "/");
}

/** The embedder of a fake or live run. Live reads GEMINI_API_KEY from the process environment only. */
export function embedderFor(mode: Exclude<RunMode, "dry-run">): BatchEmbedder {
  if (mode === "fake") return fakeEmbedder();
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new UsageError("--live needs GEMINI_API_KEY in the environment (for example: node --env-file=.env.local scripts/eval/…).");
  return geminiEmbedder(apiKey);
}

export const embedderKind = (embedder: BatchEmbedder): EmbedderKind => embedder.kind;

/** The split's papers as built (cached PDF builds, else element fixtures) and chunked by the shipped code. */
export function corpusEntries(items: readonly BenchmarkItem[], preference: "auto" | BuildSource): CorpusEntry[] {
  const keys = new Set(papersOf(items));
  return loadCorpus().filter((paper) => keys.has(paper.key)).map((paper) => {
    const build = loadBuild(paper, preference);
    return { paper, build, set: chunkBuild(paper, build) };
  });
}

export type EmbeddingEstimate = {
  documents: { needed: number; missing: number };
  queries: { needed: number; missing: number };
  pace: PaceEstimate;
  itemsPerMinute: number;
  shareOfAssumedDailyLimit: number;
};

/** What a live run would embed (missing from the Gemini cache) and how long it takes at the pace. */
export function estimateEmbeddings(entries: readonly CorpusEntry[], items: readonly BenchmarkItem[], itemsPerMinute: number): EmbeddingEstimate {
  const cache = new JsonlCache(embeddingCachePath(CACHE_DIR, GEMINI_EMBEDDING_SPACE.model), VectorSchema);
  const { documents, queries } = planEmbeddingRequests(entries, items, GEMINI_EMBEDDING_SPACE.model);
  const missingDocuments = missingEmbeddings(documents, cache).length;
  const missingQueries = missingEmbeddings(queries, cache).length;
  const units = missingDocuments + missingQueries;
  return {
    documents: { needed: documents.length, missing: missingDocuments },
    queries: { needed: queries.length, missing: missingQueries },
    pace: estimatePace(units, itemsPerMinute, 100),
    itemsPerMinute,
    shareOfAssumedDailyLimit: units / ASSUMED_DAILY_EMBED_LIMIT,
  };
}

export type PreparedRun = {
  split: Split;
  embedder: BatchEmbedder;
  vectors: JsonlCache<number[]>;
  target: PgTarget;
  entries: CorpusEntry[];
  indexed: IndexedPaper[];
  lookup: CorpusLookup;
  embedStats: EmbeddingRunStats;
  embedPacer: Pacer;
  /** The eval database, counting RPCs; `disabled` RPCs answer empty (the E1/E2 ablations). */
  db: (disabled?: readonly string[]) => Db;
  rpcCalls: Map<string, number>;
  /** Closes the eval database's connections; call it when the run is done. */
  end: () => Promise<void>;
};

/**
 * Embeds what is missing (documents first, then queries), then indexes the papers. Throws `BudgetExhaustedError` or
 * `RateLimitStopError` (from the pacer) to stop cleanly; everything embedded so far stays cached.
 */
export async function prepareRun(options: {
  split: Split; items: readonly BenchmarkItem[]; mode: Exclude<RunMode, "dry-run">; args: ParsedArgs; log: (line: string) => void;
  /** Items whose papers make up the corpus (default `items`): the whole split, so a sample indexes the same papers. */
  corpusItems?: readonly BenchmarkItem[];
}): Promise<PreparedRun> {
  const { args, log } = options;
  const embedder = embedderFor(options.mode);
  const target = pgTargetFromEnv();
  assertEvalDatabase(target);
  const entries = corpusEntries(options.corpusItems ?? options.items, buildSourceOption(args));
  for (const entry of entries) log(`${entry.paper.key}: ${entry.build.source} build, ${entry.build.elements.length} elements, ${embeddableChildren(entry.set).length} embeddable children`);
  if (options.mode === "live" && entries.some((entry) => entry.build.source !== "pdf")) {
    log("warning: some builds come from the element fixtures (no line boxes): citations can only be element_only. Run build-fixtures.mts first for a real PDF build.");
  }
  const vectors = new JsonlCache(embeddingCachePath(CACHE_DIR, embedder.model), VectorSchema);
  const { documents, queries } = planEmbeddingRequests(entries, options.items, embedder.model);
  // Fake vectors cost nothing: unpaced and unbudgeted unless the options are given (to exercise pacing offline).
  const fake = embedder.kind === "fake";
  const embedPacer = new Pacer({
    label: "embedding items",
    perMinute: intOption(args, "embed-per-minute", fake ? UNPACED_PER_MINUTE : DEFAULT_EMBED_ITEMS_PER_MINUTE, 1),
    budget: intOption(args, "max-embed-items", fake ? Number.MAX_SAFE_INTEGER : DEFAULT_MAX_EMBED_ITEMS),
  });
  const embedStats = await ensureEmbeddings([...documents, ...queries], { embedder, cache: vectors, pacer: embedPacer, batchSize: 100, log });
  log(`embeddings: ${embedStats.requested} needed, ${embedStats.cached} cached, ${embedStats.embedded} embedded in ${embedStats.calls} calls (waited ${Math.round(embedPacer.waitedMs / 1000)} s)`);
  const rpcCalls = new Map<string, number>();
  const connection = connectEvalDb(target);
  const db = (disabled: readonly string[] = []) => instrumentEvalDb(connection.db, { disabled: new Set(disabled), onCall: (fn) => rpcCalls.set(fn, (rpcCalls.get(fn) ?? 0) + 1) });
  const allArxivIds = loadCorpus().map((paper) => paper.arxivId);
  try {
    const { papers: indexed } = await ensureIndexedCorpus(db(), target, entries, vectors, embedder.model, allArxivIds, log);
    return { split: options.split, embedder, vectors, target, entries, indexed, lookup: corpusLookup(entries, indexed), embedStats, embedPacer, db, rpcCalls, end: connection.end };
  } catch (error) {
    await connection.end();
    throw error;
  }
}
