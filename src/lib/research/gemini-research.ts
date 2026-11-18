import "server-only";

import { reserveAiCall } from "../ai-usage";
import { callWithReservation } from "../ai-usage-policy";
import { getGeminiModelId } from "../gemini";
import { GeminiConfigurationError, GeminiInvalidResponseError } from "../gemini-errors";
import { InvalidResearchAnswerError, answerWithEvidence, type GroundedAnswer, type GroundedAnswerInput, type ResearchAnswerRequestBody } from "./answer";
import { requestResearchAnswerText } from "./gemini-research-request";

/**
 * Gemini calls for the research workspace (plan §17.1: research functions live here and import the shared config
 * helpers, so `src/lib/gemini.ts` stays untouched). Server-only; the API key never leaves the server.
 */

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
  const model = getGeminiModelId();
  // The request itself is shared with the T0054 evaluation harness; each call is reserved against the caller's usage.
  const generate = (body: ResearchAnswerRequestBody): Promise<string | null> => requestResearchAnswerText({
    apiKey, model, body, signal: input.signal,
    send: (url, init) => callWithReservation(() => reserveAiCall(userId), () => fetch(url, init)),
  });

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
