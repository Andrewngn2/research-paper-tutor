import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRelativeTime, paperDisplayLabel, paperDisplayName, withPlainSectionTitles, withoutImagePlaceholders } from "../src/lib/paper-display.ts";

test("splits arXiv titles from identifiers and tidies uploaded filenames", () => {
  assert.deepEqual(paperDisplayName("Attention Is All You Need — 1706.03762v7"), { title: "Attention Is All You Need", detail: "arXiv:1706.03762v7" });
  assert.deepEqual(paperDisplayName("A — B: dashes inside — hep-th/9901001"), { title: "A — B: dashes inside", detail: "arXiv:hep-th/9901001" });
  assert.deepEqual(paperDisplayName("sample-paper.PDF"), { title: "sample-paper", detail: "Uploaded PDF" });
  assert.deepEqual(paperDisplayName("Notes — not an id"), { title: "Notes — not an id", detail: null });
  assert.deepEqual(paperDisplayName(".pdf"), { title: ".pdf", detail: "Uploaded PDF" });
});

test("formats elapsed time relative to now", () => {
  const now = new Date("2026-11-05T12:00:00Z");
  assert.equal(formatRelativeTime("2026-11-05T11:59:30Z", now), "just now");
  assert.equal(formatRelativeTime("2026-11-05T11:55:00Z", now), "5 minutes ago");
  assert.equal(formatRelativeTime("2026-11-04T12:00:00Z", now), "yesterday");
  assert.equal(formatRelativeTime("2026-10-15T12:00:00Z", now), "3 weeks ago");
  assert.equal(formatRelativeTime("not a date", now), "");
});

test("titles show their math as plain symbols, delimited or bare (F106)", () => {
  assert.deepEqual(paperDisplayName("Iso-$μ/T$ holographic entropy — 2609.00558v1"), { title: "Iso-μ/T holographic entropy", detail: "arXiv:2609.00558v1" });
  assert.equal(paperDisplayName("A $\\mathcal{N}=4$ plasma.pdf").title, "A N=4 plasma");
  assert.equal(paperDisplayName("Costs $5 and $10.pdf").title, "Costs $5 and $10", "prices are not math");
});

test("saved section titles are shown with plain math, keeping ids and content (F106)", () => {
  const sections = [{ id: "section-2-ii-a-case-for-an-iso-mu-t", order: 2, title: "II A case for an iso-\\mu/T", content: "Body \\mu/T." }, { id: "s3", order: 3, title: "Results", content: "x" }];
  assert.deepEqual(withPlainSectionTitles(sections), [{ ...sections[0], title: "II A case for an iso-μ/T" }, sections[1]]);
});

test("the hover label is the plain title and its detail, never the raw LaTeX filename", () => {
  assert.equal(paperDisplayLabel("Iso-$μ/T$ holographic entropy — 2609.00558v1"), "Iso-μ/T holographic entropy — arXiv:2609.00558v1");
  assert.equal(paperDisplayLabel("Iso-$\\mu/T$ entropy — 2609.00558v1"), "Iso-μ/T entropy — arXiv:2609.00558v1");
  assert.equal(paperDisplayLabel("notes.pdf"), "notes — Uploaded PDF");
  assert.equal(paperDisplayLabel("Plain text paper"), "Plain text paper");
});

test("F141: saved section text loses arXiv's \"Refer to caption\" lines and nothing else", () => {
  const sections = [
    { id: "s1", title: "Model", content: "The encoder stacks layers.\n\nRefer to caption\n\nFigure 1: The Transformer.\n\nMore text." },
    { id: "s2", title: "Other", content: "No placeholder here, though we refer to caption styles in prose." },
    { id: "s3", title: "Only", content: "Refer to caption" },
  ];
  const cleaned = withoutImagePlaceholders(sections);
  assert.equal(cleaned[0].content, "The encoder stacks layers.\n\nFigure 1: The Transformer.\n\nMore text.");
  assert.equal(cleaned[1], sections[1]);
  assert.equal(cleaned[2], sections[2], "a section that would become empty is left as it is");
});

test("F141: multi-image placeholder lines from figures and tables are removed too", () => {
  const sections = [
    { id: "s1", title: "Panels", content: "Text before.\n\nRefer to captionRefer to caption\n\nFigure 2: Two panels." },
    { id: "s2", title: "Spaced", content: "Text before.\nRefer to caption Refer to caption\nFigure 3: Spaced panels." },
    { id: "s3", title: "Table", content: "Text before.\n | Refer to caption | Refer to caption\nFigure 4: In a table." },
  ];
  const cleaned = withoutImagePlaceholders(sections).map(({ content }) => content);
  assert.deepEqual(cleaned, ["Text before.\n\nFigure 2: Two panels.", "Text before.\nFigure 3: Spaced panels.", "Text before.\nFigure 4: In a table."]);
});
