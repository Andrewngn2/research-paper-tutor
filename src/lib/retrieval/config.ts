/**
 * Hybrid retrieval parameters (T0049; plan §6.5–6.6). One typed, frozen object so evaluation runs and production
 * answers are reproducible: T0051 records {@link retrievalConfigHash} and the searched index version IDs on each
 * message (§6.6). Every value is a starting point to tune on the benchmark's dev split only (T0054).
 */
import { createHash } from "node:crypto";
import type { ChunkKind } from "./chunker.ts";

/** A deterministic rank bonus applied after fusion (§6.5): never a score change inside a retriever. */
export type RankBonusRule = {
  /** Promote chunks of these kinds. */
  kinds?: readonly ChunkKind[];
  /** Or chunks in a section whose title (any level) matches this pattern (case-insensitive source text). */
  sectionPattern?: string;
  /** How many places the chunk moves up. */
  ranks: number;
};

export type RetrievalConfig = {
  /** Bump whenever a value or the algorithm changes in a way that can change results. */
  version: string;
  /** RRF constant: score(d) = Σ 1 / (k + rank). */
  rrfK: number;
  /** Dense candidates (§6.6 `k_dense`). */
  denseLimit: number;
  /** Full-text candidates per configuration (§6.6 `k_fts`, english and simple each). */
  ftsLimit: number;
  /** Label-lookup rows (chunks holding a labelled element); all exact matches in practice. */
  labelLimit: number;
  /** Candidates kept after fusion (§6.6 fusion pool), before deduplication and bonuses. */
  fusionPool: number;
  /** Papers one search may span (§6.4: ≤ 5 authorized index versions). */
  maxScopeVersions: number;
  /** Longest question accepted, in characters. */
  maxQueryChars: number;
  /** Router-category priors (§6.5, §8.1). When several rules match a chunk, the largest bonus applies (no stacking). */
  rankBonuses: Readonly<Partial<Record<"quantitative" | "math" | "limitations", readonly RankBonusRule[]>>>;
  /**
   * §6.6 weak-retrieval threshold τ on the best dense cosine similarity. `null` until it is calibrated per embedding
   * space on the unanswerable set (T0054); while null, a search with dense results is never flagged weak by τ.
   */
  weakDenseSimilarity: number | null;
  /** §6.6: a full-text hit "matches" the question when it contains at least this many distinct query terms. */
  weakMinMatchedTerms: number;
};

export const RETRIEVAL_CONFIG: Readonly<RetrievalConfig> = Object.freeze({
  version: "retrieval-v1",
  rrfK: 60,
  denseLimit: 30,
  ftsLimit: 30,
  labelLimit: 20,
  fusionPool: 40,
  maxScopeVersions: 5,
  maxQueryChars: 2_000,
  rankBonuses: Object.freeze({
    quantitative: Object.freeze([
      Object.freeze({ kinds: Object.freeze(["table", "figure_caption"] as const), ranks: 3 }),
      Object.freeze({ sectionPattern: "\\b(results?|experiments?|evaluation)\\b", ranks: 3 }),
    ]),
    math: Object.freeze([Object.freeze({ kinds: Object.freeze(["equation"] as const), ranks: 3 })]),
    limitations: Object.freeze([
      Object.freeze({ sectionPattern: "\\b(limitations?|discussion|threats? to validity|future work)\\b", ranks: 3 }),
    ]),
  }),
  weakDenseSimilarity: null,
  weakMinMatchedTerms: 2,
});

/** Canonical JSON: object keys sorted, so the hash does not depend on property order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** `sha256:<hex>` of the canonical config, recorded with each answer (§6.6). */
export function retrievalConfigHash(config: Readonly<RetrievalConfig> = RETRIEVAL_CONFIG): string {
  return `sha256:${createHash("sha256").update(canonical(config)).digest("hex")}`;
}
