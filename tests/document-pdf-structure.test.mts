/**
 * T0046: the PDF-only structure builder (plan §5.6). Determinism and exact spans on the committed CC BY sample
 * paper, and each kind rule on synthetic pages built from pdf.js-shaped items.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildPageLayer, extractPdfLayer, type PdfLayerContentItem, type PdfLayerPage } from "../src/lib/document/pdf-layer.ts";
import { ElementLimitError, PDF_BUILDER_VERSION, buildPdfStructure } from "../src/lib/document/pdf-structure.ts";
import { DocumentContentSchema, type DocumentElement } from "../src/lib/research/contracts.ts";

const SAMPLE = new URL("../fixtures/papers/sample-paper.pdf", import.meta.url);

type Line = { text: string; x: number; y: number; size?: number };
const WIDTH_PER_CHAR = 0.5;

/** One pdf.js item per line (hasEOL), in the given order, with a box `size` high from 0.2 below the baseline. */
function page(number: number, lines: readonly Line[]): PdfLayerPage {
  const items: PdfLayerContentItem[] = lines.map((line) => {
    const size = line.size ?? 10;
    return { str: line.text, hasEOL: true, transform: [size, 0, 0, size, line.x, line.y], width: line.text.length * size * WIDTH_PER_CHAR, height: size, fontName: "f" };
  });
  return buildPageLayer({ page: number, view: [0, 0, 612, 792], rotate: 0, items, styles: { f: { ascent: 0.8, descent: -0.2 } } });
}

/** Justified body lines in a column from `x`, 12 pt apart, each about `chars` characters wide. */
function body(x: number, top: number, sentences: readonly string[], chars = 90): Line[] {
  return sentences.map((sentence, index) => ({ text: sentence.padEnd(chars, " lorem").slice(0, chars), x, y: top - index * 12 }));
}

function spansSliceTheirPageText(elements: readonly DocumentElement[], pages: readonly PdfLayerPage[]) {
  for (const element of elements) {
    assert.equal(element.pdfSpans.length, 1, `${element.id} has one span`);
    const [span] = element.pdfSpans;
    const text = pages[span.page - 1].text;
    assert.equal(element.text, text.slice(span.start, span.end), `${element.id} text is its span`);
    assert.equal(element.text, element.text.trim(), `${element.id} span has no outer whitespace`);
    assert.deepEqual([element.location, element.source], [{ status: "exact", confidence: 1 }, "pdf"]);
    assert.equal(element.boxes.length, 1);
    assert.equal(element.boxes[0].page, span.page);
  }
}

/** Every visible character of every page belongs to exactly one element. */
function coversEveryCharacterOnce(elements: readonly DocumentElement[], pages: readonly PdfLayerPage[]) {
  for (const layerPage of pages) {
    const cover = new Uint8Array(layerPage.text.length);
    for (const element of elements) for (const span of element.pdfSpans) if (span.page === layerPage.page) for (let at = span.start; at < span.end; at += 1) cover[at] += 1;
    for (let at = 0; at < layerPage.text.length; at += 1) {
      assert.ok(cover[at] <= 1, `page ${layerPage.page} offset ${at} is in two elements`);
      if (/\S/.test(layerPage.text[at])) assert.equal(cover[at], 1, `page ${layerPage.page} offset ${at} is in no element`);
    }
  }
}

function kinds(elements: readonly DocumentElement[]) {
  return elements.map((element) => [element.kind, element.label ?? null, element.text.slice(0, 24)]);
}

