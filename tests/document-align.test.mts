/**
 * T0056: HTML↔PDF alignment and the build-v2 combiner (plan §5.6). Normalization, exact matches, anchor chaining,
 * scoring thresholds, equation-number refinement and the low-coverage fallback on synthetic pages; schema validity,
 * determinism and located spans on the committed CC BY fixtures (the T0055 HTML excerpts against the committed page
 * text and doc-v1 elements of the same papers). Nothing here reads `.eval-cache`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { toStoredPageText } from "../src/lib/anchors/page-text.ts";
import { normForMatch } from "../src/lib/anchors/normalize.ts";
import {
  ALIGNED_MIN, ANCHOR_LENGTH, APPROXIMATE_MIN, AlignmentLimitError, CONFIDENCE, alignHtmlToPdf, alignmentText, buildKmerIndex,
  boxesForSpan, buildPdfStream, findAnchors, headingTitle, longestIncreasingChain, normalizeForAlignment, runsFromChain,
} from "../src/lib/document/align.ts";
import { BUILD_V2_VERSION, TEXT_COVERAGE_MIN, buildV2, type BuildV2 } from "../src/lib/document/build-v2.ts";
import { buildHtmlLayer, type HtmlLayer } from "../src/lib/document/html-layer.ts";
import { buildPageLayer, type PdfLayerContentItem, type PdfLayerPage, type PdfLine } from "../src/lib/document/pdf-layer.ts";
import { PDF_BUILDER_VERSION, type PdfStructure } from "../src/lib/document/pdf-structure.ts";
import {
  DocumentContentSchema, elementIdFor, type DocumentElement, type ElementKind, type ElementRelation,
} from "../src/lib/research/contracts.ts";

// ---------------------------------------------------------------------------------------------------------------
// Synthetic pages and elements
// ---------------------------------------------------------------------------------------------------------------

type ItemSpec = { text: string; x: number; eol?: boolean };
type LineSpec = string | ItemSpec[];

/** One page from lines (12 pt apart from y = 740); a line is one item, or several items on one baseline. */
function page(number: number, lines: readonly LineSpec[]): PdfLayerPage {
  const items: PdfLayerContentItem[] = [];
  lines.forEach((line, index) => {
    const y = 740 - index * 12;
    const parts: ItemSpec[] = typeof line === "string" ? [{ text: line, x: 72 }] : line;
    parts.forEach((part, partIndex) => {
      const eol = part.eol ?? partIndex === parts.length - 1;
      items.push({ str: part.text, hasEOL: eol, transform: [10, 0, 0, 10, part.x, y], width: part.text.length * 5, height: 10, fontName: "f" });
    });
  });
  return buildPageLayer({ page: number, view: [0, 0, 612, 792], rotate: 0, items, styles: { f: { ascent: 0.8, descent: -0.2 } } });
}

let htmlOrdinal = 0;
function html(kind: ElementKind, text: string, extra: Partial<DocumentElement> = {}): DocumentElement {
  const ordinal = htmlOrdinal;
  htmlOrdinal += 1;
  return {
    id: elementIdFor(ordinal), ordinal, kind, sectionPath: [], text, pdfSpans: [], boxes: [],
    location: { status: "unlocated", confidence: 0 }, source: "html", ...extra,
  };
}
function htmlLayer(elements: DocumentElement[], relations: ElementRelation[] = []): HtmlLayer {
  htmlOrdinal = 0;
  return { elements, relations, warnings: [], stats: {} };
}

/** A doc-v1-like structure: one element per line range, `exact`. */
function pdfStructure(pages: readonly PdfLayerPage[], blocks: ReadonlyArray<{ page: number; lines: [number, number]; kind: ElementKind; label?: string }>): PdfStructure {
  const elements = blocks.map((block, ordinal): DocumentElement => {
    const layer = pages[block.page - 1];
    const lines = layer.lines.slice(block.lines[0], block.lines[1] + 1);
    const start = lines[0].start;
    const end = lines[lines.length - 1].end;
    const element: DocumentElement = {
      id: elementIdFor(ordinal), ordinal, kind: block.kind, sectionPath: [], text: layer.text.slice(start, end), pdfSpans: [{ page: block.page, start, end }],
      boxes: [{ page: block.page, x0: Math.min(...lines.map((line) => line.x0)), y0: Math.min(...lines.map((line) => line.y0)), x1: Math.max(...lines.map((line) => line.x1)), y1: Math.max(...lines.map((line) => line.y1)) }],
      location: { status: "exact", confidence: 1 }, source: "pdf",
    };
    if (block.label) element.label = block.label;
    return element;
  });
  return { elements, warnings: [], stats: {} };
}

