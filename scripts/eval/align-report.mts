/**
 * T0056 alignment report: runs the shipped PDF layer, doc-v1 structure, LaTeXML HTML layer and build-v2 combiner on
 * locally cached benchmark papers and prints each paper's build quality. No network, no database, no Gemini.
 *
 *   node scripts/eval/align-report.mts                         # .eval-cache/t0056/{pdfs,html}/<key>.{pdf,html}
 *   node scripts/eval/align-report.mts --dir <folder>          # <folder>/pdfs/<key>.pdf and <folder>/html/<key>.html
 *   node scripts/eval/align-report.mts --papers 2609.00622v1 --samples 2609.00622v1
 *
 * Each PDF's SHA-256 is checked against the benchmark README. Every build is run twice and compared byte for byte
 * (determinism), validated with `DocumentContentSchema`, and checked for `aligned` elements below 0.9. `--samples`
 * writes the hand-check sheet (HTML text next to the PDF page text at each span) to `<dir>/samples-<key>.txt`.
 * `--json` writes all per-paper results to `<dir>/report.json`.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { extractPdfLayer, type PdfLayerPage } from "../../src/lib/document/pdf-layer.ts";
import { buildPdfStructure } from "../../src/lib/document/pdf-structure.ts";
import { buildHtmlLayer } from "../../src/lib/document/html-layer.ts";
import { ALIGNER_VERSION } from "../../src/lib/document/align.ts";
import { buildV2, type BuildV2 } from "../../src/lib/document/build-v2.ts";
import { DocumentContentSchema, type DocumentElement } from "../../src/lib/research/contracts.ts";
import { CACHE_DIR, UsageError, parseArgs, runMain, sha256Hex } from "./lib/common.ts";
import { loadCorpus } from "./lib/corpus.ts";

const flat = (text: string) => text.replace(/\s+/g, " ").trim();
const clip = (text: string, length = 220) => (text.length > length ? `${text.slice(0, length)}…` : text);

function spanText(pages: readonly PdfLayerPage[], element: DocumentElement): string {
  return element.pdfSpans.map((span) => `[p${span.page} ${span.start}–${span.end}] ${flat(pages[span.page - 1].text.slice(span.start, span.end))}`).join(" ‖ ");
}

/** Pairs of located text elements (not equations, figures or tables) whose spans share a character. */
function overlappingTextSpans(elements: readonly DocumentElement[]): number {
  const spans = elements.filter((element) => element.location.status !== "unlocated" && !["equation", "figure", "table"].includes(element.kind))
    .flatMap((element) => element.pdfSpans.map((span) => ({ ...span, id: element.id })))
    .sort((left, right) => left.page - right.page || left.start - right.start);
  let pairs = 0;
  spans.forEach((span, index) => {
    for (let next = index + 1; next < spans.length && spans[next].page === span.page && spans[next].start < span.end; next += 1) if (spans[next].id !== span.id) pairs += 1;
  });
  return pairs;
}

function sampleSheet(key: string, pages: readonly PdfLayerPage[], build: BuildV2): string {
  const lines: string[] = [`# ${key} hand-check sheet (${ALIGNER_VERSION}); HTML text, then the PDF page text at the element's spans`, ""];
  const pick = (kinds: readonly string[], count: number) => {
    const candidates = build.elements.filter((element) => kinds.includes(element.kind) && element.source === "aligned");
    const step = Math.max(1, Math.floor(candidates.length / count));
    return candidates.filter((_, index) => index % step === 0).slice(0, count);
  };
  const sections: Array<[string, DocumentElement[]]> = [
    ["Paragraphs", pick(["paragraph", "abstract", "list_item", "theorem_like"], 12)],
    ["Equations", pick(["equation"], 6)],
    ["Captions", pick(["figure_caption", "table_caption"], 6)],
    ["Figures and tables", pick(["figure", "table"], 4)],
  ];
  for (const [title, elements] of sections) {
    lines.push(`## ${title}`, "");
    for (const element of elements) {
      lines.push(`${element.id} ${element.kind}${element.label ? ` ${element.label}` : ""} ${element.location.status} ${element.location.confidence}`);
      lines.push(`  HTML: ${clip(flat(element.latex ?? element.text))}`);
      lines.push(`  PDF:  ${clip(spanText(pages, element), 400)}`);
      if (element.boxes.length > 0) lines.push(`  box:  ${element.boxes.map((box) => `p${box.page} [${box.x0}, ${box.y0}, ${box.x1}, ${box.y1}]`).join(" ")}`);
      lines.push("");
    }
  }
  const unlocated = build.elements.filter((element) => element.source === "html" && element.kind !== "reference_entry").slice(0, 15);
  lines.push("## Unlocated (first 15, references aside)", "");
  for (const element of unlocated) lines.push(`${element.id} ${element.kind} ${clip(flat(element.text), 160)}`);
  return `${lines.join("\n")}\n`;
}

