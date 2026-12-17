/**
 * Retrieval and gate metrics for the T0054 harness (plan §12.3, §12.4, §12.6, §15 Phase 1 exit gate). Pure and
 * deterministic: every function takes plain data, so `tests/eval-metrics.test.mts` checks them offline.
 *
 * Gold is page-text spans (§12.2: "so it survives rebuilds"). Retrieved evidence is reduced to page-text ranges from
 * its provenance (element ranges inside the elements' `pdfSpans`). A gold span is **covered** by a set of ranges when
 * at least {@link COVERAGE_THRESHOLD} of its non-whitespace characters lie inside them. Coverage is per span, not per
 * element, so a span split across two chunks counts once both halves are retrieved, and an element boundary that a
 * rebuild moves does not change the gold (decision recorded in docs/history/evaluation/T0054-baseline.md).
 */

export type PageRange = { paper: string; page: number; start: number; end: number };
/** The page text the offsets index (stored form); `undefined` counts every character. */
export type TextLookup = (paper: string, page: number) => string | undefined;

/** Half of a gold span's non-whitespace characters (T0049's sanity check used the same half rule over all characters). */
export const COVERAGE_THRESHOLD = 0.5;
/** §15 Phase 1 exit gate (interim): gold-in-pack on answerable items. */
export const GOLD_IN_PACK_GATE = 0.75;
/** §15 Phase 1 exit gate: citation support precision. */
export const CITATION_SUPPORT_GATE = 0.85;
/** §12.6 E3 rule: hybrid must beat the best single retriever by this much gold-in-pack… */
export const E3_MIN_GAIN = 0.03;
/** …and no category may regress by more than this against that retriever. */
export const E3_MAX_CATEGORY_REGRESSION = 0.02;

const WHITESPACE = /\s/;

/** Offsets of the span that count: its non-whitespace characters (all of them when the page text is unknown). */
function countedOffsets(span: PageRange, textOf: TextLookup): number[] {
  const text = textOf(span.paper, span.page);
  const offsets: number[] = [];
  for (let at = span.start; at < span.end; at += 1) if (text === undefined || (at < text.length && !WHITESPACE.test(text[at]))) offsets.push(at);
  return offsets;
}

/** Fraction of the span's counted characters inside the ranges (0 for a span with none). */
export function spanCoverage(span: PageRange, ranges: readonly PageRange[], textOf: TextLookup): number {
  const offsets = countedOffsets(span, textOf);
  if (offsets.length === 0) return 0;
  const relevant = ranges.filter((range) => range.paper === span.paper && range.page === span.page && range.start < span.end && span.start < range.end);
  const inside = offsets.filter((at) => relevant.some((range) => range.start <= at && at < range.end)).length;
  return inside / offsets.length;
}

/**
 * For each span, the 1-based rank at which the union of the first `rank` results first covers it, or null. Each
 * result is the list of page ranges of one retrieved hit, best first.
 */
export function coveredAtRanks(
  spans: readonly PageRange[], ranked: readonly (readonly PageRange[])[], textOf: TextLookup, threshold = COVERAGE_THRESHOLD,
): Array<number | null> {
  return spans.map((span) => {
    const offsets = countedOffsets(span, textOf);
    if (offsets.length === 0) return null;
    const covered = new Set<number>();
    for (let rank = 0; rank < ranked.length; rank += 1) {
      for (const range of ranked[rank]) {
        if (range.paper !== span.paper || range.page !== span.page || range.end <= span.start || span.end <= range.start) continue;
        for (const at of offsets) if (range.start <= at && at < range.end) covered.add(at);
      }
      if (covered.size / offsets.length >= threshold) return rank + 1;
    }
    return null;
  });
}

/** Fraction of spans covered within the first k results (§12.3 Recall@k). */
export function recallAtK(coveredAt: readonly (number | null)[], k: number): number {
  if (coveredAt.length === 0) return 0;
  return coveredAt.filter((rank) => rank !== null && rank <= k).length / coveredAt.length;
}

/** Whether every span is covered within the first k results. */
export function allAtK(coveredAt: readonly (number | null)[], k: number): boolean {
  return coveredAt.length > 0 && coveredAt.every((rank) => rank !== null && rank <= k);
}