const contentOf = (pages: readonly PdfLayerPage[], build: BuildV2) => ({
  pages: pages.map((layer) => ({ page: layer.page, viewBox: layer.viewBox, rotation: layer.rotation, text: layer.text, lineBoxes: layer.lineBoxes })),
  elements: build.elements,
  relations: build.relations,
});

function assertValid(pages: readonly PdfLayerPage[], build: BuildV2): void {
  const parsed = DocumentContentSchema.safeParse(contentOf(pages, build));
  assert.ok(parsed.success, parsed.success ? "" : JSON.stringify(parsed.error.issues.slice(0, 3)));
  for (const element of build.elements) {
    if (element.location.status === "aligned") assert.ok(element.location.confidence >= ALIGNED_MIN, `${element.id} aligned below 0.9`);
    if (element.location.status === "unlocated") assert.equal(element.boxes.length, 0, `${element.id} unlocated with a box`);
  }
}

const spanText = (pages: readonly PdfLayerPage[], element: Pick<DocumentElement, "pdfSpans">) =>
  element.pdfSpans.map((span) => pages[span.page - 1].text.slice(span.start, span.end)).join(" ");

/** Distinct words, so every 12-character window of running text is unique. */
const WORDS = ("alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo "
  + "sierra tango uniform victor whiskey xray yankee zulu amber birch cedar dahlia elm fern gorse hazel iris jasmine kale laurel "
  + "maple nettle olive poplar quince rowan sage thyme ulmus violet willow yarrow zinnia acorn bramble clover").split(" ");
const sentence = (from: number, count: number) => WORDS.slice(from, from + count).join(" ");

// ---------------------------------------------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------------------------------------------

test("normalization: whitespace, ligatures, split diacritics, line-end hyphens, quotes, dashes, U+FFFD and math letters fold away", () => {
  const text = "The ﬁrst “H¨ older” exam-\nple — 0 . 10 �𝑡 = ρ˙";
  const stream = buildPdfStream([{ text }]);
  assert.equal(stream.text, "thefirstholderexample010tρ");
  assert.equal(stream.text, normForMatch("The first \"Hölder\" example – 0.10 t = ρ˙"));
  // Every normalized character maps back into the stored page text; the math letter keeps both UTF-16 units.
  const t = stream.text.indexOf("t", 20);
  assert.equal(text.slice(stream.sourceStarts[t], stream.sourceEnds[t]), "𝑡");
  assert.equal(stream.sourceEnds[t] - stream.sourceStarts[t], 2);
  const fi = stream.text.indexOf("fi");
  assert.equal(text.slice(stream.sourceStarts[fi], stream.sourceEnds[fi + 1]), "ﬁ");
});

test("alignment folds: the PDF's ∆ (U+2206) and dotless ı of a split accent read as the HTML's Δ and i, offsets unchanged", () => {
  const text = "where ∆ = E1 in F´ ısica";
  const stream = buildPdfStream([{ text }]);
  assert.equal(stream.text, normalizeForAlignment("where Δ=E1 in Física"));
  assert.equal(stream.text, "whereδe1infisica");
  const delta = stream.text.indexOf("δ");
  assert.equal(text.slice(stream.sourceStarts[delta], stream.sourceEnds[delta]), "∆");
  assert.notEqual(normForMatch("∆"), normForMatch("Δ"), "the shared quote normalization is unchanged");
});

test("the stream concatenates pages and keeps each page's own offsets", () => {
  const stream = buildPdfStream([{ text: "ab cd\n" }, { text: "  ef" }]);
  assert.equal(stream.text, "abcdef");
  assert.deepEqual(stream.pageStarts, [0, 4, 6]);
  assert.deepEqual([...stream.sourceStarts], [0, 1, 3, 4, 2, 3]);
});

