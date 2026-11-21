/**
 * Embedding providers for the harness and the paced, cached, budgeted embedding loop.
 *
 * - `gemini`: the shipped `requestGeminiEmbeddings()` (src/lib/retrieval/embeddings.ts, the same request and response
 *   validation `embedText()` uses), with `GEMINI_API_KEY` from the process environment. Live mode only.
 * - `fake`: a deterministic hashed bag of words (as T0049's sanity check), unit length, for validating the harness.
 *   It makes dense retrieval a second lexical retriever, so its numbers say nothing about quality.
 */
import { createHash } from "node:crypto";
import { EmbeddingRateLimitedError, GEMINI_EMBEDDING_SPACE, MAX_BATCH_ITEMS, requestGeminiEmbeddings } from "../../../src/lib/retrieval/embeddings.ts";
import type { EmbedderKind } from "./metrics.ts";
import { JsonlCache } from "./cache.ts";
import { Pacer, RateLimitStopError } from "./pacer.ts";

export type BatchEmbedder = {
  kind: EmbedderKind;
  /** Part of the cache key. */
  model: string;
  embed: (texts: readonly string[]) => Promise<number[][]>;
};

/** Per-call timeout for a live embedding batch. */
const EMBED_CALL_TIMEOUT_MS = 60_000;

export function geminiEmbedder(apiKey: string): BatchEmbedder {
  return {
    kind: "gemini",
    model: GEMINI_EMBEDDING_SPACE.model,
    embed: (texts) => requestGeminiEmbeddings({ apiKey, texts, fetch, signal: AbortSignal.timeout(EMBED_CALL_TIMEOUT_MS) }),
  };
}

export const FAKE_EMBEDDING_MODEL = "fake-bow-v1";

/** The shipped prefixes are removed first, so every text does not share the prefix words. */
function stripPrefix(text: string): string {
  return text.replace(/^task: search result \| query: /, "").replace(/^title: [^\n]*? \| text: /, "");
}

/** A hashed bag of words (768 signed buckets), unit length: deterministic and lexical, NOT Gemini. */
export function bagOfWordsVector(text: string, dimensions: number = GEMINI_EMBEDDING_SPACE.dimensions): number[] {
  const vector = new Array<number>(dimensions).fill(0);
  for (const word of stripPrefix(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const digest = createHash("sha256").update(word).digest();
    vector[digest.readUInt16BE(0) % dimensions] += digest[2] & 1 ? 1 : -1;
  }
  vector[0] += 1e-3;
  const norm = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0));
  return vector.map((x) => Number((x / norm).toFixed(7)));
}

export function fakeEmbedder(): BatchEmbedder {
  return { kind: "fake", model: FAKE_EMBEDDING_MODEL, embed: async (texts) => texts.map((text) => bagOfWordsVector(text)) };
}

export type EmbeddingRequest = { key: string; text: string };
export type EmbeddingRunStats = { requested: number; cached: number; embedded: number; calls: number };

/** The requests whose key is not cached yet, deduplicated by key, in input order. */
export function missingEmbeddings(requests: readonly EmbeddingRequest[], cache: Pick<JsonlCache<number[]>, "has">): EmbeddingRequest[] {
  const seen = new Set<string>();
  return requests.filter((request) => {
    if (cache.has(request.key) || seen.has(request.key)) return false;
    seen.add(request.key);
    return true;
  });
}

/**
 * Embeds every uncached request in batches of at most `batchSize` (≤ 100, ≤ the pace), each admitted by the pacer
 * (which enforces the budget), and caches every returned vector immediately. A 429 waits the provider's delay once
 * and retries; a second 429 for the same batch stops the run ({@link RateLimitStopError}).
 */
export async function ensureEmbeddings(
  requests: readonly EmbeddingRequest[],
  options: { embedder: BatchEmbedder; cache: JsonlCache<number[]>; pacer: Pacer; batchSize: number; log?: (line: string) => void },
): Promise<EmbeddingRunStats> {
  const missing = missingEmbeddings(requests, options.cache);
  const batchSize = Math.max(1, Math.min(options.batchSize, MAX_BATCH_ITEMS, options.pacer.perMinute));
  let calls = 0;
  for (let start = 0; start < missing.length; start += batchSize) {
    const batch = missing.slice(start, start + batchSize);
    await options.pacer.acquire(batch.length);
    let vectors: number[][];
    try {
      vectors = await options.embedder.embed(batch.map((request) => request.text));
    } catch (error) {
      if (!(error instanceof EmbeddingRateLimitedError)) throw error;
      options.log?.(`429 from the embedding provider; waiting ${Math.round(error.retryAfterMs / 1000)} s once.`);
      await options.pacer.pause(error.retryAfterMs);
      try {
        vectors = await options.embedder.embed(batch.map((request) => request.text));
      } catch (again) {
        if (again instanceof EmbeddingRateLimitedError) throw new RateLimitStopError("embeddings", again.retryAfterMs);
        throw again;
      }
    }
    calls += 1;
    if (vectors.length !== batch.length) throw new Error("The embedder returned a different number of vectors.");
    batch.forEach((request, index) => options.cache.set(request.key, vectors[index]));
    options.log?.(`embedded ${Math.min(start + batchSize, missing.length)}/${missing.length} (${options.pacer.used} items this run)`);
  }
  return { requested: requests.length, cached: requests.length - missing.length, embedded: missing.length, calls };
}