/** Reciprocal of the first rank that covers any span; 0 when none does (§12.3 MRR). */
export function reciprocalRank(coveredAt: readonly (number | null)[]): number {
  const ranks = coveredAt.filter((rank): rank is number => rank !== null);
  return ranks.length === 0 ? 0 : 1 / Math.min(...ranks);
}

/**
 * nDCG@k graded by gold span (§12.3): a span is credited (gain 1) at the rank where it becomes covered; the ideal
 * ranking covers one new span per rank.
 */
export function ndcgAtK(coveredAt: readonly (number | null)[], k: number): number {
  if (coveredAt.length === 0) return 0;
  const discount = (rank: number) => 1 / Math.log2(rank + 1);
  const dcg = coveredAt.reduce<number>((sum, rank) => (rank !== null && rank <= k ? sum + discount(rank) : sum), 0);
  let ideal = 0;
  for (let rank = 1; rank <= Math.min(coveredAt.length, k); rank += 1) ideal += discount(rank);
  return dcg / ideal;
}

/** Every gold span covered by the evidence pack's ranges (§12.3 gold-in-pack, "the most important retrieval metric"). */
export function goldInPack(spans: readonly PageRange[], packRanges: readonly PageRange[], textOf: TextLookup, threshold = COVERAGE_THRESHOLD): boolean {
  return spans.length > 0 && spans.every((span) => spanCoverage(span, packRanges, textOf) >= threshold);
}

export type ResultVsDescription = "pass" | "tie" | "fail";

/**
 * §12.3 result-vs-description for items with distractors: the gold (result) is covered at a better rank than the
 * distractor (setup). Covered at the same rank (one merged hit holds both) is a tie; gold never covered is a fail.
 */
export function resultVsDescription(goldCoveredAt: readonly (number | null)[], distractorCoveredAt: readonly (number | null)[]): ResultVsDescription {
  const best = (ranks: readonly (number | null)[]) => {
    const found = ranks.filter((rank): rank is number => rank !== null);
    return found.length === 0 ? null : Math.min(...found);
  };
  const gold = best(goldCoveredAt);
  const distractor = best(distractorCoveredAt);
  if (gold === null) return "fail";
  if (distractor === null || gold < distractor) return "pass";
  return gold === distractor ? "tie" : "fail";
}

// ---------------------------------------------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------------------------------------------

export type ItemOutcome = {
  id: string;
  category: string;
  answerable: boolean;
  recallAt5: number;
  recallAt10: number;
  allGoldAt10: boolean;
  reciprocalRank: number;
  ndcgAt10: number;
  goldInPack: boolean;
  /** Present when the question names a label the router parsed (§12.3 structural accuracy). */
  structural?: boolean;
  /** Present for answerable items with distractors. */
  resultVsDescription?: ResultVsDescription;
  weakRetrieval: boolean;
  /** Best cosine similarity of a dense hit, for τ calibration (F066); absent when dense did not run. */
  bestDenseSimilarity?: number;
  hits: number;
  packItems: number;
  packTokens: number;
  packTruncated: boolean;
  /** The search ran without dense retrieval (only when the experiment intends dense). */
  degraded: string | null;
};

export const mean = (values: readonly number[]) => (values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length);

