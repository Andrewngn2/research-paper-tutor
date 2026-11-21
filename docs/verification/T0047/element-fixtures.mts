/**
 * Writes the compact doc-v1 element fixtures that tests/retrieval-chunker.test.mts chunks, from the six CC BY T0041
 * benchmark PDFs (downloaded separately; they are not committed). Each fixture keeps only the structure the T0046
 * builder found: per element its kind, page, span, section path (as ordinals) and label. The text is not repeated: the
 * test takes it from the committed page-text fixture (fixtures/research/benchmark/pages/), which T0046 verified equal
 * to the stored page text after toStoredPageText().
 *
 *   node docs/verification/T0047/element-fixtures.mts <scratch>/2609.00505v1.pdf [...]
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { toStoredPageText } from "../../../src/lib/anchors/page-text.ts";
import { extractPdfLayer } from "../../../src/lib/document/pdf-layer.ts";
import { PDF_BUILDER_VERSION, buildPdfStructure } from "../../../src/lib/document/pdf-structure.ts";

const OUT = new URL("../../../fixtures/research/doc-v1-elements/", import.meta.url);

type PageFixture = { arxivId: string; version: number; pdfSha256: string; pages: Array<{ page: number; text: string }> };

for (const file of process.argv.slice(2)) {
  const name = basename(file, ".pdf");
  const bytes = new Uint8Array(readFileSync(file));
  const pdfSha256 = createHash("sha256").update(bytes).digest("hex");
  const pagesFixture = JSON.parse(readFileSync(new URL(`../../../fixtures/research/benchmark/pages/${name}.json`, import.meta.url), "utf8")) as PageFixture;
  if (pagesFixture.pdfSha256 !== pdfSha256) throw new Error(`${name}: the PDF is not the benchmark PDF`);
  const layer = await extractPdfLayer(bytes);
  const { elements } = buildPdfStructure(layer.pages);
  const ordinalOf = new Map(elements.map((element) => [element.id, element.ordinal]));
  const rows = elements.map((element, index) => {
    if (element.ordinal !== index || element.pdfSpans.length !== 1) throw new Error(`${name}: unexpected element shape at ${index}`);
    const [span] = element.pdfSpans;
    const text = toStoredPageText(pagesFixture.pages[span.page - 1].text).slice(span.start, span.end);
    if (text !== element.text) throw new Error(`${name}: ${element.id} differs from the page-text fixture`);
    const row: Array<string | number | number[]> = [element.kind, span.page, span.start, span.end, element.sectionPath.map((id) => ordinalOf.get(id) ?? -1)];
    if (element.label) row.push(element.label);
    return row;
  });
  const fixture = {
    arxivId: pagesFixture.arxivId, version: pagesFixture.version, builderVersion: PDF_BUILDER_VERSION, extractorVersion: layer.extractorVersion, pdfSha256,
    attribution: `Element structure derived by the doc-v1 builder from arXiv:${pagesFixture.arxivId}v${pagesFixture.version} (CC BY 4.0; title and authors in fixtures/research/benchmark/README.md). Text: fixtures/research/benchmark/pages/${name}.json.`,
    columns: ["kind", "page", "start", "end", "sectionPathOrdinals", "label?"],
    elements: rows,
  };
  writeFileSync(new URL(`${name}.json`, OUT), `${JSON.stringify(fixture).replace(/\],\[/g, "],\n[")}\n`);
  console.log(name, elements.length);
}