test("captions are searched without their LaTeXML tag; headings can drop their section number", () => {
  assert.equal(alignmentText({ kind: "figure_caption", text: "Figure 3: The setup.", label: "Figure 3" }), "The setup.");
  assert.equal(alignmentText({ kind: "paragraph", text: "Figure 3: The setup.", label: undefined }), "Figure 3: The setup.");
  assert.equal(headingTitle("2.1 Data"), "Data");
  assert.equal(headingTitle("S2.1 Feedback-free trajectory"), "Feedback-free trajectory");
  assert.equal(headingTitle("Appendix A Proofs"), "Proofs");
  assert.equal(headingTitle("IV. RESULTS"), "RESULTS");
  assert.equal(headingTitle("Introduction"), null);
});

// ---------------------------------------------------------------------------------------------------------------
// Exact matches, anchors and scores
// ---------------------------------------------------------------------------------------------------------------

test("exact matches from the cursor give aligned elements with exact spans and line boxes", () => {
  const first = sentence(0, 12);
  const second = sentence(12, 12);
  const pages = [page(1, ["Running head 1", `${first} ${second.slice(0, 20)}-`, second.slice(20)])];
  const layer = htmlLayer([html("paragraph", first), html("paragraph", second)]);
  const { alignments } = alignHtmlToPdf({ pages, pdfElements: [], htmlElements: layer.elements });
  assert.deepEqual(alignments.map((alignment) => [alignment.status, alignment.confidence, alignment.method]), [["aligned", 1, "exact"], ["aligned", 1, "exact"]]);
  assert.equal(spanText(pages, alignments[0]), first);
  // The second paragraph crosses a line with a hyphenation; its span is one range over two lines, two line boxes in one.
  assert.equal(alignments[1].pdfSpans.length, 1);
  assert.equal(normForMatch(spanText(pages, alignments[1])), normForMatch(second));
  assert.equal(alignments[1].boxes.length, 1);
  assert.deepEqual([alignments[1].boxes[0].y0 < alignments[0].boxes[0].y0, alignments[1].boxes[0].page], [true, 1]);
});

test("boxes: math fragments on one row stay in one box; a column change starts a new one", () => {
  const items: PdfLayerContentItem[] = [
    { str: "first line of the paragraph", hasEOL: true, transform: [10, 0, 0, 10, 72, 700], width: 135, height: 10, fontName: "f" },
    { str: "with x", hasEOL: true, transform: [10, 0, 0, 10, 72, 688], width: 30, height: 10, fontName: "f" },
    { str: "2", hasEOL: true, transform: [7, 0, 0, 7, 104, 692], width: 4, height: 7, fontName: "f" },
    { str: "and more", hasEOL: true, transform: [10, 0, 0, 10, 110, 688], width: 40, height: 10, fontName: "f" },
    { str: "second column top", hasEOL: true, transform: [10, 0, 0, 10, 320, 710], width: 85, height: 10, fontName: "f" },
  ];
  const layer = buildPageLayer({ page: 1, view: [0, 0, 612, 792], rotate: 0, items, styles: { f: { ascent: 0.8, descent: -0.2 } } });
  const boxes = boxesForSpan(layer, { page: 1, start: 0, end: layer.text.length });
  assert.equal(boxes.length, 2, JSON.stringify(boxes));
  assert.ok(boxes[0].x1 < boxes[1].x0);
  assert.equal(boxesForSpan(layer, { page: 1, start: 0, end: layer.text.length }, true).length, 1);
});

test("an element across a page break gets one span per page, without the running head between them", () => {
  const text = sentence(0, 20);
  const cut = text.indexOf("lima");
  const pages = [page(1, [text.slice(0, cut)]), page(2, ["Running head 2", text.slice(cut)])];
  const { alignments } = alignHtmlToPdf({ pages, pdfElements: [], htmlElements: htmlLayer([html("paragraph", text)]).elements });
  assert.equal(alignments[0].status, "aligned");
  assert.deepEqual(alignments[0].pdfSpans.map((span) => span.page), [1, 2]);
  assert.ok(!spanText(pages, alignments[0]).includes("Running head"));
  assert.equal(alignments[0].boxes.length, 2);
});

