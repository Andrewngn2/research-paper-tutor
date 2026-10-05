import "server-only";

import { GeminiConfigurationError, GeminiProviderError } from "./gemini-errors";

const GEMINI_API_ROOT = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_GEMINI_MODEL = "gemini-3.1-flash-lite";
const REQUEST_TIMEOUT_MS = 15_000;

function getGeminiConfiguration(): { apiKey: string; model: string } {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

  if (!apiKey || !/^[a-zA-Z0-9._-]+$/.test(model)) {
    throw new GeminiConfigurationError();
  }

  return { apiKey, model };
}

function hasGeneratedText(value: unknown): boolean {
  if (typeof value !== "object" || value === null || !("candidates" in value)) {
    return false;
  }

  const { candidates } = value;
  if (!Array.isArray(candidates)) {
    return false;
  }

  const candidateValues: unknown[] = candidates;
  return candidateValues.some((candidate) => {
    if (typeof candidate !== "object" || candidate === null || !("content" in candidate)) {
      return false;
    }

    const { content } = candidate;
    if (typeof content !== "object" || content === null || !("parts" in content) || !Array.isArray(content.parts)) {
      return false;
    }

    const parts: unknown[] = content.parts;
    return parts.some((part) =>
      typeof part === "object" && part !== null && "text" in part &&
      typeof part.text === "string" && part.text.trim().length > 0,
    );
  });
}

export async function verifyGeminiConnection(): Promise<void> {
  const { apiKey, model } = getGeminiConfiguration();
  const response = await fetch(`${GEMINI_API_ROOT}/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: "Reply with exactly OK." }] }],
      generationConfig: { maxOutputTokens: 8, temperature: 0 },
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new GeminiProviderError(response.status);
  }

  const payload: unknown = await response.json();
  if (!hasGeneratedText(payload)) {
    throw new Error("Gemini returned no text for the verification request.");
  }
}
