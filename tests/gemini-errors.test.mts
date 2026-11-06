import assert from "node:assert/strict";
import test from "node:test";

import {
  GeminiConfigurationError,
  GeminiInvalidResponseError,
  GeminiProviderError,
  toPublicGeminiError,
  toPublicGuideError,
  toPublicGradingError,
  toPublicReaderQuestionError,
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

test("depleted Gemini credits produce an actionable safe service error", () => {
  const provider = toPublicGeminiError(new GeminiProviderError(402));
  const guide = toPublicGuideError(new GeminiProviderError(402));
  const grading = toPublicGradingError(new GeminiProviderError(402));

  assert.equal(provider.status, 503);
  assert.equal(provider.code, "GEMINI_BILLING_REQUIRED");
  assert.match(guide.message, /no available credits/i);
  assert.match(grading.message, /no available credits/i);
  assert.doesNotMatch(JSON.stringify([provider, guide, grading]), /prepayment|billing account|api key/i);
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

test("grading errors are recoverable and use grading-specific safe messages", () => {
  const invalid = toPublicGradingError(new GeminiInvalidResponseError());
  const outage = toPublicGradingError(new GeminiProviderError(503));
  const unknown = toPublicGradingError(new Error("secret-bearing provider detail"));

  assert.match(invalid.message, /answer is saved/i);
  assert.match(outage.message, /grading again later/i);
  assert.match(unknown.message, /grading could not be completed/i);
  assert.doesNotMatch(JSON.stringify([invalid, outage, unknown]), /secret-bearing/);
});

test("guide validation and provider failures map to safe retry messages", () => {
  const invalid = toPublicGuideError(new GeminiInvalidResponseError());
  const outage = toPublicGuideError(new GeminiProviderError(503));
  const unknown = toPublicGuideError(new Error("secret-bearing provider detail"));

  assert.match(invalid.message, /guide could not be validated/i);
  assert.match(outage.message, /try generating the guide again later/i);
  assert.match(unknown.message, /guide could not be generated/i);
  assert.doesNotMatch(JSON.stringify([invalid, outage, unknown]), /secret-bearing/);
});

test("reader-question errors keep provider status and codes with reader-specific messages", () => {
  const invalid = toPublicReaderQuestionError(new GeminiInvalidResponseError());
  assert.equal(invalid.code, "GEMINI_INVALID_RESPONSE");
  assert.equal(invalid.status, toPublicGeminiError(new GeminiInvalidResponseError()).status);
  assert.match(invalid.message, /try again/i);

  const unavailable = toPublicReaderQuestionError(new GeminiProviderError(503));
  assert.equal(unavailable.code, "GEMINI_UNAVAILABLE");
  assert.equal(unavailable.status, toPublicGeminiError(new GeminiProviderError(503)).status);

  const unknown = toPublicReaderQuestionError(new Error("secret internal detail"));
  assert.equal(unknown.code, "GEMINI_REQUEST_FAILED");
  assert.equal(unknown.status, toPublicGeminiError(new Error("secret internal detail")).status);
  assert.doesNotMatch(unknown.message, /secret internal detail/);
});
