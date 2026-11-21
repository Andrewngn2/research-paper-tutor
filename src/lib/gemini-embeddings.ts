import "server-only";

import { GeminiConfigurationError } from "./gemini-errors";
import { requestGeminiEmbeddings } from "./retrieval/embeddings";

/**
 * Embeds a batch of texts (at most 100) in the space's model, `gemini-embedding-2` at 768 dimensions (T0048; plan
 * §6.3, G4). Server-only: the API key is read from `GEMINI_API_KEY` and sent in the `x-goog-api-key` header. The
 * model is fixed by the embedding space (`GEMINI_EMBEDDING_SPACE`), not by `GEMINI_MODEL`, so vectors of different
 * models are never mixed.
 *
 * Callers reserve embedding usage first (`reserve_embedding_usage`, one request per item); this function makes exactly
 * one provider call and never retries. Returns unit-length vectors in input order. Throws
 * {@link GeminiConfigurationError} without a key, `EmbeddingRateLimitedError` on 429, `GeminiProviderError` and
 * `GeminiInvalidResponseError` otherwise.
 */
export async function embedText(texts: readonly string[], signal?: AbortSignal): Promise<number[][]> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new GeminiConfigurationError();
  return requestGeminiEmbeddings({ apiKey, texts, signal, fetch });
}