/** Nearest-rank percentile (p in (0, 1]); null for no values. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

export type CategorySummary = { n: number; recallAt10: number; goldInPack: number };

export type ExperimentSummary = {
  answerable: number;
  unanswerable: number;
  recallAt5: number;
  recallAt10: number;
  allGoldAt10: number;
  mrr: number;
  ndcgAt10: number;
  goldInPack: number;
  structural: { n: number; accuracy: number | null };
  resultVsDescription: { n: number; pass: number; tie: number; fail: number; rate: number | null };
  byCategory: Record<string, CategorySummary>;
  weakRetrieval: { answerableRate: number; unanswerableRate: number };
  bestDenseSimilarity: {
    answerable: { p10: number | null; p50: number | null; p90: number | null };
    unanswerable: { p10: number | null; p50: number | null; p90: number | null };
  };
  meanPackItems: number;
  meanPackTokens: number;
  packTruncatedRate: number;
  degradedRuns: number;
};

/** The §12.3 retrieval metrics over one experiment's items. Ranking metrics use answerable items only. */
export function summarize(outcomes: readonly ItemOutcome[]): ExperimentSummary {
  const answerable = outcomes.filter((outcome) => outcome.answerable);
  const unanswerable = outcomes.filter((outcome) => !outcome.answerable);
  const rate = (rows: readonly ItemOutcome[], pick: (row: ItemOutcome) => boolean) => mean(rows.map((row) => Number(pick(row))));
  const structural = answerable.filter((row) => row.structural !== undefined);
  const rvd = answerable.flatMap((row) => (row.resultVsDescription === undefined ? [] : [row.resultVsDescription]));
  const categories = [...new Set(answerable.map((row) => row.category))].sort();
  const similarity = (rows: readonly ItemOutcome[]) => {
    const values = rows.flatMap((row) => (row.bestDenseSimilarity === undefined ? [] : [row.bestDenseSimilarity]));
    return { p10: percentile(values, 0.1), p50: percentile(values, 0.5), p90: percentile(values, 0.9) };
  };
  return {
    answerable: answerable.length,
    unanswerable: unanswerable.length,
    recallAt5: mean(answerable.map((row) => row.recallAt5)),
    recallAt10: mean(answerable.map((row) => row.recallAt10)),
    allGoldAt10: rate(answerable, (row) => row.allGoldAt10),
    mrr: mean(answerable.map((row) => row.reciprocalRank)),
    ndcgAt10: mean(answerable.map((row) => row.ndcgAt10)),
    goldInPack: rate(answerable, (row) => row.goldInPack),
    structural: { n: structural.length, accuracy: structural.length === 0 ? null : rate(structural, (row) => row.structural === true) },
    resultVsDescription: {
      n: rvd.length, pass: rvd.filter((value) => value === "pass").length, tie: rvd.filter((value) => value === "tie").length,
      fail: rvd.filter((value) => value === "fail").length, rate: rvd.length === 0 ? null : rvd.filter((value) => value === "pass").length / rvd.length,
    },
    byCategory: Object.fromEntries(categories.map((category) => {
      const rows = answerable.filter((row) => row.category === category);
      return [category, { n: rows.length, recallAt10: mean(rows.map((row) => row.recallAt10)), goldInPack: rate(rows, (row) => row.goldInPack) }];
    })),
    weakRetrieval: { answerableRate: rate(answerable, (row) => row.weakRetrieval), unanswerableRate: rate(unanswerable, (row) => row.weakRetrieval) },
    bestDenseSimilarity: { answerable: similarity(answerable), unanswerable: similarity(unanswerable) },
    meanPackItems: mean(outcomes.map((row) => row.packItems)),
    meanPackTokens: mean(outcomes.map((row) => row.packTokens)),
    packTruncatedRate: rate(outcomes, (row) => row.packTruncated),
    degradedRuns: outcomes.filter((row) => row.degraded !== null).length,
  };
}

export type AdoptionDecision = {
  bestSingle: "E1" | "E2";
  gainPp: number;
  regressions: Array<{ category: string; deltaPp: number; n: number }>;
  adopt: boolean;
};

/**
 * §12.6 E3 adoption rule: hybrid gold-in-pack ≥ the best single retriever's + 3 pp, and no category more than 2 pp
 * below that retriever's. Ties for "best single" go to E1.
 */
export function e3AdoptionRule(e1: ExperimentSummary, e2: ExperimentSummary, e3: ExperimentSummary): AdoptionDecision {
  const bestSingle = e2.goldInPack > e1.goldInPack ? "E2" : "E1";
  const best = bestSingle === "E1" ? e1 : e2;
  const gain = e3.goldInPack - best.goldInPack;
  const regressions = Object.entries(e3.byCategory).flatMap(([category, summary]) => {
    const baseline = best.byCategory[category];
    if (!baseline) return [];
    const delta = summary.goldInPack - baseline.goldInPack;
    return delta < -E3_MAX_CATEGORY_REGRESSION - 1e-9 ? [{ category, deltaPp: Number((delta * 100).toFixed(1)), n: summary.n }] : [];
  });
  return { bestSingle, gainPp: Number((gain * 100).toFixed(1)), regressions, adopt: gain >= E3_MIN_GAIN - 1e-9 && regressions.length === 0 };
}

// ---------------------------------------------------------------------------------------------------------------
// Phase 1 exit gate
// ---------------------------------------------------------------------------------------------------------------