test("the sample paper: deterministic IDs and output, valid content, exact spans covering every character once", async () => {
  const bytes = new Uint8Array(readFileSync(SAMPLE));
  const layer = await extractPdfLayer(bytes);
  const first = buildPdfStructure(layer.pages);
  const second = buildPdfStructure((await extractPdfLayer(bytes)).pages);
  assert.equal(JSON.stringify(second), JSON.stringify(first), "the same PDF builds the same elements and IDs");
  assert.equal(PDF_BUILDER_VERSION, "doc-v1");

  const content = DocumentContentSchema.safeParse({
    pages: layer.pages.map(({ page: number, viewBox, rotation, text, lineBoxes }) => ({ page: number, viewBox, rotation, text, lineBoxes })),
    elements: first.elements, relations: [],
  });
  assert.ok(content.success, content.success ? "" : JSON.stringify(content.error.issues.slice(0, 3)));
  first.elements.forEach((element, ordinal) => assert.equal(element.id, `el_${String(ordinal).padStart(6, "0")}`));
  spansSliceTheirPageText(first.elements, layer.pages);
  coversEveryCharacterOnce(first.elements, layer.pages);

  const byKind = (kind: string) => first.elements.filter((element) => element.kind === kind);
  assert.deepEqual(byKind("title").map((element) => element.text), ["The citation advantage of linking publications\nto research data"]);
  assert.deepEqual(byKind("heading").map((element) => element.text), [
    "Abstract", "Introduction", "Materials and methods", "Data", "Data availability statements: Policies and extraction",
    "Data availability statements: Classification", "Results", "The presence of data availability statements over time",
    "Citation prediction", "Discussion", "Conclusion", "Data and code availability", "Acknowledgments", "Author Contributions", "References",
  ]);
  assert.ok(byKind("abstract")[0]?.text.startsWith("Efforts to make research results open"));
  const captions = [...byKind("figure_caption"), ...byKind("table_caption")].map((element) => element.label);
  for (const label of ["Figure 1", "Figure 2", "Table 1", "Table 2"]) assert.ok(captions.includes(label), label);
  const references = byKind("reference_entry");
  assert.ok(references.length >= 75, `references: ${references.length}`);
  assert.deepEqual(references.slice(0, 3).map((element) => [element.label, element.text.replace(/\s+/g, " ").slice(0, 21)]), [
    ["1.", "1. Hodson S, Molloy L"], ["2.", "2. New policy for str"], ["3.", "3. Jones L, Grant R, "],
  ]);
  const referencesHeading = byKind("heading").at(-1);
  assert.ok(references.every((element) => element.sectionPath.at(-1) === referencesHeading?.id), "references sit under the References heading");
  const materials = byKind("heading")[2];
  assert.deepEqual(byKind("heading")[3].sectionPath, [materials.id], "Data is a subsection of Materials and methods");
  assert.ok(first.stats["elements"] === first.elements.length && first.warnings.length === 0);
});

test("headings: numbered depth, roman and appendix letters, font-size rank, section names, and section paths", () => {
  const pages = [page(1, [
    { text: "A Synthetic Paper About Structure", x: 72, y: 740, size: 18 },
    { text: "Ada Lovelace and Alan Turing", x: 200, y: 715 },
    { text: "1 Introduction", x: 72, y: 680, size: 12 },
    ...body(72, 662, ["Introductory text that is long enough to be a paragraph of running text in the body."]),
    { text: "1.1 Background", x: 72, y: 630, size: 11 },
    ...body(72, 612, ["Background text that is long enough to be a paragraph of running text in the body."]),
    { text: "2 Method", x: 72, y: 580, size: 12 },
    ...body(72, 562, ["Method text that is long enough to be a paragraph of running text in the body here."]),
    { text: "Acknowledgments", x: 72, y: 530 },
    ...body(72, 512, ["We thank everyone who is long enough to be a paragraph of running text in the body."]),
    { text: "A Proofs of the Main Results", x: 72, y: 480, size: 12 },
    { text: "A.1 Proof of Theorem 1", x: 72, y: 450, size: 11 },
    ...body(72, 432, ["The proof is long enough to be a paragraph of running text in the body of the page."]),
  ])];
  const { elements } = buildPdfStructure(pages);
  assert.deepEqual(kinds(elements).map(([kind]) => kind), [
    "title", "author_block", "heading", "paragraph", "heading", "paragraph", "heading", "paragraph", "heading", "paragraph",
    "heading", "heading", "paragraph",
  ]);
  const id = (text: string) => elements.find((element) => element.text.startsWith(text))?.id;
  const path = (text: string) => elements.find((element) => element.text.startsWith(text))?.sectionPath;
  assert.deepEqual(path("Background text"), [id("1 Introduction"), id("1.1 Background")]);
  assert.deepEqual(path("Method text"), [id("2 Method")]);
  assert.deepEqual(path("2 Method"), [], "a heading's path lists only its parents");
  assert.deepEqual(path("We thank"), [id("Acknowledgments")]);
  assert.deepEqual(path("The proof"), [id("A Proofs"), id("A.1 Proof")]);
  spansSliceTheirPageText(elements, pages);
  coversEveryCharacterOnce(elements, pages);
});

