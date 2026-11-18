/**
 * Fusion, deduplication and rank bonuses (T0049; plan §6.5). Pure and deterministic: the same lists always give the
 * same order.
 *
 * 1. **Reciprocal Rank Fusion** over the dense, English full-text and simple full-text lists:
 *    `score(d) = Σ_r 1 / (k + rank_r(d))`, k = 60. Ties: the better best single rank, then the earlier list, then the
 *    chunk ID.
 * 2. **Pinned label matches**: chunks found by label lookup (an explicit "Table 2" in the question) come first, in
 *    label order, and bypass fusion. They keep their fused list ranks for diagnostics.
 * 3. **Deduplication by element overlap**: candidates of one build are merged when they share an element and their
 *    ranges of that element overlap (sentence-split windows of one long paragraph share a sentence). Transitive. The
 *    merged hit keeps the best position, the union of sources and every piece, and joins texts in reading order.
 * 4. **Rank bonuses** from the router's category priors: a matching hit moves up `ranks` places (the largest matching
 *    bonus, never a sum). Pinned hits stay first.
 * 5. **Comparison**: with two or more papers, hits after the pinned ones alternate between papers (each paper's best
 *    first), so every paper keeps evidence (§8.1 per-paper evidence).
 */
import type { EvidenceItem, PageSpan } from "../research/contracts.ts";
import type { ChunkKind } from "./chunker.ts";
import type { RankBonusRule } from "./config.ts";
import { joinOverlapping } from "./evidence.ts";

export const FUSED_RETRIEVERS = ["dense", "fts_english", "fts_simple"] as const;
export type FusedRetriever = (typeof FUSED_RETRIEVERS)[number];
export type ListName = FusedRetriever | "label";
/** The evidence contract's retrieval sources that search produces. */
export type SearchSource = Extract<EvidenceItem["retrieval"]["sources"][number], "dense" | "fts" | "structural">;

export type RankedList = { retriever: FusedRetriever; chunkIds: readonly string[] };
export type FusedEntry = { chunkId: string; rrfScore: number; ranks: Partial<Record<FusedRetriever, number>> };

/** §6.5 RRF. Each list is in rank order; a repeated ID keeps its first (best) rank. */
export function reciprocalRankFusion(lists: readonly RankedList[], k: number): FusedEntry[] {
  const entries = new Map<string, FusedEntry & { firstList: number }>();
  lists.forEach((list, listIndex) => {
    const seen = new Set<string>();
    list.chunkIds.forEach((chunkId) => {
      if (seen.has(chunkId)) return;
      seen.add(chunkId);
      const rank = seen.size;
      const entry = entries.get(chunkId) ?? { chunkId, rrfScore: 0, ranks: {}, firstList: listIndex };
      entry.rrfScore += 1 / (k + rank);
      entry.ranks[list.retriever] = rank;
      entries.set(chunkId, entry);
    });
  });
  const bestRank = (entry: FusedEntry) => Math.min(...Object.values(entry.ranks));
  return [...entries.values()]
    .sort((a, b) => b.rrfScore - a.rrfScore || bestRank(a) - bestRank(b) || a.firstList - b.firstList || (a.chunkId < b.chunkId ? -1 : a.chunkId > b.chunkId ? 1 : 0))
    .map(({ chunkId, rrfScore, ranks }) => ({ chunkId, rrfScore, ranks }));
}

/** One slice of one element inside a chunk, with that element's location (§6.4 provenance). */
export type ProvenancePiece = {
  chunkId: string;
  elementId: string;
  /** The slice's place in the chunk text (UTF-16). */
  chunkStart: number;
  chunkEnd: number;
  /** The same text's place in the element text (UTF-16). */
  elementStart: number;
  elementEnd: number;
  elementOrdinal: number;
  elementKind: string;
  label?: string;
  latex?: string;
  /** The element's spans of page text (`document_elements.pdf_spans`). */
  pdfSpans: PageSpan[];
};

/** A fused, loaded chunk before deduplication. `position` is its 1-based place after pinning and fusion. */
export type FusionCandidate = {
  chunkId: string;
  indexVersionId: string;
  paperVersionId: string;
  buildId: string;
  kind: ChunkKind;
  /** The chunk's reading order among the set's children. */
  chunkOrdinal: number;
  sectionTitles: string[];
  text: string;
  pieces: ProvenancePiece[];
  parentChunkId: string | null;
  position: number;
  pinned: boolean;
  rrfScore: number;
  ranks: Partial<Record<ListName, number>>;
  denseSimilarity?: number;
  matchedTerms?: number;
};

/** A deduplicated hit: one or more overlapping candidates. */
export type MergedHit = Omit<FusionCandidate, "chunkId" | "parentChunkId"> & {
  /** Merged chunks in reading order. */
  chunkIds: string[];
  parentChunkIds: string[];
  /** Applied after deduplication. */
  bonus: number;
};

const overlaps = (a: ProvenancePiece, b: ProvenancePiece) =>
  a.elementId === b.elementId && a.elementStart < b.elementEnd && b.elementStart < a.elementEnd;

/** True when two candidates of one build share an element and their ranges of it overlap (§6.5). */
export function candidatesOverlap(a: Pick<FusionCandidate, "buildId" | "pieces">, b: Pick<FusionCandidate, "buildId" | "pieces">): boolean {
  return a.buildId === b.buildId && a.pieces.some((piece) => b.pieces.some((other) => overlaps(piece, other)));
}