await runMain(async () => {
  const args = parseArgs(process.argv.slice(2), { dir: "value", papers: "value", samples: "value", json: "flag", help: "flag" });
  if (args.flags.has("help")) {
    console.log("usage: align-report.mts [--dir <folder>] [--papers <key,key>] [--samples <key,key>] [--json]");
    return 0;
  }
  const dir = (args.values.get("dir") ?? `${CACHE_DIR}t0056`).replace(/\/$/, "");
  const corpus = loadCorpus();
  const wanted = args.values.get("papers")?.split(",").map((key) => key.trim()) ?? corpus.map((paper) => paper.key);
  const samples = new Set(args.values.get("samples")?.split(",").map((key) => key.trim()) ?? []);
  const unknown = [...wanted, ...samples].filter((key) => !corpus.some((paper) => paper.key === key));
  if (unknown.length > 0) throw new UsageError(`Unknown papers: ${unknown.join(", ")}.`);

  const rows: Array<Record<string, unknown>> = [];
  for (const paper of corpus.filter((candidate) => wanted.includes(candidate.key))) {
    const pdfPath = `${dir}/pdfs/${paper.key}.pdf`;
    const htmlPath = `${dir}/html/${paper.key}.html`;
    if (!existsSync(pdfPath) || !existsSync(htmlPath)) {
      rows.push({ paper: paper.key, skipped: "no cached PDF or HTML" });
      continue;
    }
    const bytes = new Uint8Array(readFileSync(pdfPath));
    if (sha256Hex(bytes) !== paper.pdfSha256) throw new Error(`${paper.key}: PDF SHA-256 differs from the benchmark README.`);
    const layer = await extractPdfLayer(bytes);
    const structure = buildPdfStructure(layer.pages);
    const htmlLayer = buildHtmlLayer(readFileSync(htmlPath, "utf8"));
    const started = performance.now();
    const build = buildV2({ pages: layer.pages, pdf: structure, html: htmlLayer });
    const alignMs = Math.round(performance.now() - started);
    const again = buildV2({ pages: layer.pages, pdf: structure, html: htmlLayer });
    const deterministic = JSON.stringify(build) === JSON.stringify(again);
    const pages = layer.pages.map((page) => ({ page: page.page, viewBox: page.viewBox, rotation: page.rotation, text: page.text, lineBoxes: page.lineBoxes }));
    const valid = DocumentContentSchema.safeParse({ pages, elements: build.elements, relations: build.relations });
    const alignedBelow = build.elements.filter((element) => element.location.status === "aligned" && element.location.confidence < 0.9).length;
    const boxesBelowApproximate = build.elements.filter((element) => element.location.status === "unlocated" && element.boxes.length > 0).length;
    const overlapping = overlappingTextSpans(build.elements);
    const { quality } = build;
    const stats = quality.stats ?? {};
    rows.push({
      paper: paper.key, pages: layer.pages.length, mode: build.mode,
      textCoverage: quality.textCoverage ?? null, alignedParagraphs: quality.alignedParagraphs ?? null,
      locatedEquations: quality.locatedEquations ?? null, locatedCaptions: quality.locatedCaptions ?? null,
      htmlElements: stats.htmlElements, aligned: stats.aligned, approximate: stats.approximate, unlocated: stats.unlocated,
      paragraphs: `${stats.paragraphsAligned}+${stats.paragraphsApproximate}/${stats.paragraphs}`,
      equations: `${stats.equationsLocated}/${stats.equations} (label ${stats.equationsByLabel}, text ${stats.equationsByText}, gap ${stats.equationsByGap})`,
      captions: `${stats.captionsLocated}/${stats.captions}`, tables: `${stats.tablesLocated}/${stats.tables}`, figures: `${stats.figuresLocated}/${stats.figures}`,
      references: `${stats.referencesLocated}/${stats.references}`, outOfOrder: stats.outOfOrder, pdfOnlyElements: stats.pdfOnlyElements,
      elements: build.elements.length, relations: build.relations.length, streamChars: stats.streamChars, buildSha256: sha256Hex(JSON.stringify(build)), deterministic, schemaValid: valid.success,
      schemaIssues: valid.success ? 0 : valid.error.issues.length, alignedBelow09: alignedBelow, unlocatedWithBoxes: boxesBelowApproximate, overlappingTextSpans: overlapping, alignMs,
    });
    if (!valid.success) console.error(paper.key, JSON.stringify(valid.error.issues.slice(0, 5)));
    if (samples.has(paper.key)) writeFileSync(`${dir}/samples-${paper.key}.txt`, sampleSheet(paper.key, layer.pages, build));
  }
  for (const row of rows) console.log(JSON.stringify(row));
  if (args.flags.has("json")) writeFileSync(`${dir}/report.json`, `${JSON.stringify(rows, null, 1)}\n`);
  const failed = rows.filter((row) => row.deterministic === false || row.schemaValid === false || (typeof row.alignedBelow09 === "number" && row.alignedBelow09 > 0));
  return failed.length > 0 ? 1 : 0;
});
