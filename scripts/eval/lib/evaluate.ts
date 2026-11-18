/**
 * Runs the shipped retrieval (`hybridSearch()` → `assembleEvidencePack()`) for benchmark items and turns each result
 * into page ranges and §12.3 metrics.
 *
 * Experiments (§12.6) differ only in which retriever lists exist; routing, fusion, deduplication, rank bonuses,
 * evidence assembly and every parameter are the shipped `RETRIEVAL_CONFIG`:
 * - E1 dense only: the full-text and label RPCs answer empty;
 * - E2 full-text only: the dense and label RPCs answer empty;
 * - E3 hybrid RRF: the shipped pipeline unchanged (dense + English and simple full-text + label pinning).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { assembleEvidencePack, estimateTokens } from "../../../src/lib/retrieval/evidence.ts";
import { GEMINI_EMBEDDING_SPACE } from "../../../src/lib/retrieval/embeddings.ts";
import { evidenceAssemblyInput, hybridSearch, type HybridSearchResult, type SearchDependencies } from "../../../src/lib/retrieval/search.ts";
import type { ChunkSet } from "../../../src/lib/retrieval/chunker.ts";
import type { BenchmarkItem, DocumentElement, EvidenceItem, EvidencePack, PageSpan } from "../../../src/lib/research/contracts.ts";
import { embeddingCacheKey, type JsonlCache } from "./cache.ts";
import { isAnswerable, paperKey } from "./benchmark.ts";
import { EVAL_USER_ID, type CorpusEntry, type IndexedPaper } from "./ingest.ts";
import {
  COVERAGE_THRESHOLD, allAtK, coveredAtRanks, goldInPack, ndcgAtK, recallAtK, reciprocalRank, resultVsDescription, spanCoverage,
  type ItemOutcome, type PageRange, type TextLookup,
} from "./metrics.ts";

export type ExperimentId = "E1" | "E2" | "E3";

export const EXPERIMENTS: Readonly<Record<ExperimentId, { label: string; disabled: readonly string[] }>> = Object.freeze({
  E1: { label: "Dense only", disabled: ["search_chunks_fts", "search_elements_by_label"] },
  E2: { label: "Full-text only (English + simple)", disabled: ["search_chunks_dense", "search_elements_by_label"] },
  E3: { label: "Hybrid RRF (shipped: dense + full-text + label pinning)", disabled: [] },
});

export const EXPERIMENT_IDS: readonly ExperimentId[] = ["E1", "E2", "E3"];

// ---------------------------------------------------------------------------------------------------------------
// Corpus lookup: paper keys, page text and chunk pieces per build
// ---------------------------------------------------------------------------------------------------------------

type BuildLookup = { paper: string; elements: Map<string, DocumentElement>; pieces: Map<string, Array<{ start: number; end: number }>> };

export type CorpusLookup = {
  textOf: TextLookup;
  paperOfVersion: Map<string, string>;
  versionOfPaper: Map<string, string>;
  builds: Map<string, BuildLookup>;
};

function piecesByElement(set: ChunkSet): Map<string, Array<{ start: number; end: number }>> {
  const pieces = new Map<string, Array<{ start: number; end: number }>>();
  for (const chunk of [...set.children, ...set.parents]) {
    for (const piece of chunk.pieces) pieces.set(piece.elementId, [...(pieces.get(piece.elementId) ?? []), { start: piece.elementStart, end: piece.elementEnd }]);
  }
  return pieces;
}

export function corpusLookup(entries: readonly CorpusEntry[], indexed: readonly IndexedPaper[]): CorpusLookup {
  const pageText = new Map<string, string>();
  const builds = new Map<string, BuildLookup>();
  const paperOfVersion = new Map<string, string>();
  const versionOfPaper = new Map<string, string>();
  for (const entry of entries) {
    const row = indexed.find((paper) => paper.key === entry.paper.key);
    if (!row) throw new Error(`${entry.paper.key} is not indexed.`);
    for (const page of entry.build.pages) pageText.set(`${entry.paper.key}|${page.page}`, page.text);
    builds.set(row.buildId, { paper: entry.paper.key, elements: new Map(entry.build.elements.map((element) => [element.id, element])), pieces: piecesByElement(entry.set) });
    paperOfVersion.set(row.paperVersionId, entry.paper.key);
    versionOfPaper.set(entry.paper.key, row.paperVersionId);
  }
  return { textOf: (paper, page) => pageText.get(`${paper}|${page}`), paperOfVersion, versionOfPaper, builds };
}

/** Page ranges of an element range: offsets inside a single-span element map exactly; otherwise its whole spans. */
export function elementRangeOnPages(paper: string, pdfSpans: readonly PageSpan[], start: number, end: number): PageRange[] {
  if (pdfSpans.length === 1) {
    const [span] = pdfSpans;
    return [{ paper, page: span.page, start: span.start + start, end: Math.min(span.end, span.start + end) }];
  }
  return pdfSpans.map((span) => ({ paper, page: span.page, start: span.start, end: span.end }));
}

/** The page ranges of one search hit, from its provenance pieces. */
export function hitRanges(hit: HybridSearchResult["hits"][number], lookup: CorpusLookup): PageRange[] {
  const paper = lookup.paperOfVersion.get(hit.paperVersionId);
  if (!paper) return [];
  return hit.provenance.flatMap((piece) => elementRangeOnPages(paper, piece.pdfSpans, piece.elementStart, piece.elementEnd));
}

