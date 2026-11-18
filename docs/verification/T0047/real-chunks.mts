/**
 * T0047 real-chunk check for a DISPOSABLE local database only (connection from the PG* environment variables). For
 * each PDF it stores the shipped doc-v1 build with insert_document_build, reads the stored elements back, chunks them
 * with the shipped chunker exactly as the chunk step does, stores the set with insert_chunk_set (as service_role, in
 * one call; twice, to check created = false), reads the chunks and provenance back and checks in JavaScript that every
 * piece is the verbatim slice of its stored element and of its stored chunk. It then runs the §6.4 full-text queries
 * on both vectors, scoped to the set. The rows are deleted afterward.
 *
 *   node docs/verification/T0047/real-chunks.mts <scratch>/2609.00622v1.pdf [more.pdf ...]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { extractPdfLayer } from "../../../src/lib/document/pdf-layer.ts";
import { PDF_BUILDER_VERSION, buildPdfStructure } from "../../../src/lib/document/pdf-structure.ts";
import { CHUNKER_VERSION, checkChunkSet, chunkDocument, type ChunkerElement } from "../../../src/lib/retrieval/chunker.ts";

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const psql = (sql: string) => execFileSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const literal = (value: unknown) => {
  const json = JSON.stringify(value);
  if (json.includes("$t47$")) throw new Error("JSON contains the dollar-quote tag.");
  return `$t47$${json}$t47$::jsonb`;
};
const text = (value: string) => `$t47$${value}$t47$`;

/** Titles from the arXiv metadata (CC0), as the chunk step reads them from paper_versions. */
const TITLES: Record<string, string> = {
  "2609.00505v1": "ViTAL-X: Video-Text Alignment with Cross-Modal Temporal Edits",
  "2609.00512v1": "Optical-Phonon-Enabled Large Lattice Thermal Conductivity Anisotropy in Hexagonal Perovskites CsBX₃ (B = Mg, Cd; X = Cl, Br, I)",
  "2609.00536v1": "Anytime-Valid Distribution Shift Detection via Predictive Rank Martingales",
  "2609.00558v1": "Iso-μ/T holographic entropy and its attractor for a strongly coupled quantum fluid",
  "2609.00622v1": "Feedback-Enhanced Quantum Metrology and Clock Precision under Thermodynamic Uncertainty",
  "2609.00693v1": "The Stellar Populations of Two Quiescent Low Surface Brightness Dwarf Galaxies in Low Density Environments",
};
/** Per paper: a conceptual query (english) and an exact-token query (simple), as T0049 will send them. */
const QUERIES: Record<string, [string, string]> = {
  "2609.00505v1": ["temporal blindness of video models", "XTE-Bench"],
  "2609.00512v1": ["thermal conductivity anisotropy", "CsMgCl"],
  "2609.00536v1": ["false alarm guarantee", "CIFAR-10-C"],
  "2609.00558v1": ["holographic entropy attractor", "Iso-μ/T"],
  "2609.00622v1": ["thermodynamic uncertainty relation", "Fano factor"],
  "2609.00693v1": ["globular clusters velocity", "KCWI"],
};

type StoredElement = { id: string; ordinal: number; kind: ChunkerElement["kind"]; section_path: string[]; text: string };
type StoredChunk = { id: string; level: string; ordinal: number; kind: string; text: string; parent: string | null; pieces: Array<{ element_id: string; char_start: number; char_end: number; element_start: number; element_end: number }> };

