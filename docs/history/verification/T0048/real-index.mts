/**
 * T0048 real-size index check for a DISPOSABLE local database only (connection from the PG* environment variables).
 * For each PDF it stores the shipped doc-v1 build and chunk-v1 set (as T0047's real-chunks.mts does), then runs the
 * index functions as the embed, validate and publish steps call them: ensure_index_version, then batches of 50 from
 * list_missing_chunk_embeddings stored with insert_chunk_embeddings, validate_index_version and
 * publish_index_version. The vectors are DETERMINISTIC FAKES (unit vectors from a hash), not Gemini output: no model
 * is called. It reports counts, the batch payload size and the time of each SQL call. The rows are deleted afterward.
 *
 *   node docs/verification/T0048/real-index.mts fixtures/papers/sample-paper.pdf [more.pdf ...]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { extractPdfLayer } from "../../../src/lib/document/pdf-layer.ts";
import { PDF_BUILDER_VERSION, buildPdfStructure } from "../../../src/lib/document/pdf-structure.ts";
import { CHUNKER_VERSION, chunkDocument, type ChunkerElement } from "../../../src/lib/retrieval/chunker.ts";
import { EMBED_BATCH_SIZE } from "../../../src/lib/ingestion/embed.ts";
import { GEMINI_EMBEDDING_SPACE } from "../../../src/lib/retrieval/embeddings.ts";

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const psql = (sql: string) => execFileSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const literal = (value: unknown) => {
  const json = JSON.stringify(value);
  if (json.includes("$t48$")) throw new Error("JSON contains the dollar-quote tag.");
  return `$t48$${json}$t48$::jsonb`;
};
const text = (value: string) => `$t48$${value}$t48$`;
const timed = <T,>(run: () => T): [T, number] => {
  const started = performance.now();
  const value = run();
  return [value, Math.round(performance.now() - started)];
};

/** A unit vector derived from the chunk ID: a stand-in with Gemini's shape (768 finite values, length 1). */
function fakeVector(seed: string): number[] {
  const values = Array.from({ length: GEMINI_EMBEDDING_SPACE.dimensions }, (_, i) => createHash("sha256").update(`${seed}:${i}`).digest()[0] - 127.5);
  const norm = Math.hypot(...values);
  return values.map((x) => Number((x / norm).toFixed(7)));
}

type Missing = { chunk_id: string; ordinal: number };

for (const [index, file] of process.argv.slice(2).entries()) {
  const name = basename(file, ".pdf");
  const bytes = new Uint8Array(readFileSync(file));
  const pdfSha = sha256(bytes);
  const layer = await extractPdfLayer(bytes);
  const structure = buildPdfStructure(layer.pages);
  const pages = layer.pages.map(({ page, viewBox, rotation, text: pageText, lineBoxes }) => ({ page, viewBox, rotation, text: pageText, lineBoxes }));
  const quality = { pageCount: pages.length, warnings: structure.warnings, stats: structure.stats };
  const arxivId = `2611.${String(48100 + index)}`;
  const marker = `T0048 real index ${index}`;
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
`).trim()) as Array<{ id: string; ordinal: number; kind: ChunkerElement["kind"]; section_path: string[]; text: string }>;
  const elements: ChunkerElement[] = stored.map((row) => ({ id: row.id, ordinal: row.ordinal, kind: row.kind, sectionPath: row.section_path, text: row.text }));
  const set = chunkDocument({ title: name, elements });
  psql(`set role service_role;\nselect 1 from public.insert_chunk_set(${build}, '${CHUNKER_VERSION}', ${literal(set.stats)}, ${literal([...set.parents, ...set.children])});`);
  const chunkSet = `(select s.id from public.chunk_sets s where s.build_id = ${build})`;

  const [ensured, ensureMs] = timed(() => psql(`set role service_role;\nselect index_version_id || ' ' || embeddable_count from public.ensure_index_version(${chunkSet}, '${GEMINI_EMBEDDING_SPACE.id}');`).trim().split(" "));
  const [indexId, embeddable] = [ensured[0], Number(ensured[1])];
  const batches: Array<{ items: number; listMs: number; storeMs: number; payloadKB: number; missing: number }> = [];
  for (;;) {
    const [missing, listMs] = timed(() => JSON.parse(psql(`set role service_role;
select coalesce(json_agg(json_build_object('chunk_id', chunk_id, 'ordinal', ordinal)), '[]') from public.list_missing_chunk_embeddings('${indexId}', ${EMBED_BATCH_SIZE});`).trim()) as Missing[]);
    if (missing.length === 0) break;
    const payload = missing.map((chunk) => ({ chunkId: chunk.chunk_id, embedding: fakeVector(chunk.chunk_id) }));
    const [result, storeMs] = timed(() => psql(`set role service_role;\nselect inserted || ' ' || missing from public.insert_chunk_embeddings('${indexId}', ${literal(payload)});`).trim().split(" "));
    batches.push({ items: missing.length, listMs, storeMs, payloadKB: Math.round(JSON.stringify(payload).length / 1024), missing: Number(result[1]) });
  }
  const [validation, validateMs] = timed(() => psql(`set role service_role;\nselect status || ' ' || problem_count || ' ' || page_count || ' ' || pages_covered from public.validate_index_version('${indexId}');`).trim());
  const [published, publishMs] = timed(() => psql(`set role service_role;\nselect state from public.publish_index_version('${indexId}', null);`).trim());
  const after = psql(`select pv.status || ' ' || (pv.active_index_version_id = '${indexId}') || ' ' || iv.embedded_count || ' '
    || (select count(*) from public.chunk_embeddings ce join public.chunks c on c.id = ce.chunk_id where c.chunk_set_id = iv.chunk_set_id)
    || ' ' || (select pg_size_pretty(sum(pg_column_size(ce.embedding))) from public.chunk_embeddings ce join public.chunks c on c.id = ce.chunk_id where c.chunk_set_id = iv.chunk_set_id)
    from public.paper_versions pv join public.index_versions iv on iv.id = '${indexId}' where pv.id = ${version};`).trim();
  psql(`update public.paper_versions set active_index_version_id = null, active_build_id = null where id = ${version};
delete from public.index_versions where paper_version_id = ${version};
delete from public.chunk_sets where build_id = ${build};
delete from public.document_builds where paper_version_id = ${version};
delete from public.source_files where paper_version_id = ${version};
delete from public.paper_versions where title = ${text(marker)};
delete from public.papers where arxiv_id = '${arxivId}';`);
  console.log(JSON.stringify({
    file: name, pages: pages.length, children: set.children.length, references: set.children.length - embeddable, embeddable, ensureMs,
    batches, validate: validation, validateMs, publish: published, publishMs, after,
  }));
}
