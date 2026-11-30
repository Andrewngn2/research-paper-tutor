import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { load } from "cheerio";
import {
  MAX_LESSON_FIGURES, extractArxivFigures, figuresForSection, savedSectionTitle, sectionOccurrences,
  type ArxivFigure,
} from "../src/lib/lesson-figures.ts";
import { normalizeResearchPaper } from "../src/lib/research-paper.ts";

const ID = "2609.00693v1";
const BASE = `https://arxiv.org/html/${ID}/`;
const fixture = (name: string) => readFileSync(new URL(`../fixtures/research/html/${name}.html`, import.meta.url), "utf8");

function page(body: string) {
  return `<html><body><article class="ltx_document">${body}</article></body></html>`;
}
function fig(id: string, label: string, caption: string, srcs: string[]) {
  const imgs = srcs.map((src) => `<img class="ltx_graphics" src="${src}" width="400" height="200">`).join("");
  return `<figure id="${id}" class="ltx_figure">${imgs}<figcaption><span class="ltx_tag">${label}: </span>${caption}</figcaption></figure>`;
}
function stubFigure(label: string, section: string, occurrence = 0): ArxivFigure {
  return { figureId: label, label, caption: "", images: [{ src: `${BASE}a.png`, width: 1, height: 1 }], sectionTitle: section, sectionOccurrence: occurrence };
}

test("extracts figures from a CC BY fixture", () => {
  const html = fixture(ID);
  const $ = load(html);
  const expected = $("figure.ltx_figure").filter((_, el) => $(el).parents("figure").length === 0 && $(el).find("img.ltx_graphics").length > 0).length;
  const figures = extractArxivFigures(html, ID);
  // 2609.00693v1 excerpt: figures S2.F1 and S2.F2 keep an image; S2.F3 and S3.F5 (4 panels) have none in the excerpt.
  assert.equal(expected, 2);
  assert.equal(figures.length, expected);
  const first = figures[0];
  assert.equal(first.figureId, "S2.F1");
  assert.equal(first.label, "Figure 1");
  assert.ok(first.caption.startsWith("DFUWS 68"));
  assert.ok(first.images[0].src.startsWith(BASE));
  assert.equal(first.images[0].src, `${BASE}colour_overview.png`);
  assert.deepEqual([first.images[0].width, first.images[0].height], [476, 228]);
  for (const figure of figures) for (const image of figure.images) assert.ok(image.src.startsWith(BASE));

  const other = fixture("2609.00505v1");
  const $o = load(other);
  const expectedOther = $o("figure.ltx_figure").filter((_, el) => $o(el).parents("figure").length === 0 && $o(el).find("img.ltx_graphics").length > 0).length;
  const otherFigures = extractArxivFigures(other, "2609.00505v1");
  assert.equal(expectedOther, 1);
  assert.equal(otherFigures.length, expectedOther);
  assert.equal(otherFigures[0].figureId, "S1.F1");
});

test("tables and nested panels are not separate figures", () => {
  const html = page(`<h2>Results</h2>
    <figure class="ltx_table" id="T1"><img class="ltx_graphics" src="${ID}/t.png"><figcaption><span class="ltx_tag">Table 1: </span>A table</figcaption></figure>
    <figure class="ltx_figure" id="F1">
      <figure class="ltx_figure ltx_figure_panel" id="F1.a"><img class="ltx_graphics" src="${ID}/a.png" width="10" height="20"></figure>
      <figure class="ltx_figure ltx_figure_panel" id="F1.b"><img class="ltx_graphics" src="${ID}/b.png" width="10" height="20"></figure>
      <figcaption><span class="ltx_tag">Figure 1: </span>Two panels</figcaption>
    </figure>`);
  const figures = extractArxivFigures(html, ID);
  assert.equal(figures.length, 1);
  assert.equal(figures[0].figureId, "F1");
  assert.equal(figures[0].images.length, 2);
  assert.equal(figures[0].caption, "Two panels");
});

test("unsafe image sources are dropped", () => {
  const html = page(`<h2>S</h2>
    ${fig("F1", "Figure 1", "bad", ["https://evil.example/x.png", "/static/x.png", `../../other/x.png`])}
    ${fig("F2", "Figure 2", "mixed", [`${ID}/ok.png`, "https://evil.example/x.png"])}`);
  const figures = extractArxivFigures(html, ID);
  assert.deepEqual(figures.map((f) => f.figureId), ["F2"]);
  assert.deepEqual(figures[0].images.map((i) => i.src), [`${BASE}ok.png`]);
});