for (const [index, file] of process.argv.slice(2).entries()) {
  const name = basename(file, ".pdf");
  const title = TITLES[name] ?? name;
  const bytes = new Uint8Array(readFileSync(file));
  const pdfSha = sha256(bytes);
  const layer = await extractPdfLayer(bytes);
  const structure = buildPdfStructure(layer.pages);
  const pages = layer.pages.map(({ page, viewBox, rotation, text: pageText, lineBoxes }) => ({ page, viewBox, rotation, text: pageText, lineBoxes }));
  const quality = { pageCount: pages.length, warnings: structure.warnings, stats: structure.stats };
  const arxivId = `2611.${String(47100 + index)}`;
  const marker = `T0047 real chunks ${index}`;
  const version = `(select id from public.paper_versions where title = ${text(marker)})`;
  const build = `(select b.id from public.document_builds b where b.paper_version_id = ${version})`;
  const stored = JSON.parse(psql(`set role service_role;
select id from public.get_or_create_paper_version('${arxivId}', 1, ${text(marker)}, '["A"]', '', '{}', null, null, '{}') \\gset
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  values (:'id', 'pdf', '${pdfSha}', ${bytes.byteLength}, 'sha256/${pdfSha.slice(0, 2)}/${pdfSha}.pdf', 'https://export.arxiv.org/pdf/${arxivId}v1');
select build_id from public.insert_document_build(:'id', (select sf.id from public.source_files sf where sf.paper_version_id = :'id'),
  '${PDF_BUILDER_VERSION}', '${layer.extractorVersion}', ${literal(quality)}, ${literal(pages)}, ${literal(structure.elements)}, '[]') \\gset
select coalesce(json_agg(json_build_object('id', e.id, 'ordinal', e.ordinal, 'kind', e.kind, 'section_path', e.section_path, 'text', e.text) order by e.ordinal), '[]')
  from public.document_elements e where e.build_id = :'build_id';
`).trim()) as StoredElement[];
  const elements: ChunkerElement[] = stored.map((row) => ({ id: row.id, ordinal: row.ordinal, kind: row.kind, sectionPath: row.section_path, text: row.text }));
  const set = chunkDocument({ title, elements });
  const problems = checkChunkSet(set, elements);
  const call = `select chunk_set_id || ' ' || created || ' ' || chunk_count from public.insert_chunk_set(${build}, '${CHUNKER_VERSION}', ${literal(set.stats)}, ${literal([...set.parents, ...set.children])});`;
  const started = performance.now();
  const first = psql(`set role service_role;\n${call}`).trim();
  const storeMs = performance.now() - started;
  const second = psql(`set role service_role;\n${call}`).trim();
  const dump = JSON.parse(psql(`set role service_role;
select coalesce(json_agg(json_build_object('id', c.id, 'level', c.level, 'ordinal', c.ordinal, 'kind', c.kind, 'text', c.text, 'parent', c.parent_chunk_id,
  'pieces', (select json_agg(json_build_object('element_id', ce.element_id, 'char_start', ce.char_start, 'char_end', ce.char_end,
    'element_start', ce.element_start, 'element_end', ce.element_end) order by ce.char_start) from public.chunk_elements ce where ce.chunk_id = c.id))
  order by c.level, c.ordinal), '[]')
from public.chunks c join public.chunk_sets s on s.id = c.chunk_set_id where s.build_id = ${build};`).trim()) as StoredChunk[];
  const elementText = new Map(elements.map((element) => [element.id, element.text]));
  const exact = dump.every((chunk) => chunk.pieces.length > 0 && chunk.pieces.every((piece) =>
    chunk.text.slice(piece.char_start, piece.char_end) === elementText.get(piece.element_id)?.slice(piece.element_start, piece.element_end)));
  const sameAsChunker = JSON.stringify(dump.filter((chunk) => chunk.level === "child").map((chunk) => chunk.text)) === JSON.stringify(set.children.map((chunk) => chunk.text));
  const [conceptual, exactToken] = QUERIES[name] ?? ["method", "Table 1"];
  const search = (config: "english" | "simple", column: "fts" | "fts_simple", query: string) => psql(`set role service_role;
select count(*) || '|' || coalesce(string_agg(kind || ':' || left(regexp_replace(text, '\\s+', ' ', 'g'), 60), ' || ') filter (where rank <= 2), '')
from (select c.kind, c.text, row_number() over (order by ts_rank_cd(c.${column}, q, 32) desc, c.ordinal) as rank
  from public.chunks c join public.chunk_sets s on s.id = c.chunk_set_id, websearch_to_tsquery('${config}', ${text(query)}) q
  where s.build_id = ${build} and c.level = 'child' and c.kind <> 'reference' and c.${column} @@ q) hits;`).trim();
  const english = `${conceptual} → ${search("english", "fts", conceptual)}`;
  const simple = `${exactToken} → ${search("simple", "fts_simple", exactToken)}`;
  const plan = JSON.parse(psql(`set role service_role;
explain (analyze, format json) select c.id from public.chunks c join public.chunk_sets s on s.id = c.chunk_set_id, websearch_to_tsquery('english', ${text(conceptual)}) q
  where s.build_id = ${build} and c.level = 'child' and c.kind <> 'reference' and c.fts @@ q order by ts_rank_cd(c.fts, q, 32) desc limit 30;`).trim()) as Array<{ "Execution Time": number }>;
  psql(`set role service_role;
delete from public.chunk_sets where build_id = ${build};
delete from public.document_builds where paper_version_id = ${version};
delete from public.source_files where paper_version_id = ${version};
delete from public.paper_versions where title = ${text(marker)};
delete from public.papers where arxiv_id = '${arxivId}';`);
  console.log(JSON.stringify({
    file: name, elements: elements.length, children: set.children.length, parents: set.parents.length, retrievable: set.stats["retrievableChildren"],
    problems: problems.length, firstCall: first.split(" ").slice(1).join(" "), secondCall: second.split(" ").slice(1).join(" "),
    sameSet: first.split(" ")[0] === second.split(" ")[0], storedChunks: dump.length, exact, sameAsChunker, storeMs: Math.round(storeMs),
    payloadKB: Math.round(JSON.stringify([...set.parents, ...set.children]).length / 1024),
    english, simple,
    ftsQueryMs: plan[0]?.["Execution Time"],
  }));
}