test("anchors: unique windows chained by longest increasing subsequence, outliers dropped, runs extended", () => {
  assert.deepEqual(longestIncreasingChain([{ h: 0, p: 10 }, { h: 1, p: 50 }, { h: 2, p: 11 }, { h: 3, p: 12 }, { h: 4, p: 5 }, { h: 5, p: 13 }]).map((anchor) => anchor.p), [10, 11, 12, 13]);
  const pdf = normForMatch(`${sentence(0, 30)} ${sentence(30, 10)}`);
  // The HTML moves a phrase (an outlier anchor) and changes inline math glyph order (a bridged gap).
  const needle = normForMatch(`${sentence(0, 6)} xi2 ${sentence(6, 8)} ${sentence(32, 4)} ${sentence(14, 8)}`);
  const pdfWithMath = pdf.replace(normForMatch(sentence(6, 1)), `x2i${normForMatch(sentence(6, 1))}`);
  const index = buildKmerIndex(pdfWithMath, ANCHOR_LENGTH);
  const anchors = findAnchors(pdfWithMath, index, needle, 0, pdfWithMath.length);
  const chain = longestIncreasingChain(anchors);
  assert.ok(chain.every((anchor, at) => at === 0 || anchor.p > chain[at - 1].p));
  assert.ok(chain.length < anchors.length, "the moved phrase is not in the chain");
  const match = runsFromChain(pdfWithMath, needle, chain, ANCHOR_LENGTH, { from: 0, to: pdfWithMath.length });
  assert.ok(match.runs.length >= 2);
  assert.equal(match.runs[0].h, 0, "the first run is extended back to the element start");
  assert.ok(match.bridged.some(Boolean), "the reordered math is bridged");
  assert.ok(match.score >= 0.75 && match.score < 1, `score ${match.score}`);
  assert.equal(needle.slice(match.runs[0].h, match.runs[0].h + match.runs[0].length), pdfWithMath.slice(match.runs[0].p, match.runs[0].p + match.runs[0].length));
});

test("a phrase the PDF prints elsewhere is left out of the chain, so the spans stay where the element is", () => {
  const head = sentence(0, 14);
  const tail = sentence(20, 14);
  const moved = sentence(40, 4);
  const filler = Array.from({ length: 40 }, (_, line) => `${line} ${sentence(line % 30, 8)}`.replace(/[a-z]+/g, (word) => word.split("").reverse().join("")));
  const pages = [page(1, [head, tail]), page(2, [...filler, moved])];
  const { alignments } = alignHtmlToPdf({ pages, pdfElements: [], htmlElements: htmlLayer([html("paragraph", `${head} ${moved} ${tail}`)]).elements });
  const [alignment] = alignments;
  assert.equal(alignment.method, "anchors");
  assert.deepEqual(alignment.pdfSpans.map((span) => span.page), [1]);
  assert.equal(normForMatch(spanText(pages, alignment)), normForMatch(`${head} ${tail}`));
  assert.ok(Math.abs(alignment.confidence - (normForMatch(head + tail).length / normForMatch(head + moved + tail).length)) < 0.001);
});

test("scores map to aligned ≥ 0.9, approximate 0.6–0.9 and unlocated below 0.6", () => {
  const base = sentence(0, 40);
  const normalized = normForMatch(base);
  /** The HTML with `share` of its letters replaced by digits in one block (no letter of it can match). */
  const corrupt = (share: number) => {
    const length = Math.round(normalized.length * share);
    const at = Math.floor((normalized.length - length) / 2);
    return `${normalized.slice(0, at)}${"7".repeat(length)}${normalized.slice(at + length)}`;
  };
  const pages = [page(1, [base.slice(0, 120), base.slice(120)])];
  const cases = [0.05, 0.25, 0.5].map((share) => alignHtmlToPdf({ pages, pdfElements: [], htmlElements: htmlLayer([html("paragraph", corrupt(share))]).elements }).alignments[0]);
  assert.deepEqual(cases.map((alignment) => alignment.status), ["aligned", "approximate", "unlocated"]);
  assert.ok(Math.abs(cases[0].confidence - 0.95) < 0.01 && Math.abs(cases[1].confidence - 0.75) < 0.01, JSON.stringify(cases.map((alignment) => alignment.confidence)));
  assert.deepEqual([cases[2].pdfSpans, cases[2].boxes, cases[2].confidence], [[], [], 0]);
  assert.ok(cases[1].confidence >= APPROXIMATE_MIN && cases[1].confidence < ALIGNED_MIN);
});

test("a short heading is located between its aligned neighbours, also without its section number", () => {
  const before = sentence(0, 10);
  const after = sentence(10, 10);
  const pages = [page(1, [before, "II. METHODS", after, "We use methods here."])];
  const layer = htmlLayer([html("paragraph", before), html("heading", "2 Methods"), html("paragraph", after)]);
  const { alignments } = alignHtmlToPdf({ pages, pdfElements: [], htmlElements: layer.elements });
  assert.deepEqual([alignments[1].status, alignments[1].method], ["aligned", "heading_title"]);
  // The span is extended back over the printed section number on its line.
  assert.equal(spanText(pages, alignments[1]), "II. METHODS");
});

