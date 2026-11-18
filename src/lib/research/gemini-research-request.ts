/**
 * One Gemini `generateContent` request for a research answer: the URL, headers, timeout and response handling that
 * `generateResearchAnswer()` (src/lib/research/gemini-research.ts, server-only) uses. Moved here unchanged (T0054) so
 * the evaluation harness (scripts/eval/generation.mts) sends exactly the same request under Node. It imports nothing
 * server-only and reads no environment: the caller passes the key, the model and the transport (`send`), which in
 * the app reserves the caller's AI usage around `fetch`.
 */
import { GeminiProviderError } from "../gemini-errors.ts";
import { extractGeneratedText, type ResearchAnswerRequestBody } from "./answer.ts";

const GEMINI_API_ROOT = "https://generativelanguage.googleapis.com/v1beta";
export const RESEARCH_ANSWER_TIMEOUT_MS = 45_000;

export type ResearchAnswerTransport = (url: string, init: RequestInit) => Promise<Response>;

export type ResearchAnswerTextRequest = {
  apiKey: string;
  model: string;
  body: ResearchAnswerRequestBody;
  signal?: AbortSignal;
  send: ResearchAnswerTransport;
};

/** The generated text of one call, or `null` when the response had none. Throws `GeminiProviderError` on a non-2xx status. */
export async function requestResearchAnswerText(request: ResearchAnswerTextRequest): Promise<string | null> {
  const url = `${GEMINI_API_ROOT}/models/${encodeURIComponent(request.model)}:generateContent`;
  const timeout = AbortSignal.timeout(RESEARCH_ANSWER_TIMEOUT_MS);
  const response = await request.send(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": request.apiKey },
    body: JSON.stringify(request.body),
    cache: "no-store",
    signal: request.signal ? AbortSignal.any([request.signal, timeout]) : timeout,
  });
  if (!response.ok) {
    console.error("Research answer provider request failed", response.status);
    throw new GeminiProviderError(response.status);
  }
  const payload: unknown = await response.json();
  return extractGeneratedText(payload);
}