test("captions, right-aligned equation labels (not references to them), bullets, footnotes and page furniture", () => {
  const pages = [page(1, [
    { text: "Running head of the paper", x: 72, y: 760, size: 8 },
    ...body(72, 700, ["As shown in Eq. (1) the energy is conserved, and this sentence is long enough to be text."]),
    { text: "E = m c 2", x: 250, y: 670 },
    { text: "(1)", x: 520, y: 670 },
    ...body(72, 645, ["where m is the mass; this line is running text that goes all the way to the margin."]),
    { text: "F = m a ,", x: 250, y: 615 },
    { text: "(2.1)", x: 515, y: 615 },
    { text: "Figure 3: The setup, drawn to scale.", x: 72, y: 585, size: 9 },
    { text: "Table II. Results of the experiment.", x: 72, y: 560, size: 9 },
    { text: "• first point of the list", x: 90, y: 535 },
    { text: "• second point of the list", x: 90, y: 523 },
    ...body(72, 500, ["Closing text that refers to (2.1) and (1), long enough to be a paragraph of text here."]),
    { text: "1 A footnote in a smaller font.", x: 72, y: 100, size: 8 },
    { text: "7", x: 300, y: 40 },
    { text: "arXiv:2601.00001v1 [cs.CL] 1 Jan 2026", x: 30, y: 300, size: 20 },
  ])];
  pages[0] = buildPageLayer({
    page: 1, view: [0, 0, 612, 792], rotate: 0, styles: { f: { ascent: 0.8, descent: -0.2 } },
    items: pages[0].lines.map((line, index) => {
      const text = pages[0].text.slice(line.start, line.end);
      const rotated = index === pages[0].lines.length - 1;
      return { str: text, hasEOL: true, transform: rotated ? [0, line.fontSize, -line.fontSize, 0, 30, 300] : [line.fontSize, 0, 0, line.fontSize, line.x0, line.baseline], width: text.length * line.fontSize * WIDTH_PER_CHAR, height: line.fontSize, fontName: "f" };
    }),
  });
  const { elements } = buildPdfStructure(pages);
  assert.deepEqual(kinds(elements), [
    ["other", null, "Running head of the pape"],
    ["paragraph", null, "As shown in Eq. (1) the "],
    ["equation", "(1)", "E = m c 2\n(1)"],
    ["paragraph", null, "where m is the mass; thi"],
    ["equation", "(2.1)", "F = m a ,\n(2.1)"],
    ["figure_caption", "Figure 3", "Figure 3: The setup, dra"],
    ["table_caption", "Table II", "Table II. Results of the"],
    ["list_item", null, "• first point of the lis"],
    ["list_item", null, "• second point of the li"],
    ["paragraph", null, "Closing text that refers"],
    ["footnote", null, "1 A footnote in a smalle"],
    ["other", null, "7"],
    ["other", null, "arXiv:2601.00001v1 [cs.C"],
  ]);
  assert.deepEqual(elements[7].attrs, { type: "list", schemaVersion: 1, depth: 1, ordered: false, marker: "•" });
  spansSliceTheirPageText(elements, pages);
  coversEveryCharacterOnce(elements, pages);
});