// ---------------------------------------------------------------------------------------------------------------
// Equations, captions and regions
// ---------------------------------------------------------------------------------------------------------------

function equationPages() {
  return [page(1, [
    sentence(0, 10),
    [{ text: "x = y + z", x: 200, eol: false }, { text: "(3)", x: 520 }],
    sentence(10, 10),
    [{ text: "a = b", x: 200, eol: false }, { text: "(4)", x: 520 }],
    sentence(20, 10),
  ])];
}

test("equation numbers: the doc-v1 block with the same label, else the right-aligned (N) item, between the neighbours", () => {
  const pages = equationPages();
  const pdf = pdfStructure(pages, [
    { page: 1, lines: [0, 0], kind: "paragraph" }, { page: 1, lines: [1, 1], kind: "equation", label: "(3)" }, { page: 1, lines: [2, 2], kind: "paragraph" },
    { page: 1, lines: [3, 3], kind: "paragraph" }, { page: 1, lines: [4, 4], kind: "paragraph" },
  ]);
  const layer = htmlLayer([
    html("paragraph", sentence(0, 10)), html("equation", "x=y+z", { label: "(3)", latex: "x=y+z" }), html("paragraph", sentence(10, 10)),
    html("equation", "a=b", { label: "(4)", latex: "a=b" }), html("paragraph", sentence(20, 10)),
  ]);
  const { alignments } = alignHtmlToPdf({ pages, pdfElements: pdf.elements, htmlElements: layer.elements });
  assert.deepEqual([alignments[1].status, alignments[1].method, alignments[1].confidence], ["approximate", "equation_label", CONFIDENCE.equationLabel]);
  assert.equal(spanText(pages, alignments[1]), "x = y + z (3)");
  // No doc-v1 equation for (4): the line holding a right-half "(4)" item.
  assert.deepEqual([alignments[3].status, alignments[3].method], ["approximate", "equation_label"]);
  assert.equal(spanText(pages, alignments[3]), "a = b (4)");
  assert.equal(alignments[3].boxes.length, 1);
});

test("an unnumbered equation is located by its glyph text inside the gap, and never as aligned", () => {
  const pages = [page(1, [sentence(0, 10), "f ( x ) = sin x cos x", sentence(10, 10)])];
  const layer = htmlLayer([html("paragraph", sentence(0, 10)), html("equation", "f(x)=sinxcosx", { latex: "f(x)=\\sin x\\cos x" }), html("paragraph", sentence(10, 10))]);
  const { alignments } = alignHtmlToPdf({ pages, pdfElements: [], htmlElements: layer.elements });
  assert.deepEqual([alignments[1].status, alignments[1].method, alignments[1].confidence], ["approximate", "equation_text", CONFIDENCE.regionTextCap]);
  assert.equal(spanText(pages, alignments[1]), "f ( x ) = sin x cos x");
});

test("captions align as text (PDF tag included in the span); a figure gets the region above its caption", () => {
  const pages = [page(1, [sentence(0, 10), "axis label", "", "", "", "Fig. 1. The system under test with its two parts.", sentence(10, 10)])];
  const caption = html("figure_caption", "Figure 1: The system under test with its two parts.", { label: "Figure 1" });
  const figure = html("figure", "", { attrs: { type: "figure", schemaVersion: 1 } });
  figure.attrs = { type: "figure", schemaVersion: 1, captionId: caption.id };
  const layer = htmlLayer([html("paragraph", sentence(0, 10)), figure, caption, html("paragraph", sentence(10, 10))]);
  // The HTML layer emits the figure before its caption; fix the ordinals to that order.
  const { alignments } = alignHtmlToPdf({ pages, pdfElements: [], htmlElements: layer.elements });
  assert.equal(alignments[2].status, "aligned");
  assert.equal(spanText(pages, alignments[2]), "Fig. 1. The system under test with its two parts.");
  assert.deepEqual([alignments[1].status, alignments[1].method, alignments[1].pdfSpans.length, alignments[1].boxes.length], ["approximate", "caption_region", 0, 1]);
  const [region] = alignments[1].boxes;
  assert.ok(region.y0 >= alignments[2].boxes[0].y1 - 0.01 && region.y1 <= alignments[0].boxes[0].y0 + 0.01, JSON.stringify(region));
});

