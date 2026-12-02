/**
 * T0046: the server PDF layer (page text and line boxes) on the committed CC BY sample paper and on tiny generated
 * PDFs, its parity with the page-text rule the browser viewer uses, its failure modes and its limits.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildPageText, toStoredPageText, type PdfTextContentItem } from "../src/lib/anchors/page-text.ts";
import {
  PDF_LAYER_LIMITS, PdfLayerDeadlineError, PdfLayerError, buildPageLayer, extractPdfLayer, pdfExtractorVersion,
  type PdfLayerContentItem,
} from "../src/lib/document/pdf-layer.ts";
import { ExtractorVersionSchema, LineBoxSchema } from "../src/lib/research/contracts.ts";
import { bodyLines, encryptedPdf, textPdf } from "./document-test-pdfs.mts";

const SAMPLE = new URL("../fixtures/papers/sample-paper.pdf", import.meta.url);
const sampleBytes = () => new Uint8Array(readFileSync(SAMPLE));

async function rejectsWith(promise: Promise<unknown>, code: string, reason?: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof PdfLayerError, String(error));
    assert.equal(error.code, code);
    if (reason) assert.equal(error.reason, reason);
    return true;
  });
}

test("the sample paper's layer: version, pages, valid line boxes inside the page text, in content order", async () => {
  const layer = await extractPdfLayer(sampleBytes());
  assert.equal(layer.extractorVersion, "pdfjs-6.5.438/pt-v1");
  assert.equal(await pdfExtractorVersion(), layer.extractorVersion);
  assert.ok(ExtractorVersionSchema.safeParse(layer.extractorVersion).success);
  assert.equal(layer.pages.length, 18);
  assert.equal(layer.stats.pageCount, 18);
  for (const page of layer.pages) {
    assert.deepEqual(page.viewBox, [0, 0, 612, 792]);
    assert.equal(page.rotation, 0);
    assert.ok(page.lineBoxes.length > 0, `page ${page.page} has lines`);
    let previousEnd = 0;
    for (const box of page.lineBoxes) {
      assert.ok(LineBoxSchema.safeParse(box).success, JSON.stringify(box));
      const [start, end, x0, y0, x1, y1] = box;
      assert.ok(start >= previousEnd && end <= page.text.length, "line offsets increase and stay inside the text");
      const text = page.text.slice(start, end);
      assert.equal(text, text.trim(), "line offsets exclude surrounding whitespace");
      assert.ok(text.length > 0);
      assert.ok(x0 >= -1 && x1 <= 613 && y0 >= -1 && y1 <= 793, `box inside the page: ${JSON.stringify(box)}`);
      previousEnd = end;
    }
    assert.deepEqual(page.lineBoxes, page.lines.map((line) => [line.start, line.end, line.x0, line.y0, line.x1, line.y1]));
  }
  const first = layer.pages[0];
  const title = first.lines.find((line) => first.text.slice(line.start, line.end) === "The citation advantage of linking publications");
  assert.ok(title, "the title line is one line");
  assert.deepEqual([title.fontSize, title.x0, title.y0 < 680, title.y1 > 664], [18, 200.01, true, true]);
});

test("page text equals buildPageText over the same pdf.js getTextContent() the browser text layer uses", async () => {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: sampleBytes(), verbosity: 0 });
  const document = await task.promise;
  try {
    const layer = await extractPdfLayer(sampleBytes());
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const content = await (await document.getPage(pageNumber)).getTextContent();
      const items: PdfTextContentItem[] = content.items;
      assert.equal(layer.pages[pageNumber - 1].text, toStoredPageText(buildPageText(items).text), `page ${pageNumber}`);
    }
  } finally {
    await task.destroy();
  }
});

test("the sample paper builds byte-identically twice and does not detach the caller's buffer", async () => {
  const bytes = sampleBytes();
  const first = await extractPdfLayer(bytes);
  assert.equal(bytes.byteLength, 973_474, "the input is copied, not transferred");
  const second = await extractPdfLayer(bytes);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
});

test("lines: hasEOL ends a line, a fragment on the same baseline rejoins it, a jump elsewhere starts a new one", () => {
  const item = (str: string, x: number, y: number, hasEOL: boolean, size = 10): PdfLayerContentItem => ({
    str, hasEOL, transform: [size, 0, 0, size, x, y], width: str.length * size * 0.5, height: size, fontName: "f",
  });
  const page = buildPageLayer({
    page: 1, view: [0, 0, 612, 792], rotate: 0, styles: { f: { ascent: 0.75, descent: -0.25 } },
    items: [
      item("Energy", 72, 700, false), item("E", 105, 700, false), item("2", 110, 704, true, 7), // superscript ends pdf.js's line
      item("continues", 114, 700, true), // same baseline, just right of it: rejoined
      { type: "beginMarkedContent" },
      item("", 0, 0, true), // empty item with an EOL: no line
      item("   ", 72, 688, true), // whitespace only: no line box
      item("Second line", 72, 688, false), item("far away", 300, 400, true), // no EOL, but elsewhere on the page
    ],
  });
  assert.equal(page.text, "Energy E 2\ncontinues\n\n   \nSecond line far away\n");
  assert.deepEqual(page.lines.map((line) => page.text.slice(line.start, line.end)), ["Energy E 2\ncontinues", "Second line", "far away"]);
  const [first] = page.lines;
  assert.deepEqual([first.x0, first.y0, first.x1, first.y1, first.fontSize, first.maxFontSize], [72, 697.5, 159, 709.25, 10, 10]);
  assert.deepEqual(page.lineBoxes[0], [0, 20, 72, 697.5, 159, 709.25]);
});

test("stored page text replaces U+0000 and unpaired surrogates one unit for one, so offsets are unchanged", () => {
  const raw = "a\u0000b𝑡c\uD800d\uDC00e";
  const stored = toStoredPageText(raw);
  assert.equal(stored, "a�b𝑡c�d�e");
  assert.equal(stored.length, raw.length);
  const page = buildPageLayer({
    page: 1, view: [0, 0, 612, 792], rotate: 0,
    items: [{ str: "x\u0000y", hasEOL: true, transform: [10, 0, 0, 10, 72, 700], width: 15, height: 10 }],
  });
  assert.equal(page.text, "x�y\n");
  assert.deepEqual(page.lineBoxes.map(([start, end]) => [start, end]), [[0, 3]]);
});

test("page rotation is normalized and rotated text is marked; boxes stay in unrotated user space", () => {
  const page = buildPageLayer({
    page: 2, view: [0, 0, 612, 792], rotate: -90,
    items: [{ str: "arXiv:2601.00001v1", hasEOL: true, transform: [0, 20, -20, 0, 40, 200], width: 180, height: 20 }],
  });
  assert.equal(page.rotation, 270);
  const [line] = page.lines;
  assert.equal(line.rotated, true);
  assert.ok(line.x1 <= 40 + 20 * 0.2 + 0.01 && line.y0 >= 200 - 0.01 && line.y1 <= 380.01, JSON.stringify(line));
});

test("generated PDFs: text, a rotated page, and the controls that parse without fetching anything", async () => {
  const layer = await extractPdfLayer(textPdf([bodyLines(["Hello world (1)", "Second line"])], { rotate: 90 }));
  assert.equal(layer.pages[0].text, "Hello world (1)\nSecond line ");
  assert.equal(layer.pages[0].rotation, 90);
  assert.deepEqual(layer.pages[0].lineBoxes.map(([start, end]) => layer.pages[0].text.slice(start, end)), ["Hello world (1)", "Second line"]);
});

test("malformed input fails cleanly as PDF_UNPARSEABLE, and a PDF without text as NO_TEXT", async () => {
  const sample = sampleBytes();
  await rejectsWith(extractPdfLayer(new TextEncoder().encode("this is not a PDF at all")), "PDF_UNPARSEABLE", "InvalidPDFException");
  await rejectsWith(extractPdfLayer(new Uint8Array(0)), "PDF_UNPARSEABLE", "empty");
  await rejectsWith(extractPdfLayer(sample.slice(0, 2_000)), "PDF_UNPARSEABLE");
  await rejectsWith(extractPdfLayer(textPdf([bodyLines(["x"])]).slice(0, 120)), "PDF_UNPARSEABLE");
  await rejectsWith(extractPdfLayer(encryptedPdf()), "PDF_UNPARSEABLE", "PasswordException");
  await rejectsWith(extractPdfLayer(textPdf([[], []])), "NO_TEXT", "no_text");
  const html = new TextEncoder().encode("<!DOCTYPE html><html><body>%PDF-1.7</body></html>");
  await rejectsWith(extractPdfLayer(html), "PDF_UNPARSEABLE");
});

test("§5.4 limits: bytes, pages, page-text characters, per-page time and the total budget", async () => {
  assert.deepEqual({ ...PDF_LAYER_LIMITS }, { maxBytes: 52_428_800, maxPages: 300, maxPageTextChars: 2_000_000, pageTimeoutMs: 5_000, totalBudgetMs: 120_000 });
  const twoPages = textPdf([bodyLines(["Page one text"]), bodyLines(["Page two text"])]);
  await rejectsWith(extractPdfLayer(twoPages, { limits: { maxBytes: twoPages.byteLength - 1 } }), "LIMIT_EXCEEDED", "pdf_bytes");
  await rejectsWith(extractPdfLayer(twoPages, { limits: { maxPages: 1 } }), "LIMIT_EXCEEDED", "pages");
  await rejectsWith(extractPdfLayer(twoPages, { limits: { maxPageTextChars: 20 } }), "LIMIT_EXCEEDED", "page_text_chars");
  assert.equal((await extractPdfLayer(twoPages, { limits: { maxPages: 2, maxPageTextChars: 28 } })).pages.length, 2, "limits are inclusive");
  // Opening the sample or reading any of its pages takes longer than 1 ms.
  await rejectsWith(extractPdfLayer(sampleBytes(), { limits: { pageTimeoutMs: 1 } }), "LIMIT_EXCEEDED");
  await rejectsWith(extractPdfLayer(twoPages, { limits: { totalBudgetMs: 0 } }), "LIMIT_EXCEEDED");
});

test("the caller's own deadline is not the PDF's fault: it throws PdfLayerDeadlineError, not LIMIT_EXCEEDED", async () => {
  await assert.rejects(extractPdfLayer(sampleBytes(), { deadline: Date.now() - 1 }), PdfLayerDeadlineError);
  let clock = 0;
  const now = () => clock;
  const advancing = extractPdfLayer(textPdf([bodyLines(["a"]), bodyLines(["b"])]), { now: () => { clock += 70_000; return now(); } });
  await rejectsWith(advancing, "LIMIT_EXCEEDED", "build_timeout");
});

test("pdfjs-dist has no eval path: no isEvalSupported option and no eval/new Function in its legacy builds (F051)", () => {
  for (const file of ["pdf.mjs", "pdf.worker.mjs", "pdf.renderer.mjs"]) {
    const source = readFileSync(new URL(`../node_modules/pdfjs-dist/legacy/build/${file}`, import.meta.url), "utf8");
    assert.equal(/\bisEvalSupported\b/.test(source), false, `${file} has no isEvalSupported option`);
    assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(source), false, `${file} has no eval or new Function`);
    // The one Function(...) call in each is core-js's globalThis fallback.
    assert.deepEqual(source.match(/[^\w.]Function\s*\([^)]*\)/g)?.map((call) => call.slice(1)), ["Function('return this')"]);
  }
});
