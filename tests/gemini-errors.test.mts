import assert from "node:assert/strict";
import test from "node:test";

import {
  GeminiConfigurationError,
  GeminiInvalidResponseError,
  GeminiProviderError,
  toPublicGeminiError,
} from "../src/lib/gemini-errors.ts";

test("missing Gemini configuration produces a safe setup error", () => {
  const result = toPublicGeminiError(new GeminiConfigurationError());

  assert.equal(result.status, 503);
  assert.equal(result.code, "GEMINI_NOT_CONFIGURED");
  assert.match(result.message, /GEMINI_API_KEY/);
});

test("Gemini authentication failures do not expose provider details", () => {
  const result = toPublicGeminiError(new GeminiProviderError(401));

  assert.equal(result.status, 502);
  assert.equal(result.code, "GEMINI_AUTHENTICATION_FAILED");
  assert.doesNotMatch(JSON.stringify(result), /secret-bearing provider detail/i);
});

test("invalid structured model output produces a recoverable safe response", () => {
  const result = toPublicGeminiError(new GeminiInvalidResponseError());

  assert.equal(result.status, 502);
  assert.equal(result.code, "GEMINI_INVALID_RESPONSE");
  assert.match(result.message, /try generating them again/i);
});

test("Gemini rate limits and provider outages map to safe responses", () => {
  assert.equal(toPublicGeminiError(new GeminiProviderError(429)).code, "GEMINI_RATE_LIMITED");
  assert.equal(toPublicGeminiError(new GeminiProviderError(503)).code, "GEMINI_UNAVAILABLE");
});

test("timeouts and unknown errors do not expose raw messages", () => {
  const timeout = new Error("sensitive timeout detail");
  timeout.name = "TimeoutError";
  const timeoutResult = toPublicGeminiError(timeout);
  const failureResult = toPublicGeminiError(new Error("secret-bearing provider detail"));

  assert.equal(timeoutResult.code, "GEMINI_REQUEST_TIMED_OUT");
  assert.equal(failureResult.code, "GEMINI_REQUEST_FAILED");
  assert.doesNotMatch(JSON.stringify([timeoutResult, failureResult]), /sensitive|secret-bearing/);
});