// ---------------------------------------------------------------------------------------------------------------
// The combiner
// ---------------------------------------------------------------------------------------------------------------

test("the combined build: HTML elements in PDF reading order, uncovered PDF elements kept, IDs and relations remapped", () => {
  const pages = equationPages();
  const pdf = pdfStructure(pages, [
    { page: 1, lines: [0, 0], kind: "paragraph" }, { page: 1, lines: [1, 1], kind: "equation", label: "(3)" }, { page: 1, lines: [2, 2], kind: "paragraph" },
    { page: 1, lines: [3, 3], kind: "paragraph" }, { page: 1, lines: [4, 4], kind: "paragraph" },
  ]);
  const heading = html("heading", "Results");
  const first = html("paragraph", sentence(0, 10), { sectionPath: [heading.id] });
  const equation = html("equation", "x=y+z", { label: "(3)", latex: "x = y + z", sectionPath: [heading.id] });
  const second = html("paragraph", sentence(10, 10), { sectionPath: [heading.id] });
  const layer = htmlLayer([heading, first, equation, second], [{ from: second.id, to: equation.id, kind: "refers_to" }]);
  const build = buildV2({ pages, pdf, html: layer });
  assert.equal(build.mode, "aligned");
  assertValid(pages, build);
  // The heading is not in the PDF: unlocated, placed first. The (4) line and the last paragraph are PDF-only.
  assert.deepEqual(build.elements.map((element) => [element.kind, element.source, element.location.status]), [
    ["heading", "html", "unlocated"], ["paragraph", "aligned", "aligned"], ["equation", "aligned", "approximate"], ["paragraph", "aligned", "aligned"],
    ["paragraph", "pdf", "exact"], ["paragraph", "pdf", "exact"],
  ]);
  const [headingOut, , equationOut, secondOut, pdfOnly] = build.elements;
  assert.deepEqual(secondOut.sectionPath, [headingOut.id]);
  assert.deepEqual(pdfOnly.sectionPath, [headingOut.id], "a PDF-only element takes the section of the element before it");
  assert.equal(equationOut.latex, "x = y + z");
  assert.deepEqual(build.relations, [{ from: secondOut.id, to: equationOut.id, kind: "refers_to" }]);
  assert.equal(build.quality.pageCount, 1);
  assert.equal(build.quality.locatedEquations, 1);
  assert.ok((build.quality.textCoverage ?? 0) < 1 && (build.quality.textCoverage ?? 0) >= TEXT_COVERAGE_MIN);
  assert.equal(BUILD_V2_VERSION, "doc-v2");
  assert.equal(PDF_BUILDER_VERSION, "doc-v1", "the pipeline's builder version is unchanged");
});

test("below 0.85 text coverage the build keeps the PDF elements and attaches HTML equations, tables and figures as unlocated", () => {
  const pages = [page(1, [sentence(0, 10), "x = y (1)", "Table 1: Results of the run.", "a 1", sentence(10, 10)])];
  const pdf = pdfStructure(pages, [
    { page: 1, lines: [0, 0], kind: "paragraph" }, { page: 1, lines: [1, 1], kind: "equation", label: "(1)" },
    { page: 1, lines: [2, 2], kind: "table_caption", label: "Table 1" }, { page: 1, lines: [3, 3], kind: "other" }, { page: 1, lines: [4, 4], kind: "paragraph" },
  ]);
  const caption = html("table_caption", "Table 1: Something else entirely written by the converter.", { label: "Table 1" });
  const table = html("table", "a\t1", { attrs: { type: "table", schemaVersion: 1, rows: [[{ text: "a", header: true, rowSpan: 1, colSpan: 1 }, { text: "1", latex: "1", header: false, rowSpan: 1, colSpan: 1 }]], captionId: caption.id } });
  const layer = htmlLayer([
    html("paragraph", sentence(0, 10)), html("paragraph", "A long paragraph that the PDF never prints because the converter invented it entirely."),
    html("equation", "x=y", { label: "(1)", latex: "x=y" }), table, caption,
  ], [{ from: caption.id, to: table.id, kind: "caption_of" }]);
  const build = buildV2({ pages, pdf, html: layer });
  assert.equal(build.mode, "pdf_fallback");
  assert.ok((build.quality.textCoverage ?? 1) < TEXT_COVERAGE_MIN);
  assert.ok(build.quality.warnings.includes("low_text_coverage"));
  assertValid(pages, build);
  const pdfKinds = build.elements.filter((element) => element.source === "pdf").map((element) => element.kind);
  assert.deepEqual(pdfKinds, ["paragraph", "equation", "table_caption", "other", "paragraph"]);
  const attached = build.elements.filter((element) => element.source === "html");
  assert.deepEqual(attached.map((element) => [element.kind, element.location.status, element.pdfSpans.length, element.boxes.length]), [["equation", "unlocated", 0, 0], ["table", "unlocated", 0, 0]]);
  assert.equal(attached[0].latex, "x=y");
  const tableOut = attached[1];
  assert.ok(tableOut.attrs?.type === "table");
  assert.equal(tableOut.attrs.rows[0][1].latex, "1");
  // The table's caption is now the doc-v1 caption with the same label.
  const pdfCaption = build.elements.find((element) => element.kind === "table_caption");
  assert.equal(tableOut.attrs.captionId, pdfCaption?.id);
  assert.deepEqual(build.relations, [{ from: pdfCaption?.id, to: tableOut.id, kind: "caption_of" }]);
  // Attached after the last located flow element (the first paragraph).
  assert.equal(build.elements[1].kind, "equation");
});