/**
 * The page ranges an evidence item's text actually contains. Evidence items list element IDs but not ranges, and a
 * long paragraph is split into sentence windows, so an element counts only where its text appears: the whole
 * element when the item contains it, else each chunk piece of that element whose text the item contains.
 */
export function evidenceItemRanges(item: EvidenceItem, lookup: CorpusLookup): PageRange[] {
  const build = item.buildId ? lookup.builds.get(item.buildId) : undefined;
  if (!build) return [];
  return item.elementIds.flatMap((elementId) => {
    const element = build.elements.get(elementId);
    if (!element) return [];
    const whole = element.text.trim();
    if (whole.length > 0 && item.text.includes(whole)) return element.pdfSpans.map((span) => ({ paper: build.paper, page: span.page, start: span.start, end: span.end }));
    return (build.pieces.get(elementId) ?? []).flatMap((piece) => {
      const text = element.text.slice(piece.start, piece.end);
      return text.trim().length > 0 && item.text.includes(text) ? elementRangeOnPages(build.paper, element.pdfSpans, piece.start, piece.end) : [];
    });
  });
}

export const packRanges = (pack: EvidencePack | null, lookup: CorpusLookup) => (pack ? pack.items.flatMap((item) => evidenceItemRanges(item, lookup)) : []);

// ---------------------------------------------------------------------------------------------------------------
// Running one item
// ---------------------------------------------------------------------------------------------------------------

/** Search dependencies over the eval database: no budget reservation, query vectors from the cache only. */
export function evalSearchDependencies(client: SupabaseClient, vectors: JsonlCache<number[]>, model: string): SearchDependencies {
  return {
    client,
    reserveQueryEmbedding: async () => {},
    embedQuery: async (text) => {
      const vector = vectors.get(embeddingCacheKey(GEMINI_EMBEDDING_SPACE, model, "query", text));
      if (!vector) throw new Error("The query vector is not cached; the harness embeds every query before searching.");
      return vector;
    },
  };
}

export type ItemRun = { result: HybridSearchResult; pack: EvidencePack | null; outcome: ItemOutcome };

/** What the experiment intends to run: degraded dense is reported only when dense was meant to run; structural accuracy only with label lookup. */
export type RunIntent = { dense: boolean; labels: boolean };
export const intentOf = (id: ExperimentId): RunIntent => ({ dense: !EXPERIMENTS[id].disabled.includes("search_chunks_dense"), labels: !EXPERIMENTS[id].disabled.includes("search_elements_by_label") });

export async function runItem(item: BenchmarkItem, deps: SearchDependencies, lookup: CorpusLookup, intent: RunIntent): Promise<ItemRun> {
  const paperVersionIds = item.papers.map((paper) => {
    const id = lookup.versionOfPaper.get(paperKey(paper));
    if (!id) throw new Error(`${item.id}: paper ${paperKey(paper)} is not indexed.`);
    return id;
  });
  const result = await hybridSearch(deps, { userId: EVAL_USER_ID, paperVersionIds, question: item.question });
  const { pack } = assembleEvidencePack(evidenceAssemblyInput(result));
  return { result, pack, outcome: scoreItem(item, result, pack, lookup, intent) };
}

const toRange = (span: BenchmarkItem["gold"]["spans"][number]): PageRange => ({ paper: paperKey(span.paper), page: span.page, start: span.start, end: span.end });

/** §12.3 metrics of one item's search result and pack. */
export function scoreItem(item: BenchmarkItem, result: HybridSearchResult, pack: EvidencePack | null, lookup: CorpusLookup, intent: RunIntent): ItemOutcome {
  const ranked = result.hits.map((hit) => hitRanges(hit, lookup));
  const gold = item.gold.spans.map(toRange);
  const coveredAt = coveredAtRanks(gold, ranked, lookup.textOf);
  const distractors = (item.gold.distractors ?? []).map(toRange);
  const pinned = result.hits.filter((hit) => hit.pinned).flatMap((hit) => hitRanges(hit, lookup));
  const dense = result.hits.flatMap((hit) => (hit.denseSimilarity === undefined ? [] : [hit.denseSimilarity]));
  const answerable = isAnswerable(item);
  return {
    id: item.id,
    category: item.category,
    answerable,
    recallAt5: recallAtK(coveredAt, 5),
    recallAt10: recallAtK(coveredAt, 10),
    allGoldAt10: allAtK(coveredAt, 10),
    reciprocalRank: reciprocalRank(coveredAt),
    ndcgAt10: ndcgAtK(coveredAt, 10),
    goldInPack: goldInPack(gold, packRanges(pack, lookup), lookup.textOf),
    ...(answerable && intent.labels && result.route.labels.length > 0
      ? { structural: result.missingReferences.length === 0 && pinned.length > 0 && gold.some((span) => spanCoverage(span, pinned, lookup.textOf) >= COVERAGE_THRESHOLD) }
      : {}),
    ...(answerable && distractors.length > 0 ? { resultVsDescription: resultVsDescription(coveredAt, coveredAtRanks(distractors, ranked, lookup.textOf)) } : {}),
    weakRetrieval: result.weakRetrieval,
    ...(dense.length === 0 ? {} : { bestDenseSimilarity: Math.max(...dense) }),
    hits: result.hits.length,
    packItems: pack?.items.length ?? 0,
    packTokens: pack ? pack.items.reduce((sum, packItem) => sum + estimateTokens(packItem.text, packItem.latex), 0) : 0,
    packTruncated: pack?.truncated ?? false,
    degraded: intent.dense ? result.degraded?.reason ?? null : null,
  };
}