test("figures match saved titles after plainTitle and the 200-character cut", () => {
  const long = `Long ${"word ".repeat(60)}heading`;
  const html = page(`<h2>Model $\\mu$ results</h2>${fig("F1", "Figure 1", "a", [`${ID}/1.png`])}
    <h2>${long}</h2>${fig("F2", "Figure 2", "b", [`${ID}/2.png`])}`);
  const figures = extractArxivFigures(html, ID);
  assert.equal(figures[0].sectionTitle, savedSectionTitle("Model $\\mu$ results"));
  assert.equal(figures[1].sectionTitle, savedSectionTitle(long));
  assert.ok(figures[1].sectionTitle.length <= 200);
  // What normalizeResearchPaper saves for the same raw headings.
  const saved = normalizeResearchPaper(
    { title: "T", authors: [], abstract: "", categories: [], urls: [], extractionMethod: "arxiv_html", fullTextAvailable: true, warnings: [] },
    [{ title: "Model $\\mu$ results", content: "x" }, { title: long, content: "y" }],
  );
  assert.deepEqual(saved.sections.map((s) => s.title), figures.map((f) => f.sectionTitle));
  assert.equal(savedSectionTitle("   "), "Full text");
});

test("figures before any heading belong to Front matter", () => {
  const figures = extractArxivFigures(page(fig("F0", "Figure 1", "c", [`${ID}/0.png`])), ID);
  assert.equal(figures[0].sectionTitle, "Front matter");
  assert.equal(figures[0].sectionOccurrence, 0);
});

test("repeated titles match by occurrence", () => {
  const html = page(`<h2>Results</h2>${fig("F1", "Figure 1", "a", [`${ID}/1.png`])}
    <h2>Results</h2>${fig("F2", "Figure 2", "b", [`${ID}/2.png`])}`);
  const figures = extractArxivFigures(html, ID);
  assert.deepEqual(figures.map((f) => [f.sectionTitle, f.sectionOccurrence]), [["Results", 0], ["Results", 1]]);
  const picked = figuresForSection(figures, [{ title: "Results", occurrence: 1, content: "text" }]);
  assert.deepEqual(picked.map((f) => f.figureId), ["F2"]);
});

test("a section also gets figures it mentions", () => {
  const figures = [stubFigure("Figure 1", "Intro"), stubFigure("Figure 2", "Other"), stubFigure("Figure 21", "Other")];
  const members = [{ title: "Intro", occurrence: 0, content: "As shown in figure 2, we ..." }];
  assert.deepEqual(figuresForSection(figures, members).map((f) => f.label), ["Figure 1", "Figure 2"]);
  const spaced = [stubFigure("Figure 2", "Other")];
  for (const text of ["see Figure\u00a02 here", "see Figure\n2 here", "see FIGURE  2."]) {
    assert.deepEqual(figuresForSection(spaced, [{ title: "Intro", occurrence: 0, content: text }]).map((f) => f.label), ["Figure 2"], text);
  }
  const only21 = [{ title: "Intro", occurrence: 0, content: "See Figure 21." }];
  assert.deepEqual(figuresForSection([stubFigure("Figure 2", "Other"), stubFigure("Figure 21", "Other")], only21).map((f) => f.label), ["Figure 21"]);
});

test("merged units combine members, capped at 4", () => {
  const figures = ["1", "2", "3", "4", "5", "6"].map((n, i) => stubFigure(`Figure ${n}`, i < 3 ? "A" : "B"));
  const members = [{ title: "A", occurrence: 0, content: "" }, { title: "B", occurrence: 0, content: "" }];
  const picked = figuresForSection(figures, members);
  assert.equal(MAX_LESSON_FIGURES, 4);
  assert.deepEqual(picked.map((f) => f.label), ["Figure 1", "Figure 2", "Figure 3", "Figure 4"]);
});

test("sectionOccurrences counts in saved order", () => {
  const map = sectionOccurrences([
    { id: "a", title: "Results" }, { id: "b", title: "Method" }, { id: "c", title: "Results" }, { id: "d", title: "Results" },
  ]);
  assert.deepEqual([...map], [["a", 0], ["b", 0], ["c", 1], ["d", 2]]);
});

test("an empty heading with a repeated title does not shift occurrences", () => {
  const html = page(`<h2>Results</h2><h2>Method</h2><p>Text.</p>
    <h2>Results</h2>${fig("F1", "Figure 1", "a", [`${ID}/1.png`])}`);
  const figures = extractArxivFigures(html, ID);
  assert.deepEqual(figures.map((f) => [f.sectionTitle, f.sectionOccurrence]), [["Results", 0]]);
});

test("a multi-panel figure uses its own caption, not a panel's", () => {
  const panel = (id: string, tag: string) => `<figure class="ltx_figure ltx_figure_panel" id="${id}"><img class="ltx_graphics" src="${ID}/${id}.png"><figcaption><span class="ltx_tag">${tag} </span>panel text</figcaption></figure>`;
  const html = page(`<h2>S</h2><figure class="ltx_figure" id="F3">${panel("a", "(a)")}${panel("b", "(b)")}<figcaption><span class="ltx_tag">Figure 3: </span>Parent caption</figcaption></figure>`);
  const [figure] = extractArxivFigures(html, ID);
  assert.equal(figure.label, "Figure 3");
  assert.equal(figure.caption, "Parent caption");
  assert.equal(figure.images.length, 2);
});