test("limits fail with a typed error", () => {
  const pages = [page(1, [sentence(0, 10)])];
  const elements = htmlLayer([html("paragraph", "a"), html("paragraph", "b")]).elements;
  assert.throws(() => alignHtmlToPdf({ pages, pdfElements: [], htmlElements: elements }, { maxElements: 1 }), AlignmentLimitError);
  assert.throws(() => buildPdfStream([{ text: "abcdef" }], 3), AlignmentLimitError);
});

// ---------------------------------------------------------------------------------------------------------------
// Committed CC BY fixtures: T0055 HTML excerpts against the committed page text and doc-v1 elements
// ---------------------------------------------------------------------------------------------------------------

type PageFixture = { pages: Array<{ page: number; view: [number, number, number, number]; text: string }> };
type ElementFixture = { elements: Array<[ElementKind, number, number, number, number[], string?]> };
const FIXTURES = ["2609.00505v1", "2609.00536v1", "2609.00558v1", "2609.00622v1", "2609.00693v1"] as const;
const readFixture = <T,>(path: string): T => JSON.parse(readFileSync(new URL(`../fixtures/research/${path}`, import.meta.url), "utf8")) as T;

/** The committed page text as layer pages: one synthetic line (and item) per `\n`-separated run, 12 pt apart. */
function fixturePages(key: string): PdfLayerPage[] {
  return readFixture<PageFixture>(`benchmark/pages/${key}.json`).pages.map((fixture) => {
    const text = toStoredPageText(fixture.text);
    const lines: PdfLine[] = [];
    let start = 0;
    for (const part of text.split("\n")) {
      const lead = part.length - part.trimStart().length;
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        const y = 760 - lines.length * 12;
        const box = { start: start + lead, end: start + lead + trimmed.length, x0: 50, y0: y, x1: 50 + Math.min(500, trimmed.length * 4), y1: y + 10 };
        lines.push({ ...box, fontSize: 10, maxFontSize: 10, baseline: y + 2, rotated: false, items: [box] });
      }
      start += part.length + 1;
    }
    return { page: fixture.page, viewBox: fixture.view, rotation: 0, text, lineBoxes: lines.map((line) => [line.start, line.end, line.x0, line.y0, line.x1, line.y1]), lines };
  });
}

function fixtureStructure(key: string, pages: readonly PdfLayerPage[]): PdfStructure {
  const fixture = readFixture<ElementFixture>(`doc-v1-elements/${key}.json`);
  const elements = fixture.elements.map(([kind, pageNumber, start, end, path, label], ordinal): DocumentElement => {
    const layer = pages[pageNumber - 1];
    const lines = layer.lines.filter((line) => line.end > start && line.start < end);
    const element: DocumentElement = {
      id: elementIdFor(ordinal), ordinal, kind, sectionPath: path.map(elementIdFor), text: layer.text.slice(start, end), pdfSpans: [{ page: pageNumber, start, end }],
      boxes: lines.length > 0 ? [{ page: pageNumber, x0: Math.min(...lines.map((line) => line.x0)), y0: Math.min(...lines.map((line) => line.y0)), x1: Math.max(...lines.map((line) => line.x1)), y1: Math.max(...lines.map((line) => line.y1)) }] : [],
      location: { status: "exact", confidence: 1 }, source: "pdf",
    };
    if (label) element.label = label;
    return element;
  });
  return { elements, warnings: [], stats: {} };
}

