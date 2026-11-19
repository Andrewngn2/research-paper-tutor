/**
 * T0055: the LaTeXML structure layer (plan §5.6 "HTML builder + aligner"). Determinism, verbatim LaTeX, table cells,
 * captions, relations and section paths on trimmed CC BY arXiv HTML (`fixtures/research/html/`), and the untrusted-
 * input rules (limits, malformed and non-LaTeXML input, scripts) on synthetic pages.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { load } from "cheerio";
import { HTML_LAYER_LIMITS, HtmlLayerError, buildHtmlLayer, type HtmlLayer } from "../src/lib/document/html-layer.ts";
import { MAX_HTML_BYTES } from "../src/lib/ingestion/sources.ts";
import { DocumentContentSchema, type DocumentElement } from "../src/lib/research/contracts.ts";

const FIXTURES = ["2609.00505v1", "2609.00536v1", "2609.00558v1", "2609.00622v1", "2609.00693v1"] as const;
const fixtureUrl = (name: string) => new URL(`../fixtures/research/html/${name}`, import.meta.url);
const raw = (id: string) => readFileSync(fixtureUrl(`${id}.html`), "utf8");
const layers = new Map(FIXTURES.map((id) => [id, buildHtmlLayer(raw(id))]));
const layerOf = (id: (typeof FIXTURES)[number]): HtmlLayer => {
  const layer = layers.get(id);
  assert.ok(layer);
  return layer;
};

const byRef = (layer: HtmlLayer, htmlRef: string): DocumentElement => {
  const element = layer.elements.find((candidate) => candidate.htmlRef === htmlRef);
  assert.ok(element, `an element with htmlRef ${htmlRef}`);
  return element;
};
const has = (layer: HtmlLayer, from: DocumentElement, kind: string, to: DocumentElement) =>
  layer.relations.some((relation) => relation.from === from.id && relation.kind === kind && relation.to === to.id);

/** Minimal HTML attribute decoding, independent of the parser under test. */
function decodeAttribute(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|#39);/gi, (_, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith("#x")) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
    if (lower.startsWith("#")) return String.fromCodePoint(Number.parseInt(lower.slice(1), 10));
    return { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" }[lower] ?? "'";
  });
}

/** The `alttext` of the math element with this id, read from the raw HTML bytes with a regular expression. */
function rawAlttext(html: string, mathId: string): string {
  const escaped = mathId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(new RegExp(`<math id="${escaped}"[^>]*?\\salttext="([^"]*)"`));
  assert.ok(match, `raw alttext of ${mathId}`);
  return decodeAttribute(match[1]);
}