function minRanks(members: readonly FusionCandidate[]): Partial<Record<ListName, number>> {
  const ranks: Partial<Record<ListName, number>> = {};
  for (const member of members) {
    for (const [name, rank] of Object.entries(member.ranks) as Array<[ListName, number]>) {
      ranks[name] = Math.min(ranks[name] ?? Number.POSITIVE_INFINITY, rank);
    }
  }
  return ranks;
}

const maxDefined = (values: Array<number | undefined>) => {
  const defined = values.filter((value): value is number => value !== undefined);
  return defined.length > 0 ? Math.max(...defined) : undefined;
};

function merge(members: FusionCandidate[]): MergedHit {
  const byPosition = [...members].sort((a, b) => a.position - b.position);
  const ordered = [...members].sort((a, b) => a.chunkOrdinal - b.chunkOrdinal || a.position - b.position);
  const best = byPosition[0];
  const special = byPosition.find((member) => member.kind !== "text");
  const denseSimilarity = maxDefined(members.map((member) => member.denseSimilarity));
  const matchedTerms = maxDefined(members.map((member) => member.matchedTerms));
  return {
    indexVersionId: best.indexVersionId,
    paperVersionId: best.paperVersionId,
    buildId: best.buildId,
    kind: special?.kind ?? best.kind,
    chunkOrdinal: ordered[0].chunkOrdinal,
    sectionTitles: ordered[0].sectionTitles,
    text: ordered.slice(1).reduce((text, member) => joinOverlapping(text, member.text), ordered[0].text),
    pieces: ordered.flatMap((member) => member.pieces),
    chunkIds: ordered.map((member) => member.chunkId),
    parentChunkIds: [...new Set(ordered.flatMap((member) => (member.parentChunkId ? [member.parentChunkId] : [])))],
    position: best.position,
    pinned: members.some((member) => member.pinned),
    rrfScore: Math.max(...members.map((member) => member.rrfScore)),
    ranks: minRanks(members),
    ...(denseSimilarity === undefined ? {} : { denseSimilarity }),
    ...(matchedTerms === undefined ? {} : { matchedTerms }),
    bonus: 0,
  };
}

/** §6.5 deduplication: merges candidates that overlap by element (transitively), ordered by best position. */
export function dedupeByElementOverlap(candidates: readonly FusionCandidate[]): MergedHit[] {
  const parent = candidates.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index])));
  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      if (candidatesOverlap(candidates[i], candidates[j])) parent[find(j)] = find(i);
    }
  }
  const clusters = new Map<number, FusionCandidate[]>();
  candidates.forEach((candidate, index) => clusters.set(find(index), [...(clusters.get(find(index)) ?? []), candidate]));
  return [...clusters.values()].map(merge).sort((a, b) => a.position - b.position);
}

/** The largest bonus of the rules that match the hit (kind or any section title), or 0. */
export function bonusFor(hit: Pick<MergedHit, "kind" | "sectionTitles">, rules: readonly RankBonusRule[]): number {
  let bonus = 0;
  for (const rule of rules) {
    const kindMatch = rule.kinds?.includes(hit.kind) ?? false;
    const pattern = rule.sectionPattern === undefined ? null : new RegExp(rule.sectionPattern, "i");
    const sectionMatch = pattern !== null && hit.sectionTitles.some((title) => pattern.test(title));
    if (kindMatch || sectionMatch) bonus = Math.max(bonus, rule.ranks);
  }
  return bonus;
}

/**
 * §6.5 rank bonuses after fusion: pinned hits first (by position), then by `position − bonus`; at a tie the promoted
 * hit goes first, so a hit at place 5 with a bonus of 3 lands at place 2.
 */
export function applyRankBonuses(hits: readonly MergedHit[], rules: readonly RankBonusRule[]): MergedHit[] {
  const scored = hits.map((hit) => ({ ...hit, bonus: hit.pinned ? 0 : bonusFor(hit, rules) }));
  return scored.sort((a, b) =>
    Number(b.pinned) - Number(a.pinned)
    || (a.position - a.bonus) - (b.position - b.bonus)
    || b.bonus - a.bonus
    || a.position - b.position);
}

/** Comparison questions: after the pinned hits, alternate between papers in the order of each paper's best hit. */
export function interleaveByPaper(hits: readonly MergedHit[]): MergedHit[] {
  const pinned = hits.filter((hit) => hit.pinned);
  const queues = new Map<string, MergedHit[]>();
  for (const hit of hits) {
    if (hit.pinned) continue;
    queues.set(hit.paperVersionId, [...(queues.get(hit.paperVersionId) ?? []), hit]);
  }
  const result = [...pinned];
  const lanes = [...queues.values()];
  for (let round = 0; lanes.some((lane) => round < lane.length); round += 1) {
    for (const lane of lanes) if (round < lane.length) result.push(lane[round]);
  }
  return result;
}

/** Contract retrieval sources of a hit, in the contract's order: dense, fts, structural. */
export function sourcesOf(ranks: Partial<Record<ListName, number>>): SearchSource[] {
  const sources: SearchSource[] = [];
  if (ranks.dense !== undefined) sources.push("dense");
  if (ranks.fts_english !== undefined || ranks.fts_simple !== undefined) sources.push("fts");
  if (ranks.label !== undefined) sources.push("structural");
  return sources;
}