const fixtureBuilds = new Map(FIXTURES.map((key) => {
  const pages = fixturePages(key);
  const pdf = fixtureStructure(key, pages);
  const layer = buildHtmlLayer(readFileSync(new URL(`../fixtures/research/html/${key}.html`, import.meta.url), "utf8"));
  return [key, { pages, pdf, layer, build: buildV2({ pages, pdf, html: layer }) }];
}));
const fixtureBuild = (key: (typeof FIXTURES)[number]) => {
  const entry = fixtureBuilds.get(key);
  assert.ok(entry);
  return entry;
};

test("fixtures: valid combined content, aligned mode, high text coverage, no aligned element below 0.9", () => {
  for (const key of FIXTURES) {
    const { pages, build, layer } = fixtureBuild(key);
    assertValid(pages, build);
    assert.equal(build.mode, "aligned", key);
    assert.ok((build.quality.textCoverage ?? 0) >= 0.95, `${key} coverage ${build.quality.textCoverage}`);
    assert.equal(build.elements.filter((element) => element.source !== "pdf").length, layer.elements.length, `${key}: every HTML element is kept`);
  }
});

test("fixtures: deterministic output (same inputs, identical builds)", () => {
  for (const key of FIXTURES) {
    const { pages, pdf, layer, build } = fixtureBuild(key);
    const again = buildV2({ pages, pdf, html: buildHtmlLayer(readFileSync(new URL(`../fixtures/research/html/${key}.html`, import.meta.url), "utf8")) });
    assert.deepEqual(again, build);
    assert.equal(JSON.stringify(again), JSON.stringify(buildV2({ pages, pdf, html: layer })));
  }
});

test("fixtures: exact-method spans hold the HTML text; every span lies inside its page text", () => {
  for (const key of FIXTURES) {
    const { pages, build, layer } = fixtureBuild(key);
    build.alignments.forEach((alignment, index) => {
      for (const span of alignment.pdfSpans) assert.ok(span.end <= pages[span.page - 1].text.length && span.start < span.end);
      if (alignment.method !== "exact" && alignment.method !== "exact_global") return;
      const needle = normalizeForAlignment(alignmentText(layer.elements[index]));
      assert.ok(normalizeForAlignment(spanText(pages, alignment)).includes(needle), `${key} ${layer.elements[index].id}`);
    });
  }
});

test("fixtures: 2609.00622v1 equations (1) and (2) sit on their doc-v1 label blocks; Figure 1's caption keeps the PDF tag", () => {
  const { pages, build, layer } = fixtureBuild("2609.00622v1");
  for (const label of ["(1)", "(2)"]) {
    const index = layer.elements.findIndex((element) => element.kind === "equation" && element.label === label);
    const alignment = build.alignments[index];
    assert.equal(alignment.status, "approximate", label);
    assert.ok(alignment.method === "equation_label" || alignment.method === "equation_label_text", `${label} ${alignment.method}`);
    assert.ok(spanText(pages, alignment).replace(/\s+/g, "").includes(label), label);
  }
  const caption = build.alignments[layer.elements.findIndex((element) => element.kind === "figure_caption")];
  assert.equal(caption.status, "aligned");
  assert.ok(spanText(pages, caption).startsWith("FIG. 1."), spanText(pages, caption).slice(0, 20));
});

test("fixtures: 2609.00505v1 Table 6 is located by its cell text and keeps all its cells", () => {
  const { build, layer } = fixtureBuild("2609.00505v1");
  const index = layer.elements.findIndex((element) => element.kind === "table" && element.htmlRef === "S4.T6.3.1");
  assert.ok(index >= 0);
  assert.deepEqual([build.alignments[index].status, build.alignments[index].method], ["approximate", "table_text"]);
  const out = build.elements.find((element) => element.htmlRef === "S4.T6.3.1");
  assert.ok(out?.attrs?.type === "table");
  assert.equal(out.attrs.rows.flat().length, 58);
  assert.equal(out.source, "aligned");
});