/** Cell text the way the module comment defines it, computed with cheerio's own API. */
function expectedCellText(html: string, cellHtml: string): string {
  const $ = load(cellHtml);
  $("annotation, annotation-xml, script, style, img, svg, .ltx_note_outer, .ltx_ERROR").remove();
  $("td, th, p, div, br").before(" ").after(" ");
  return $.root().text().replace(/[⁡-⁤​‌‍﻿­]/g, "").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------------------------

test("fixture README records each fixture's SHA-256", () => {
  const readme = readFileSync(fixtureUrl("README.md"), "utf8");
  for (const id of FIXTURES) {
    const sha = createHash("sha256").update(readFileSync(fixtureUrl(`${id}.html`))).digest("hex");
    assert.ok(readme.includes(`\`${sha}\``), `README lists the SHA-256 of ${id}.html`);
    assert.ok(readme.includes(`https://arxiv.org/html/${id}`), `README links ${id}`);
  }
});

test("every fixture gives valid, unlocated HTML elements in reading order", () => {
  for (const id of FIXTURES) {
    const layer = layerOf(id);
    const content = { pages: [{ page: 1, viewBox: [0, 0, 1, 1], rotation: 0, text: "", lineBoxes: [] }], elements: layer.elements, relations: layer.relations };
    const parsed = DocumentContentSchema.safeParse(content);
    assert.ok(parsed.success, `${id}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues.slice(0, 3))}`);
    layer.elements.forEach((element, ordinal) => {
      assert.equal(element.ordinal, ordinal);
      assert.equal(element.source, "html");
      assert.deepEqual([element.pdfSpans, element.boxes, element.location], [[], [], { status: "unlocated", confidence: 0 }]);
      assert.equal(element.text, element.text.trim(), `${id} ${element.id} text is trimmed`);
      if (!["figure", "table"].includes(element.kind)) assert.ok(element.text.length > 0 || element.latex, `${id} ${element.id} has text`);
    });
    assert.equal(layer.elements[0].kind, "title", `${id} starts with its title`);
    assert.equal(layer.stats.elements, layer.elements.length);
  }
});

test("the same HTML always gives the same elements, relations and IDs", () => {
  for (const id of FIXTURES) {
    const first = buildHtmlLayer(raw(id));
    const second = buildHtmlLayer(`${raw(id)}`);
    assert.deepEqual(second, first, id);
    assert.equal(JSON.stringify(second), JSON.stringify(layerOf(id)), id);
  }
});

test("no image, alt text, script or annotation leaks into element text", () => {
  for (const id of FIXTURES) {
    for (const element of layerOf(id).elements) {
      assert.ok(!element.text.includes("Refer to caption"), `${id} ${element.id} has no alt text`);
      assert.ok(!/application\/x-tex|<\/?[a-z]+[\s>]/i.test(element.text), `${id} ${element.id} has no markup`);
      assert.ok(!/Cited by:|External Links:/.test(element.text), `${id} ${element.id} has no LaTeXML navigation`);
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Equations
// ---------------------------------------------------------------------------------------------------------------

test("equation LaTeX is the alttext byte for byte, with labels from ltx_tag", () => {
  let single = 0;
  let aligned = 0;
  for (const id of FIXTURES) {
    const html = raw(id);
    const $ = load(html);
    const layer = layerOf(id);
    const equations = layer.elements.filter((element) => element.kind === "equation");
    const expectedUnits = $("table.ltx_equation").length + $("table.ltx_equationgroup").get()
      .reduce((total, group) => total + Math.max(1, $(group).children("tbody").length), 0);
    assert.equal(equations.length, expectedUnits, `${id}: one element per equation`);
    for (const equation of equations) {
      assert.ok(equation.htmlRef);
      const unit = $(`[id="${equation.htmlRef}"]`);
      const rows = unit.is("tbody") ? unit.children("tr").get() : unit.find("tr").get();
      const expected = rows.map((row) => $(row).find("td:not(.ltx_eqn_eqno) math").get().map((math) => rawAlttext(html, $(math).attr("id") ?? "")).join(" "))
        .filter((latex) => latex.length > 0).join("\n");
      assert.equal(equation.latex, expected, `${id} ${equation.htmlRef}`);
      const mathCount = unit.find("td:not(.ltx_eqn_eqno) math").length;
      if (mathCount === 1) {
        single += 1;
        assert.equal(equation.latex, rawAlttext(html, unit.find("math").attr("id") ?? ""));
      } else aligned += 1;
      const tag = unit.find(".ltx_tag_equation").first().text().trim();
      assert.equal(equation.label, tag.length > 0 ? tag : undefined, `${id} ${equation.htmlRef} label`);
    }
  }
  assert.ok(single >= 5 && aligned >= 1, `single ${single}, aligned ${aligned}`);
});

test("numbered equations keep their labels and LaTeX (2609.00622v1)", () => {
  const layer = layerOf("2609.00622v1");
  const eq2 = byRef(layer, "S0.E2");
  assert.equal(eq2.label, "(2)");
  assert.equal(eq2.latex, "\\dot{\\rho}_{t,\\chi}=\\mathcal{L}^{(\\mathrm{fb})}[\\rho_{t,\\chi}]+\\sum_{k\\geq 1}\\bigl(e^{i\\chi c_{k}}-1\\bigr)\\,\\mathcal{F}_{k}\\bigl[L_{k}\\rho_{t,\\chi}L_{k}^{\\dagger}\\bigr],");
  const eq1 = byRef(layer, "S0.EGx1");
  assert.equal(eq1.label, "(1)");
  assert.equal(eq1.latex?.split("\n").length, 2, "an aligned two-row equation keeps one line per row");
  assert.ok(eq1.latex?.startsWith("\\displaystyle\\dot{\\rho}_{t} \\displaystyle\\equiv"));
  assert.ok(!eq1.text.includes("\\displaystyle"), "equation text is glyph text, not LaTeX");
  // "Equation (1) is …" links to the equation's row group.
  assert.ok(has(layer, byRef(layer, "p6.2"), "refers_to", eq1));
});

test("LaTeX survives entities, quotes and backslashes exactly", () => {
  const alttext = String.raw`\text{a & b} < \frac{"x"}{y}\\  \mathrm{é}\,'`;
  const attribute = alttext.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const layer = buildHtmlLayer(page(`<div class="ltx_para"><p class="ltx_p">See</p>
    <table id="S1.E1" class="ltx_equation ltx_eqn_table"><tbody><tr><td class="ltx_eqn_cell"><math id="S1.E1.m1" alttext="${attribute}" display="block"><semantics><mi>x</mi><annotation encoding="application/x-tex">ignored</annotation></semantics></math></td>
    <td class="ltx_eqn_cell ltx_eqn_eqno"><span class="ltx_tag ltx_tag_equation">(1)</span></td></tr></tbody></table></div>`));
  const equation = layer.elements.find((element) => element.kind === "equation");
  assert.equal(equation?.latex, alttext);
  assert.equal(equation?.label, "(1)");
  assert.equal(equation?.text, "x");
});

// ---------------------------------------------------------------------------------------------------------------
// Tables, figures and captions
// ---------------------------------------------------------------------------------------------------------------

test("every table cell is present with its text, header flag and spans", () => {
  let cells = 0;
  for (const id of FIXTURES) {
    const html = raw(id);
    const $ = load(html);
    const layer = layerOf(id);
    const tabulars = $("table.ltx_tabular").filter((_, node) => $(node).parents("table.ltx_tabular, table.ltx_equation, table.ltx_equationgroup").length === 0).get();
    const tables = layer.elements.filter((element) => element.kind === "table" && element.attrs?.type === "table");
    assert.equal(tables.length, tabulars.length, `${id}: one table element per tabular`);
    for (const table of tables) {
      assert.ok(table.attrs?.type === "table" && table.htmlRef);
      const node = $(`[id="${table.htmlRef}"]`);
      const rows = node.children("thead, tbody, tfoot").children("tr").add(node.children("tr")).get();
      assert.equal(table.attrs.rows.length, rows.filter((row) => $(row).children("td, th").length > 0).length, `${id} ${table.htmlRef} rows`);
      rows.filter((row) => $(row).children("td, th").length > 0).forEach((row, rowIndex) => {
        const htmlCells = $(row).children("td, th").get();
        const cellsOfRow = table.attrs?.type === "table" ? table.attrs.rows[rowIndex] : [];
        assert.equal(cellsOfRow.length, htmlCells.length, `${id} ${table.htmlRef} row ${rowIndex}`);
        htmlCells.forEach((cell, cellIndex) => {
          const actual = cellsOfRow[cellIndex];
          cells += 1;
          assert.equal(actual.text, expectedCellText(html, $.html(cell)), `${id} ${table.htmlRef} [${rowIndex},${cellIndex}] text`);
          assert.equal(actual.header, cell.name === "th" || $(cell).parents("thead").length > 0);
          assert.equal(actual.rowSpan, Number($(cell).attr("rowspan") ?? 1));
          assert.equal(actual.colSpan, Number($(cell).attr("colspan") ?? 1));
          assert.ok(table.text.split("\n")[rowIndex].split("\t").includes(actual.text), "each cell is an exact span of the table text");
        });
      });
    }
  }
  assert.ok(cells >= 100, `${cells} cells checked`);
});

test("a multirow/multicolumn header keeps its spans (2609.00505v1 Table 6)", () => {
  const layer = layerOf("2609.00505v1");
  const table = byRef(layer, "S4.T6.3.1");
  assert.ok(table.attrs?.type === "table");
  const [header, second] = table.attrs.rows;
  assert.deepEqual(header.slice(0, 3).map(({ text, rowSpan, colSpan }) => ({ text, rowSpan, colSpan })), [
    { text: "Model", rowSpan: 2, colSpan: 1 },
    { text: "Dataset (task)", rowSpan: 2, colSpan: 1 },
    { text: "Number of Frames (Uniform Sampling)", rowSpan: 1, colSpan: 5 },
  ]);
  assert.deepEqual(second.slice(0, 5).map((cell) => cell.text), ["2", "4", "8", "16", "32"]);
  const caption = layer.elements.find((element) => element.label === "Table 6");
  assert.equal(caption?.kind, "table_caption");
  assert.ok(caption && has(layer, caption, "caption_of", table));
  assert.equal(table.attrs.captionId, caption?.id);
  assert.ok(has(layer, byRef(layer, "S4.SS4.p3.1"), "refers_to", table), "the paragraph citing Table 6 refers to the table");
});

test("math-only cells carry their alttext as LaTeX (2609.00558v1)", () => {
  const html = raw("2609.00558v1");
  const table = byRef(layerOf("2609.00558v1"), "S1.tab1.1");
  assert.ok(table.attrs?.type === "table");
  const [first] = table.attrs.rows[0];
  assert.deepEqual([first.text, first.latex, first.header], ["Bs#", "B_{s}\\#", true]);
  const $ = load(html);
  const mathOnly = table.attrs.rows.flat().filter((cell) => cell.latex);
  assert.ok(mathOnly.length >= 10);
  const firstMathId = $(`[id="S1.tab1.1"] th math`).first().attr("id") ?? "";
  assert.equal(first.latex, rawAlttext(html, firstMathId));
  assert.ok(table.attrs.rows.flat().some((cell) => !cell.latex && cell.text === "0.5"), "plain numbers have no LaTeX");
});

test("a cell mixing text and math has no LaTeX", () => {
  const layer = buildHtmlLayer(page(`<table id="T1" class="ltx_tabular"><tbody><tr>
    <td class="ltx_td">5<math alttext="\\times" display="inline"><mo>×</mo></math>3 s</td>
    <td class="ltx_td" rowspan="0" colspan="x">a</td></tr></tbody></table>`));
  const table = layer.elements.find((element) => element.kind === "table");
  assert.ok(table?.attrs?.type === "table");
  assert.deepEqual(table.attrs.rows, [[
    { text: "5×3 s", header: false, rowSpan: 1, colSpan: 1 },
    { text: "a", header: false, rowSpan: 1, colSpan: 1 },
  ]]);
});

test("every caption is an element with caption_of to its figure, table or algorithm", () => {
  for (const id of FIXTURES) {
    const $ = load(raw(id));
    const layer = layerOf(id);
    const captions = layer.elements.filter((element) => element.kind === "figure_caption" || element.kind === "table_caption");
    assert.equal(captions.length, $("figcaption").length, `${id}: one caption element per figcaption`);
    const byId = new Map(layer.elements.map((element) => [element.id, element]));
    for (const caption of captions) {
      const targets = layer.relations.filter((relation) => relation.from === caption.id && relation.kind === "caption_of").map((relation) => byId.get(relation.to));
      assert.ok(targets.length > 0, `${id} ${caption.label} captions something`);
      for (const target of targets) {
        assert.ok(target && ["figure", "table", "algorithm"].includes(target.kind));
        if (target.kind === "table") assert.equal(caption.kind, "table_caption");
        if (target.attrs?.type === "table" || target.attrs?.type === "figure") assert.equal(target.attrs.captionId, caption.id);
      }
      assert.match(caption.label ?? "", /^(Figure|Table|Algorithm) \d+$/);
      assert.ok(caption.text.startsWith(caption.label ?? "\u0000"), "caption text keeps its tag");
    }
  }
});

test("figures carry FigureAttrs and only text LaTeXML put inside them", () => {
  const layer = layerOf("2609.00693v1");
  const figures = layer.elements.filter((element) => element.kind === "figure");
  assert.ok(figures.length >= 4);
  for (const figure of figures) {
    assert.equal(figure.attrs?.type, "figure");
    assert.equal(figure.text, "", "these figures are images only");
  }
  const withText = buildHtmlLayer(page(`<figure id="S1.F1" class="ltx_figure"><img src="a.png" alt="Refer to caption">
    <p class="ltx_p">Panel label</p><svg><text>drawn</text></svg>
    <figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_figure">Figure 1: </span>A caption.</figcaption></figure>`));
  const figure = withText.elements.find((element) => element.kind === "figure");
  assert.equal(figure?.text, "Panel label");
  const caption = withText.elements.find((element) => element.kind === "figure_caption");
  assert.deepEqual([caption?.label, caption?.text], ["Figure 1", "Figure 1: A caption."]);
});

test("a table float without a tabular gives an attr-less table element with its caption", () => {
  const layer = buildHtmlLayer(page(`<figure id="S1.T1" class="ltx_table"><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_table">Table 1: </span>Scanned.</figcaption><img src="t.png" alt="x"></figure>`));
  const table = layer.elements.find((element) => element.kind === "table");
  const caption = layer.elements.find((element) => element.kind === "table_caption");
  assert.ok(table && caption);
  assert.equal(table.attrs, undefined);
  assert.equal(table.htmlRef, "S1.T1");
  assert.ok(has(layer, caption, "caption_of", table));
  assert.ok(layer.warnings.includes("tables_without_cells:1"));
});

// ---------------------------------------------------------------------------------------------------------------
// Sections, lists, theorems, algorithms, footnotes and references
// ---------------------------------------------------------------------------------------------------------------

test("section paths list the enclosing heading elements, outermost first", () => {
  const layer = layerOf("2609.00505v1");
  const section = byRef(layer, "S4");
  const subsection = byRef(layer, "S4.SS4");
  assert.deepEqual([section.kind, section.text, section.sectionPath], ["heading", "4 Experiments", []]);
  assert.deepEqual([subsection.text, subsection.sectionPath], ["4.4 Diagnostic Analysis: Exposing Temporal Blindness", [section.id]]);
  assert.deepEqual(byRef(layer, "S4.SS4.p3.1").sectionPath, [section.id, subsection.id]);
  const abstractHeading = byRef(layer, "abstract1");
  assert.deepEqual([abstractHeading.text, byRef(layer, "abstract1.1").kind, byRef(layer, "abstract1.1").sectionPath], ["Abstract", "abstract", [abstractHeading.id]]);
  // A letter-style paper's main text sits outside any section.
  assert.deepEqual(byRef(layerOf("2609.00622v1"), "p6.1").sectionPath, []);
});

test("list items carry ListAttrs and their marker", () => {
  const items = layerOf("2609.00505v1").elements.filter((element) => element.kind === "list_item");
  assert.equal(items.length, 4);
  for (const item of items) {
    assert.deepEqual(item.attrs, { type: "list", schemaVersion: 1, depth: 0, ordered: false, marker: "•" });
    assert.ok(item.text.startsWith("• "));
  }
  const nested = buildHtmlLayer(page(`<ol class="ltx_enumerate"><li class="ltx_item"><span class="ltx_tag ltx_tag_item">1.</span><div class="ltx_para"><p class="ltx_p">Outer</p>
    <ul class="ltx_itemize"><li class="ltx_item"><span class="ltx_tag ltx_tag_item">–</span><div class="ltx_para"><p class="ltx_p">Inner</p></div></li></ul></div></li></ol>`));
  const [outer, inner] = nested.elements.filter((element) => element.kind === "list_item");
  assert.deepEqual([outer.text, outer.attrs], ["1. Outer", { type: "list", schemaVersion: 1, depth: 0, ordered: true, marker: "1." }]);
  assert.deepEqual([inner.text, inner.attrs], ["– Inner", { type: "list", schemaVersion: 1, depth: 1, ordered: false, marker: "–" }]);
});

test("theorems, proofs and algorithms (2609.00536v1)", () => {
  const layer = layerOf("2609.00536v1");
  const theorem = layer.elements.filter((element) => element.kind === "theorem_like");
  assert.ok(theorem.length >= 3);
  assert.ok(theorem.every((element) => element.label === "Theorem 2.1"));
  assert.ok(theorem[0].text.startsWith("Theorem 2.1. For every distribution P"));
  const equationInTheorem = byRef(layer, "S2.E1");
  assert.deepEqual([equationInTheorem.kind, equationInTheorem.label], ["equation", "(1)"]);
  assert.ok(byRef(layer, "A1.SS2.p1.1").text.startsWith("Proof. The range condition"));
  const algorithm = layer.elements.find((element) => element.kind === "algorithm");
  assert.ok(algorithm);
  assert.ok(algorithm.text.startsWith("1: Initialize M0=A0=1"));
  assert.ok(algorithm.text.split("\n").length >= 10, "one line per listing line");
  const caption = layer.elements.find((element) => element.label === "Algorithm 1");
  assert.ok(caption && has(layer, caption, "caption_of", algorithm));
  assert.ok(has(layer, byRef(layer, "S2.SS5.p4.1"), "refers_to", algorithm), "“Algorithm 1 summarizes …” refers to the algorithm");
});

test("footnotes follow the element holding their mark, which keeps the mark", () => {
  const layer = layerOf("2609.00693v1");
  const note = byRef(layer, "footnote1");
  assert.deepEqual([note.kind, note.label, note.text], ["footnote", "1", "1 https://kcwi-drp.readthedocs.io/en/latest/"]);
  const host = byRef(layer, "S2.SS3.p2.1");
  assert.equal(note.ordinal, host.ordinal + 1);
  assert.ok(host.text.includes("pipeline1"), "the mark stays in the paragraph");
  assert.ok(!host.text.includes("readthedocs"), "the note text leaves the paragraph");
  assert.ok(has(layer, host, "refers_to", note));
  const thanks = layer.elements.find((element) => element.kind === "footnote" && element.label === "†");
  assert.ok(thanks && !thanks.text.startsWith("thanks"), "LaTeXML's note type is not paper text");
});

test("bibliography entries carry bibKey, and citations become cites relations", () => {
  for (const id of FIXTURES) {
    const $ = load(raw(id));
    const layer = layerOf(id);
    const references = layer.elements.filter((element) => element.kind === "reference_entry");
    assert.equal(references.length, $("li.ltx_bibitem").length, id);
    for (const reference of references) {
      assert.deepEqual(reference.attrs, { type: "reference", schemaVersion: 1, bibKey: reference.htmlRef });
      assert.ok(reference.label && reference.text.startsWith(reference.label));
    }
    const byId = new Map(layer.elements.map((element) => [element.id, element]));
    for (const relation of layer.relations) {
      if (relation.kind === "cites") assert.equal(byId.get(relation.to)?.kind, "reference_entry");
      if (relation.kind === "refers_to") assert.notEqual(byId.get(relation.to)?.kind, "reference_entry");
    }
  }
  const layer = layerOf("2609.00693v1");
  assert.ok(has(layer, byRef(layer, "S2.SS3.p1.1"), "cites", byRef(layer, "bib.bib21")));
  assert.ok(has(layer, byRef(layer, "S2.SS3.p1.1"), "refers_to", byRef(layer, "S2.F1")));
  assert.ok(has(layer, byRef(layer, "S2.SS3.p1.1"), "refers_to", byRef(layer, "S2.T2.3")), "a link to the table float resolves to its table");
  assert.equal(byRef(layer, "bib.bib21").label, "Morrissey et al. (2018)");
});

test("stats count the elements and relations", () => {
  const layer = layerOf("2609.00536v1");
  const count = (kind: string) => layer.elements.filter((element) => element.kind === kind).length;
  assert.equal(layer.stats.equations, count("equation"));
  assert.equal(layer.stats.theorems, count("theorem_like"));
  assert.equal(layer.stats.algorithms, 1);
  assert.equal(layer.stats.relations, layer.relations.length);
  assert.equal(layer.stats.unresolvedAnchors, 3, "links to parts of the paper the excerpt left out");
  assert.ok(layer.warnings.includes("unresolved_anchors:3"));
});

// ---------------------------------------------------------------------------------------------------------------
// Untrusted input
// ---------------------------------------------------------------------------------------------------------------

/** A minimal LaTeXML-shaped page around `body`. */
function page(body: string, title = "A title"): string {
  return `<!DOCTYPE html><html><head><title>t</title></head><body><article class="ltx_document">
    <h1 class="ltx_title ltx_title_document">${title}</h1>${body}</article></body></html>`;
}

function rejects(html: string, code: string, reason: string, limits = {}) {
  assert.throws(() => buildHtmlLayer(html, limits), (error: unknown) => error instanceof HtmlLayerError && error.code === code && error.reason === reason, `${code}: ${reason}`);
}

test("the default byte limit is the download_html limit", () => {
  assert.equal(HTML_LAYER_LIMITS.maxBytes, MAX_HTML_BYTES);
  rejects(page("x".repeat(MAX_HTML_BYTES)), "LIMIT_EXCEEDED", "html_bytes");
  // Multi-byte characters count as bytes, not UTF-16 units.
  rejects(page("é".repeat(600)), "LIMIT_EXCEEDED", "html_bytes", { maxBytes: 1000 });
});

test("node, depth, element and table-cell limits fail cleanly", () => {
  rejects(raw("2609.00505v1"), "LIMIT_EXCEEDED", "dom_nodes", { maxNodes: 500 });
  rejects(page(`${"<div>".repeat(600)}deep${"</div>".repeat(600)}`), "LIMIT_EXCEEDED", "dom_depth");
  rejects(raw("2609.00505v1"), "LIMIT_EXCEEDED", "elements", { maxElements: 10 });
  rejects(raw("2609.00505v1"), "LIMIT_EXCEEDED", "table_cells", { maxTableCells: 20 });
});

test("malformed and non-LaTeXML input fail with a typed error", () => {
  rejects("", "HTML_MALFORMED", "empty");
  rejects("   \n ", "HTML_MALFORMED", "empty");
  rejects(page("<p>a\u0000b</p>"), "HTML_MALFORMED", "nul_character");
  rejects("<html><body><article><p>Plain HTML, not LaTeXML.</p></article></body></html>", "HTML_NOT_LATEXML", "no_ltx_document");
  rejects("%PDF-1.7 binary-looking bytes", "HTML_NOT_LATEXML", "no_ltx_document");
  rejects(`${page("<p>one</p>")}${page("<p>two</p>")}`, "HTML_MALFORMED", "multiple_documents");
  const full = raw("2609.00622v1");
  rejects(full.slice(0, Math.floor(full.length / 2)), "HTML_MALFORMED", "truncated");
  rejects("<article class=\"ltx_document\">  <img src=x> </article>", "HTML_MALFORMED", "no_content");
  assert.throws(() => buildHtmlLayer(undefined as unknown as string), HtmlLayerError);
});

test("scripts and styles are never run or read", () => {
  const marker = "__t0055_script_ran";
  const layer = buildHtmlLayer(page(`<script>globalThis.${marker} = true;</script><style>p { color: red }</style>
    <div class="ltx_para"><p class="ltx_p" onclick="globalThis.${marker} = true">Safe text<script>alert(1)</script><img src=x onerror="globalThis.${marker}=1"></p></div>`));
  assert.equal((globalThis as Record<string, unknown>)[marker], undefined);
  assert.deepEqual(layer.elements.map((element) => [element.kind, element.text]), [["title", "A title"], ["paragraph", "Safe text"]]);
});

test("anchors to missing ids or to the element itself make no relation", () => {
  const layer = buildHtmlLayer(page(`<div class="ltx_para" id="S1.p1"><p class="ltx_p" id="S1.p1.1">See <a href="#S1.p1.1">here</a>, <a href="#nowhere">there</a> and <a href="#S1.p2">next</a>.</p></div>
    <div class="ltx_para" id="S1.p2"><p class="ltx_p" id="S1.p2.1">Next.</p></div>`));
  const [, first, second] = layer.elements;
  assert.deepEqual(layer.relations, [{ from: first.id, to: second.id, kind: "refers_to" }]);
  assert.equal(layer.stats.unresolvedAnchors, 1);
});
