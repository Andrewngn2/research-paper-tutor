import "server-only";

import { reserveAiCall } from "../ai-usage";
import { callWithReservation } from "../ai-usage-policy";
import { getGeminiModelId } from "../gemini";
import { GeminiConfigurationError, GeminiInvalidResponseError, GeminiProviderError } from "../gemini-errors";
import { InvalidResearchAnswerError, answerWithEvidence, extractGeneratedText, type GroundedAnswer, type GroundedAnswerInput, type ResearchAnswerRequestBody } from "./answer";

/**
 * Gemini calls for the research workspace (plan §17.1: research functions live here and import the shared config
 * helpers, so `src/lib/gemini.ts` stays untouched). Server-only; the API key never leaves the server.
 */

const GEMINI_API_ROOT = "https://generativelanguage.googleapis.com/v1beta";
const RESEARCH_ANSWER_TIMEOUT_MS = 45_000;

function getApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new GeminiConfigurationError();
  return apiKey;
}

/**
 * Answers one research question from its evidence pack. Each model call (the first and the optional repair) is
 * reserved against the caller's AI usage like every other capability. Invalid output after the allowed repair throws
 * {@link GeminiInvalidResponseError}; provider failures throw {@link GeminiProviderError}.
 */
export async function generateResearchAnswer(input: GroundedAnswerInput, userId: string): Promise<GroundedAnswer> {
  const apiKey = getApiKey();
  const url = `${GEMINI_API_ROOT}/models/${encodeURIComponent(getGeminiModelId())}:generateContent`;
  const generate = async (body: ResearchAnswerRequestBody): Promise<string | null> => {
    const timeout = AbortSignal.timeout(RESEARCH_ANSWER_TIMEOUT_MS);
    const response = await callWithReservation(() => reserveAiCall(userId), () => fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: input.signal ? AbortSignal.any([input.signal, timeout]) : timeout,
    }));
    if (!response.ok) {
      console.error("Research answer provider request failed", response.status);
      throw new GeminiProviderError(response.status);
    }
    const payload: unknown = await response.json();
    return extractGeneratedText(payload);
  };

  let answer: GroundedAnswer;
  try {
    answer = await answerWithEvidence(input, generate);
  } catch (error: unknown) {
    if (error instanceof InvalidResearchAnswerError) throw new GeminiInvalidResponseError();
    throw error;
  }
  if (answer.verification.securityEvents.length > 0) {
    console.error("Research answer cited evidence outside the authorized papers", answer.verification.securityEvents.length);
  }
  return answer;
}