export type EmbedderKind = "gemini" | "fake";

export type GateRetrievalInput = {
  split: "dev" | "test";
  embedder: EmbedderKind;
  /** E3 (the shipped hybrid) gold-in-pack on answerable items. */
  goldInPack: number;
  answerable: number;
  unverifiedItems: number;
};

export type GateCitationInput = {
  split: "dev" | "test";
  embedder: EmbedderKind;
  generator: "gemini" | "fake";
  /** Shown citations the owner judged (supported, partial or unsupported). */
  judged: number;
  supported: number;
  /** Shown citations without a judgement. */
  unjudged: number;
  unverifiedItems: number;
};

export type GateCheck = { name: string; status: "pass" | "fail" | "missing"; detail: string };
export type GateDecision = { decision: "GO" | "NO-GO" | "INCOMPLETE"; interim: boolean; checks: GateCheck[] };

/**
 * The Phase 1 exit gate (§15): gold-in-pack ≥ 0.75 and citation support precision ≥ 0.85. Partial support counts
 * as not supported. The decision is INCOMPLETE until every precondition holds: real Gemini embeddings and
 * generation, every evaluated item owner-verified, a fully judged audit, and the test split (or `allowInterim` for a
 * dev-split interim reading, reported as interim). Only then do the thresholds decide GO or NO-GO.
 */
export function phaseOneGate(retrieval: GateRetrievalInput | null, citations: GateCitationInput | null, allowInterim = false): GateDecision {
  const checks: GateCheck[] = [];
  const pre = (name: string, ok: boolean, detail: string) => checks.push({ name, status: ok ? "pass" : "missing", detail });
  if (!retrieval) checks.push({ name: "retrieval results", status: "missing", detail: "Run scripts/eval/retrieval.mts first." });
  if (!citations) checks.push({ name: "scored owner audit", status: "missing", detail: "Run generation.mts run, fill the audit sheet, then generation.mts score." });
  if (retrieval) {
    pre("retrieval: live Gemini embeddings", retrieval.embedder === "gemini", `embedder ${retrieval.embedder}`);
    pre("retrieval: owner-verified items", retrieval.unverifiedItems === 0, `${retrieval.unverifiedItems} evaluated items unverified`);
    pre("retrieval: test split", retrieval.split === "test" || allowInterim, `split ${retrieval.split}${allowInterim ? " (interim allowed)" : ""}`);
  }
  if (citations) {
    pre("generation: live Gemini", citations.generator === "gemini" && citations.embedder === "gemini", `generator ${citations.generator}, embedder ${citations.embedder}`);
    pre("generation: owner-verified items", citations.unverifiedItems === 0, `${citations.unverifiedItems} sampled items unverified`);
    pre("generation: audit complete", citations.unjudged === 0 && citations.judged > 0, `${citations.judged} judged, ${citations.unjudged} not judged`);
    pre("generation: test split", citations.split === "test" || allowInterim, `split ${citations.split}${allowInterim ? " (interim allowed)" : ""}`);
  }
  let thresholdsFailed = false;
  if (retrieval) {
    const ok = retrieval.answerable > 0 && retrieval.goldInPack >= GOLD_IN_PACK_GATE;
    thresholdsFailed ||= !ok;
    checks.push({ name: `gold-in-pack ≥ ${GOLD_IN_PACK_GATE}`, status: ok ? "pass" : "fail", detail: `${retrieval.goldInPack.toFixed(3)} over ${retrieval.answerable} answerable items (E3, ${retrieval.split})` });
  }
  if (citations) {
    const precision = citations.judged === 0 ? null : citations.supported / citations.judged;
    const ok = precision !== null && precision >= CITATION_SUPPORT_GATE;
    thresholdsFailed ||= !ok;
    checks.push({ name: `citation support ≥ ${CITATION_SUPPORT_GATE}`, status: ok ? "pass" : "fail", detail: precision === null ? "no judged citations" : `${precision.toFixed(3)} (${citations.supported}/${citations.judged} supported)` });
  }
  const incomplete = checks.some((check) => check.status === "missing");
  const interim = allowInterim && [retrieval?.split, citations?.split].some((split) => split === "dev");
  return { decision: incomplete ? "INCOMPLETE" : thresholdsFailed ? "NO-GO" : "GO", interim, checks };
}
