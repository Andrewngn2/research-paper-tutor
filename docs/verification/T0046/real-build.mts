/**
 * T0046 real-build check for a DISPOSABLE local database only (connection from the PG* environment variables).
 * For each PDF it runs the shipped builder, stores the build with insert_document_build exactly as the step sends it
 * (as service_role, in one call), reads the stored pages and elements back, and checks in JavaScript that every
 * element's text is its span of the stored page text, that text_sha256 is the SHA-256 of the stored UTF-8 text, and
 * that a second call returns the same build with created = false. The rows are deleted afterward.
 *
 *   node docs/verification/T0046/real-build.mts fixtures/papers/sample-paper.pdf [more.pdf ...]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { extractPdfLayer } from "../../../src/lib/document/pdf-layer.ts";
import { PDF_BUILDER_VERSION, buildPdfStructure } from "../../../src/lib/document/pdf-structure.ts";
import { DocumentContentSchema } from "../../../src/lib/research/contracts.ts";

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const psql = (sql: string) => execFileSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const literal = (value: unknown) => {
  const json = JSON.stringify(value);
  if (json.includes("$t46$")) throw new Error("JSON contains the dollar-quote tag.");
  return `$t46$${json}$t46$::jsonb`;
};

type StoredPage = { page_number: number; text: string; text_sha256: string };
type StoredElement = { id: string; text: string; pdf_spans: Array<{ page: number; start: number; end: number }> };

for (const [index, file] of process.argv.slice(2).entries()) {
  const bytes = new Uint8Array(readFileSync(file));
  const pdfSha = sha256(bytes);
  const layer = await extractPdfLayer(bytes);
  const structure = buildPdfStructure(layer.pages);
  const pages = layer.pages.map(({ page, viewBox, rotation, text, lineBoxes }) => ({ page, viewBox, rotation, text, lineBoxes }));
  DocumentContentSchema.parse({ pages, elements: structure.elements, relations: [] });
  const quality = { pageCount: pages.length, warnings: structure.warnings, stats: structure.stats };
  const arxivId = `2611.${String(46100 + index)}`;
  const call = `select build_id || ' ' || created from public.insert_document_build(
    (select id from public.paper_versions where title = 'T0046 real build ${index}'),
    (select sf.id from public.source_files sf join public.paper_versions pv on pv.id = sf.paper_version_id where pv.title = 'T0046 real build ${index}'),
    '${PDF_BUILDER_VERSION}', '${layer.extractorVersion}', ${literal(quality)}, ${literal(pages)}, ${literal(structure.elements)}, '[]');`;
  const started = performance.now();
  const output = psql(`set role service_role;
select id from public.get_or_create_paper_version('${arxivId}', 1, 'T0046 real build ${index}', '["A"]', '', '{}', null, null, '{}') \\gset
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  values (:'id', 'pdf', '${pdfSha}', ${bytes.byteLength}, 'sha256/${pdfSha.slice(0, 2)}/${pdfSha}.pdf', 'https://export.arxiv.org/pdf/${arxivId}v1');
${call}
${call}
select json_build_object(
  'pages', (select json_agg(json_build_object('page_number', p.page_number, 'text', p.text, 'text_sha256', p.text_sha256) order by p.page_number)
    from public.document_pages p join public.document_builds b on b.id = p.build_id where b.paper_version_id = :'id'),
  'elements', (select json_agg(json_build_object('id', e.id, 'text', e.text, 'pdf_spans', e.pdf_spans) order by e.ordinal)
    from public.document_elements e join public.document_builds b on b.id = e.build_id where b.paper_version_id = :'id'));
delete from public.document_builds where paper_version_id = :'id';
delete from public.source_files where paper_version_id = :'id';
delete from public.paper_versions where id = :'id';
delete from public.papers where arxiv_id = '${arxivId}';
`);
  const elapsed = performance.now() - started;
  const [first, second, dump] = output.trim().split("\n");
  const stored = JSON.parse(dump) as { pages: StoredPage[]; elements: StoredElement[] };
  const text = new Map(stored.pages.map((page) => [page.page_number, page.text]));
  const spansMatch = stored.elements.every((element) => element.text === element.pdf_spans.map((span) => text.get(span.page)?.slice(span.start, span.end)).join(""));
  const hashesMatch = stored.pages.every((page) => page.text_sha256 === sha256(page.text));
  const textRoundTrips = stored.pages.every((page) => page.text === layer.pages[page.page_number - 1].text);
  const sameBuild = first.split(" ")[0] === second.split(" ")[0] && first.endsWith(" true") && second.endsWith(" false");
  const fffd = layer.pages.reduce((count, page) => count + (page.text.match(/�/g)?.length ?? 0), 0);
  console.log(JSON.stringify({
    file: basename(file), pages: stored.pages.length, elements: stored.elements.length, spansMatch, hashesMatch, textRoundTrips, sameBuild,
    fffdInStoredText: fffd, payloadKB: Math.round((JSON.stringify(pages).length + JSON.stringify(structure.elements).length) / 1024), storeMs: Math.round(elapsed),
  }));
}
