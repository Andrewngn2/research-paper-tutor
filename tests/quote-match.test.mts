import assert from "node:assert/strict";
import test from "node:test";
import { textContainsQuote } from "../src/lib/quote-match.ts";

// Synthetic PDF-extracted text: a line-end hyphen, a pdf.js space before punctuation, a ligature and a soft hyphen.
const pdfText = "We introduce   Kestrel , a method for low-rank adap-\ntation of sensor models. It needs little mem-\nory and is efﬁcient. The sam­ple came from one low-\nrank site.";

test("accepts a quote that crosses a line-end hyphen", () => {
  assert.equal(textContainsQuote(pdfText, "a method for low-rank adaptation of sensor models"), true);
  assert.equal(textContainsQuote(pdfText, "It needs little memory"), true);
});

test("accepts a quote despite a space before punctuation in the source", () => {
  assert.equal(textContainsQuote(pdfText, "We introduce Kestrel, a method"), true);
});

test("accepts ligatures, soft hyphens and a compound split at its own hyphen", () => {
  assert.equal(textContainsQuote(pdfText, "is efficient"), true);
  assert.equal(textContainsQuote(pdfText, "The sample came from one"), true);
  assert.equal(textContainsQuote(pdfText, "one low-rank site"), true);
});

test("accepts the quote that failed in production once both artefacts are present", () => {
  const source = "We introduce   Adam , an algorithm for first-order gradient-based optimization of\nstochastic objective functions, based on adaptive estimates of lower-order mo-\nments. The method is straightforward.";
  const quote = "We introduce Adam, an algorithm for first-order gradient-based optimization of stochastic objective functions, based on adaptive estimates of lower-order moments.";
  assert.equal(textContainsQuote(source, quote), true);
});

test("rejects fabricated, reordered and scattered quotes", () => {
  assert.equal(textContainsQuote(pdfText, "We introduce Kestrel, the best method ever made"), false);
  assert.equal(textContainsQuote(pdfText, "sensor models of low-rank adaptation"), false);
  assert.equal(textContainsQuote(pdfText, "We introduce Kestrel and is efficient"), false);
});

test("stays case-sensitive", () => {
  assert.equal(textContainsQuote(pdfText, "we introduce kestrel, a method"), false);
});

test("enforces the minimum length on the normalized quote", () => {
  assert.equal(textContainsQuote(pdfText, "Kestrel", 12), false);
  assert.equal(textContainsQuote(pdfText, "We introduce Kestrel", 12), true);
  assert.equal(textContainsQuote(pdfText, " , . ", 1), false);
});
