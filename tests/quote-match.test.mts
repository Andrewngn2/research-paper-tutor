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

test("F142: LaTeX formatting commands are ignored, so a quote that only reformats math still matches", () => {
  const source = "| \\displaystyle\\text{where}~\\mathrm{head_{i}}\n | \\displaystyle=\\mathrm{Attention}(QW^{Q}_{i},KW^{K}_{i},VW^{V}_{i})\n\nInstead of performing a single attention function with d_{\\text{model}}-dimensional keys, we project them.";
  assert.equal(textContainsQuote(source, "\\text{where}~\\text{head}_{i}=\\text{Attention}(QW^{Q}_{i},KW^{K}_{i},VW^{V}_{i})"), true);
  assert.equal(textContainsQuote(source, "Instead of performing a single attention function with d_model-dimensional keys"), true);
  assert.equal(textContainsQuote(source, "with \\mathbf{d}_{\\textrm{model}}-dimensional keys"), true);
});

test("F142: symbol commands and words still have to match", () => {
  const source = "The rate \\alpha increases while \\beta stays fixed, with W\\in\\mathbb{R}^{d}.";
  assert.equal(textContainsQuote(source, "The rate \\beta increases"), false);
  assert.equal(textContainsQuote(source, "The rate \\alpha decreases"), false);
  assert.equal(textContainsQuote(source, "with W\\in\\mathbb{R}^{d}"), true);
  assert.equal(textContainsQuote(source, "\\displaystyle\\mathrm{}"), false);
});
