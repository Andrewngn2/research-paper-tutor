import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { extractPaperBytes } from "../src/lib/pdf-extraction.ts";
import { splitIntoSections } from "../src/lib/paper-sections.ts";

describe("paper section detection", () => {
  it("splits the standard sample into ordered sections and retains front matter", async () => {
    const bytes = new Uint8Array(
      await readFile(new URL("../fixtures/papers/sample-paper.pdf", import.meta.url)),
    );
    const extraction = await extractPaperBytes("sample-paper.pdf", bytes);
    assert.equal(extraction.status, "success");
    if (extraction.status !== "success") return;

    const sections = splitIntoSections(extraction.text);
    const titles = sections.map(({ title }) => title);

    assert.deepEqual(titles.slice(0, 6), [
      "Front matter",
      "Abstract",
      "Introduction",
      "Materials and methods",
      "Results",
      "Discussion",
    ]);
    assert.ok(titles.includes("Conclusion"));
    assert.deepEqual(sections.map(({ order }) => order), sections.map((_, index) => index + 1));
    assert.equal(new Set(sections.map(({ id }) => id)).size, sections.length);
    assert.match(sections[0].content, /The citation advantage of linking publications/);
    assert.match(sections.find(({ title }) => title === "Abstract")?.content ?? "", /Efforts to make research results open/);
  });

  it("accepts numbered, case-insensitive heading variations", () => {
    const sections = splitIntoSections(
      "1. INTRODUCTION:\nOpening.\n\n2 Materials & methods\nProcedure.\n\n3) CONCLUSIONS\nFinal point.",
    );

    assert.deepEqual(sections.map(({ title }) => title), [
      "Introduction",
      "Materials and methods",
      "Conclusions",
    ]);
  });

  it("keeps unfamiliar and absent headings in a documented full-text fallback", () => {
    const text = "\nNovel framework\nA complete paragraph.\n\nEvaluation protocol\nAnother paragraph.\n";
    const sections = splitIntoSections(text);

    assert.equal(sections.length, 1);
    assert.equal(sections[0].title, "Full text");
    assert.equal(sections[0].order, 1);
    assert.equal(sections[0].content, text);
  });

  it("retains text before and after recognized headings, including unfamiliar headings", () => {
    const sections = splitIntoSections(
      "Paper title\nAuthors\n\nAbstract\nSummary.\n\nNovel framework\nDetails.\n\n1. Results\nThe result shows a clear difference.",
    );

    assert.deepEqual(sections.map(({ title }) => title), ["Front matter", "Abstract", "Results"]);
    assert.match(sections[0].content, /Paper title/);
    assert.match(sections[1].content, /Novel framework\nDetails/);
    assert.match(sections[2].content, /clear difference/);
  });
});
