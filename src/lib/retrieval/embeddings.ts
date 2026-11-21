/**
 * The embedding space and the Gemini batch embedding request (T0048; plan §6.3, G4). Pure apart from the injected
 * `fetch`: no environment, no clock. The server-only entry point that supplies the API key is `embedText()` in
 * `src/lib/gemini-embeddings.ts`; this module is separate so tests can run it under Node without Next's
 * `server-only` package.
 *
 * Measured in T0039 §8: `models/gemini-embedding-2` answers `batchEmbedContents` with at most 100 items per call;
 * `outputDimensionality: 768` returns 768 values; on the free tier each item counts as one request against
 * 100 requests per minute per project and model, and a 429 carries a retry delay (about 35 s).
 */
import { z } from "zod";
import { GeminiInvalidResponseError, GeminiProviderError } from "../gemini-errors.ts";

/**
 * The one embedding space (G4), as the migration `20261118140000_embeddings_index.sql` seeds it in
 * `embedding_spaces`. The model is part of the space, not configuration: vectors of different models must never be
 * mixed in one space, so changing the model or a prefix means a new space id and a new index version (§6.3).
 */
export const GEMINI_EMBEDDING_SPACE = Object.freeze({
  id: "gemini-embedding-2@768",
  provider: "gemini",
  model: "gemini-embedding-2",
  dimensions: 768,
  normalized: true,
});
export type EmbeddingSpace = typeof GEMINI_EMBEDDING_SPACE;

/** Gemini rejects more than 100 items per batch call (T0039: 101 → 400). */
export const MAX_BATCH_ITEMS = 100;
/** gemini-embedding-2's input limit is 8,192 tokens; chunks are ≤ 12,000 characters, so this bound is never reached. */
export const MAX_EMBEDDING_TEXT_CHARS = 30_000;
/** Vectors whose length is below this are treated as invalid output (they cannot be normalized meaningfully). */
const MIN_NORM = 1e-6;

const GEMINI_API_ROOT = "https://generativelanguage.googleapis.com/v1beta";

const collapse = (value: string) => value.replace(/\s+/g, " ").trim();

/**
 * §6.3 document text: `title: <paper title> | text: <context_header>\n<chunk text>`. The chunk text is passed
 * verbatim; the title is whitespace-collapsed (it is a single line in the prefix).
 */
export function documentEmbeddingText(title: string, contextHeader: string, text: string): string {
  return `title: ${collapse(title) || "none"} | text: ${contextHeader}\n${text}`;
}

/** §6.3 query text (used by T0049's query path; recorded here so both prefixes live with the space). */
export function queryEmbeddingText(question: string): string {
  return `task: search result | query: ${question}`;
}

/** Gemini answered 429: wait at least `retryAfterMs` before the next embedding request. */
export class EmbeddingRateLimitedError extends Error {
  readonly retryAfterMs: number;

  constructor(retryAfterMs: number) {
    super("Gemini's embedding request limit was reached.");
    this.name = "EmbeddingRateLimitedError";
    this.retryAfterMs = retryAfterMs;
  }
}

/** Without a usable delay from Gemini, wait one minute (the per-minute quota window). */
export const DEFAULT_RATE_LIMIT_DELAY_MS = 60_000;
const MAX_RATE_LIMIT_DELAY_MS = 24 * 60 * 60 * 1000;

const RetryInfoSchema = z.object({ "@type": z.string(), retryDelay: z.string().regex(/^\d+(\.\d+)?s$/) });
const ErrorBodySchema = z.object({ error: z.object({ details: z.array(z.unknown()).optional() }) });

/**
 * How long a 429 asks the caller to wait: the `google.rpc.RetryInfo` detail's `retryDelay` ("35s", "1.5s"), else a
 * `Retry-After` header in seconds, else one minute. Bounded to one day.
 */
export function rateLimitDelayMs(body: unknown, retryAfterHeader: string | null): number {
  const parsed = ErrorBodySchema.safeParse(body);
  const details = parsed.success ? parsed.data.error.details ?? [] : [];
  let delay: number | null = null;
  for (const detail of details) {
    const info = RetryInfoSchema.safeParse(detail);
    if (info.success && info.data["@type"].endsWith("google.rpc.RetryInfo")) delay = Math.ceil(Number(info.data.retryDelay.slice(0, -1)) * 1000);
  }
  if (delay === null && retryAfterHeader !== null && /^\d{1,6}$/.test(retryAfterHeader.trim())) delay = Number(retryAfterHeader.trim()) * 1000;
  return Math.min(Math.max(delay ?? DEFAULT_RATE_LIMIT_DELAY_MS, 1_000), MAX_RATE_LIMIT_DELAY_MS);
}

/** The `batchEmbedContents` request body for the texts in the space. */
export function batchEmbedRequestBody(texts: readonly string[], space: EmbeddingSpace = GEMINI_EMBEDDING_SPACE) {
  return {
    requests: texts.map((text) => ({
      model: `models/${space.model}`,
      content: { parts: [{ text }] },
      outputDimensionality: space.dimensions,
    })),
  };
}

/**
 * Validates a `batchEmbedContents` response: exactly one embedding per text, each with the space's dimensions of
 * finite numbers and a non-zero length, and returns them scaled to unit length (§6.3: the space is normalized; Gemini
 * already returns unit vectors at 768 dimensions, so this only removes rounding). Throws
 * {@link GeminiInvalidResponseError} otherwise.
 */
export function parseBatchEmbedResponse(value: unknown, expected: number, space: EmbeddingSpace = GEMINI_EMBEDDING_SPACE): number[][] {
  const schema = z.object({
    embeddings: z.array(z.object({ values: z.array(z.number().refine(Number.isFinite)).length(space.dimensions) })).length(expected),
  });
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new GeminiInvalidResponseError();
  return parsed.data.embeddings.map(({ values }) => {
    const norm = Math.sqrt(values.reduce((sum, x) => sum + x * x, 0));
    if (!Number.isFinite(norm) || norm < MIN_NORM) throw new GeminiInvalidResponseError();
    return values.map((x) => x / norm);
  });
}

export type BatchEmbedRequest = {
  apiKey: string;
  texts: readonly string[];
  fetch: typeof fetch;
  signal?: AbortSignal;
  space?: EmbeddingSpace;
};

/**
 * One `batchEmbedContents` call. The key travels in the `x-goog-api-key` header, never in the URL. Throws
 * {@link EmbeddingRateLimitedError} on 429, {@link GeminiProviderError} on any other unsuccessful status, and
 * {@link GeminiInvalidResponseError} for an unusable body; a timeout or network failure is the fetch error.
 */
export async function requestGeminiEmbeddings(request: BatchEmbedRequest): Promise<number[][]> {
  const space = request.space ?? GEMINI_EMBEDDING_SPACE;
  const texts = z.array(z.string().min(1).max(MAX_EMBEDDING_TEXT_CHARS)).min(1).max(MAX_BATCH_ITEMS).parse(request.texts);
  const response = await request.fetch(`${GEMINI_API_ROOT}/models/${encodeURIComponent(space.model)}:batchEmbedContents`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": request.apiKey },
    body: JSON.stringify(batchEmbedRequestBody(texts, space)),
    cache: "no-store",
    redirect: "error",
    signal: request.signal,
  });
  if (response.status === 429) {
    const body: unknown = await response.json().catch(() => null);
    throw new EmbeddingRateLimitedError(rateLimitDelayMs(body, response.headers.get("retry-after")));
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new GeminiProviderError(response.status);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new GeminiInvalidResponseError();
  }
  return parseBatchEmbedResponse(payload, texts.length, space);
}