test("two-column pages: blocks never cross columns, content order is kept, and a disagreement is counted", () => {
  const left = body(56, 700, ["Left column first paragraph line one that is long enough.", "Left column first paragraph line two that is long enough."], 48);
  const right = body(320, 700, ["Right column paragraph line one that is long enough here.", "Right column paragraph line two that is long enough here."], 48);
  const ordered = page(1, [...left, ...right]);
  const built = buildPdfStructure([ordered]);
  assert.deepEqual(built.elements.map((element) => element.text.slice(0, 12)), ["Left column ", "Right column"]);
  assert.deepEqual([built.stats["twoColumnPages"], built.stats["columnOrderDisagreements"]], [1, 0]);
  // Content order that goes right then back left on the same page is kept, but reported.
  const shuffled = page(1, [...right, ...left]);
  const reported = buildPdfStructure([shuffled]);
  assert.deepEqual(reported.elements.map((element) => element.text.slice(0, 12)), ["Right column", "Left column "]);
  assert.deepEqual(reported.warnings, ["no_headings_detected", "no_references_detected", "column_order_disagrees:1"]);
});

test("references: numbered entries split at markers with labels; author-year entries split at hanging indents", () => {
  const front = page(1, [{ text: "A Title On The First Page", x: 72, y: 740, size: 18 }, ...body(72, 700, ["Body text so that the body font size is ten points in this test document here."])]);
  const numbered = page(2, [
    { text: "References", x: 72, y: 700, size: 12 },
    { text: "[1] A. Author, A paper title that wraps onto a second line of the", x: 72, y: 680, size: 9 },
    { text: "entry, Journal 1 (2020).", x: 88, y: 669, size: 9 },
    { text: "[2] B. Author, Another paper, Journal 2 (2021).", x: 72, y: 658, size: 9 },
  ]);
  const built = buildPdfStructure([front, numbered]);
  assert.deepEqual(kinds(built.elements.slice(2)), [["heading", null, "References"], ["reference_entry", "[1]", "[1] A. Author, A paper t"], ["reference_entry", "[2]", "[2] B. Author, Another p"]]);
  assert.deepEqual(built.elements[3].attrs, { type: "reference", schemaVersion: 1 });

  const authorYear = page(2, [
    { text: "REFERENCES", x: 72, y: 700 },
    { text: "Abraham R. G., van Dokkum P. G., 2014, PASP, 126, 55", x: 72, y: 680, size: 8 },
    { text: "Akins H. B., Christensen C. R., Brooks A. M., Munshi F.,", x: 72, y: 670, size: 8 },
    { text: "Applebaum E., 2021, ApJ, 909, 139", x: 84, y: 660, size: 8 },
    { text: "Bertin E., Arnouts S., 1996, A&AS, 117, 393", x: 72, y: 650, size: 8 },
  ]);
  const entries = buildPdfStructure([front, authorYear]);
  assert.deepEqual(entries.elements.filter((element) => element.kind === "reference_entry").map((element) => element.text.replace(/\s+/g, " ")), [
    "Abraham R. G., van Dokkum P. G., 2014, PASP, 126, 55",
    "Akins H. B., Christensen C. R., Brooks A. M., Munshi F., Applebaum E., 2021, ApJ, 909, 139",
    "Bertin E., Arnouts S., 1996, A&AS, 117, 393",
  ]);
});

test("the element limit is enforced, and pages without text are reported", () => {
  const pages = [page(1, body(72, 700, ["First paragraph long enough to count as text.", "", "Second paragraph."].filter(Boolean))), page(2, [])];
  assert.throws(() => buildPdfStructure(pages, { maxElements: 0 }), ElementLimitError);
  const built = buildPdfStructure(pages, { maxElements: 1 });
  assert.equal(built.elements.length, 1);
  assert.ok(built.warnings.includes("pages_without_text:2"));
});
