/**
 * Indexes the corpus in the evaluation database through the shipped stores, in the order the ingestion steps use
 * (T0046 `storeDocumentBuild`, T0047 `storeChunkSet`, T0048 `ensureIndexVersion` / `listMissingEmbeddings` /
 * `storeEmbeddings` / `validateIndexVersion` / `publishIndexVersion`). Vectors come from the embedding cache only:
 * every needed vector is embedded (paced, budgeted) before this runs, so indexing makes no provider call.
 *
 * Re-runs with the same corpus, chunker and embedding model reuse the indexed papers (`eval_harness.corpus_state`);
 * anything else deletes the eval papers and indexes them again, so fake and real vectors are never mixed.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { storeDocumentBuild } from "../../../src/lib/document/build-store.ts";
import { CHUNKER_VERSION, type ChunkSet } from "../../../src/lib/retrieval/chunker.ts";
import { storeChunkSet } from "../../../src/lib/retrieval/chunk-store.ts";
import { GEMINI_EMBEDDING_SPACE, documentEmbeddingText, queryEmbeddingText } from "../../../src/lib/retrieval/embeddings.ts";
import { ensureIndexVersion, listMissingEmbeddings, publishIndexVersion, storeEmbeddings, validateIndexVersion } from "../../../src/lib/retrieval/index-store.ts";
import type { BenchmarkItem } from "../../../src/lib/research/contracts.ts";
import { embeddingCacheKey, type JsonlCache } from "./cache.ts";
import { sha256Hex } from "./common.ts";
import { CORPUS_LICENSE_URL, type CorpusBuild, type CorpusPaper } from "./corpus.ts";
import type { EmbeddingRequest } from "./embedders.ts";
import { psql, sqlJson, sqlText, type PgTarget } from "./pg-rpc.ts";

/** The one account that owns the eval library (auth.users of the throwaway database). */
export const EVAL_USER_ID = "e0540000-0000-4000-8000-0000000000e1";

export type CorpusEntry = { paper: CorpusPaper; build: CorpusBuild; set: ChunkSet };
export type IndexedPaper = { key: string; paperVersionId: string; buildId: string; chunkSetId: string; indexVersionId: string };

/** Children the embed step embeds: every child except references (`list_missing_chunk_embeddings`). */
export const embeddableChildren = (set: ChunkSet) => set.children.filter((chunk) => chunk.kind !== "reference");

/** The document and query texts a run embeds, with their cache keys (shared by `--dry-run` and the real run). */
export function planEmbeddingRequests(entries: readonly CorpusEntry[], items: readonly BenchmarkItem[], model: string): { documents: EmbeddingRequest[]; queries: EmbeddingRequest[] } {
  const documents = entries.flatMap(({ paper, set }) => embeddableChildren(set).map((chunk) => {
    const text = documentEmbeddingText(paper.title, chunk.contextHeader, chunk.text);
    return { key: embeddingCacheKey(GEMINI_EMBEDDING_SPACE, model, "document", text), text };
  }));
  const queries = items.map((item) => {
    const text = queryEmbeddingText(item.question.trim());
    return { key: embeddingCacheKey(GEMINI_EMBEDDING_SPACE, model, "query", text), text };
  });
  return { documents, queries };
}

export function corpusFingerprint(entries: readonly CorpusEntry[], model: string): string {
  return sha256Hex(JSON.stringify([
    model, GEMINI_EMBEDDING_SPACE.id, CHUNKER_VERSION,
    ...entries.map(({ paper, build, set }) => [paper.key, paper.title, build.source, sha256Hex(JSON.stringify(build.elements)), sha256Hex(JSON.stringify(set))]),
  ]));
}

const StateSchema = z.object({ fingerprint: z.string(), papers: z.array(z.object({
  key: z.string(), paperVersionId: z.string(), buildId: z.string(), chunkSetId: z.string(), indexVersionId: z.string(),
})) }).nullable();

function readState(target: PgTarget) {
  const out = psql(target, "select json_build_object('fingerprint', fingerprint, 'papers', papers) from eval_harness.corpus_state;").trim();
  return StateSchema.parse(out ? JSON.parse(out) : null);
}

/** Deletes every row the harness indexed for these arXiv IDs (throwaway database only). */
function deleteEvalPapers(target: PgTarget, arxivIds: readonly string[]): void {
  const versions = `(select pv.id from public.paper_versions pv join public.papers p on p.id = pv.paper_id where p.arxiv_id = any (array[${arxivIds.map(sqlText).join(", ")}]::text[]))`;
  psql(target, `update public.paper_versions set active_index_version_id = null, active_build_id = null where id in ${versions};
delete from public.index_versions where paper_version_id in ${versions};
delete from public.chunk_sets where build_id in (select b.id from public.document_builds b where b.paper_version_id in ${versions});
delete from public.document_builds where paper_version_id in ${versions};
delete from public.library_items where paper_version_id in ${versions};
delete from public.source_files where paper_version_id in ${versions};
delete from public.paper_versions where id in ${versions};
delete from eval_harness.corpus_state;`);
}

const versionRowSchema = z.array(z.object({ id: z.string() })).length(1);

async function indexPaper(client: SupabaseClient, target: PgTarget, entry: CorpusEntry, vectors: JsonlCache<number[]>, model: string): Promise<IndexedPaper> {
  const { paper, build, set } = entry;
  const version = await client.rpc("get_or_create_paper_version", {
    p_arxiv_id: paper.arxivId, p_version: paper.version, p_title: paper.title, p_authors: paper.authors, p_abstract: "",
    p_categories: [], p_license_url: CORPUS_LICENSE_URL, p_submitted_at: null, p_metadata: { evaluation: "T0054" },
  });
  if (version.error) throw version.error;
  const paperVersionId = versionRowSchema.parse(version.data)[0].id;
  const sha = paper.pdfSha256;
  const pdfSourceId = psql(target, `set role service_role;
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  values ('${paperVersionId}', 'pdf', '${sha}', 1, 'sha256/${sha.slice(0, 2)}/${sha}.pdf', ${sqlText(`https://export.arxiv.org/pdf/${paper.key}`)})
  on conflict (paper_version_id, kind) do update set sha256 = excluded.sha256 returning id;`).trim();
  const library = await client.rpc("add_library_item", { p_user_id: EVAL_USER_ID, p_paper_version_id: paperVersionId });
  if (library.error) throw library.error;

  const stored = await storeDocumentBuild(client, {
    paperVersionId, pdfSourceId, builderVersion: build.builderVersion, extractorVersion: build.extractorVersion,
    quality: build.quality, pages: build.pages, elements: build.elements, relations: [],
  });
  const chunkSet = await storeChunkSet(client, stored.buildId, set, build.elements);
  if (chunkSet.status !== "ready") throw new Error(`${paper.key}: chunk set is ${chunkSet.status}.`);
  const index = await ensureIndexVersion(client, chunkSet.chunkSetId);
  for (;;) {
    const missing = await listMissingEmbeddings(client, index.indexVersionId, 100);
    if (missing.length === 0) break;
    const items = missing.map((chunk) => {
      const text = documentEmbeddingText(paper.title, chunk.contextHeader, chunk.text);
      const embedding = vectors.get(embeddingCacheKey(GEMINI_EMBEDDING_SPACE, model, "document", text));
      if (!embedding) throw new Error(`${paper.key}: chunk ${chunk.ordinal} has no cached vector; the stored chunk text differs from the local chunk set.`);
      return { chunkId: chunk.chunkId, embedding };
    });
    await storeEmbeddings(client, index.indexVersionId, items);
  }
  const validation = await validateIndexVersion(client, index.indexVersionId);
  if (validation.status !== "validating") throw new Error(`${paper.key}: index validation ${validation.status}: ${validation.problems.join("; ")}`);
  const published = await publishIndexVersion(client, index.indexVersionId, null);
  if (published.state !== "published") throw new Error(`${paper.key}: publish ${published.state}.`);
  return { key: paper.key, paperVersionId, buildId: stored.buildId, chunkSetId: chunkSet.chunkSetId, indexVersionId: index.indexVersionId };
}

/**
 * The corpus indexed in the evaluation database with vectors of `model`: reused when the fingerprint matches,
 * otherwise rebuilt. `allArxivIds` are the corpus IDs whose rows a rebuild deletes.
 */
export async function ensureIndexedCorpus(
  client: SupabaseClient, target: PgTarget, entries: readonly CorpusEntry[], vectors: JsonlCache<number[]>, model: string,
  allArxivIds: readonly string[], log: (line: string) => void = () => {},
): Promise<{ papers: IndexedPaper[]; reused: boolean }> {
  const fingerprint = corpusFingerprint(entries, model);
  const state = readState(target);
  if (state?.fingerprint === fingerprint && state.papers.length === entries.length) {
    log(`reusing the indexed corpus (${entries.map((entry) => entry.paper.key).join(", ")})`);
    return { papers: state.papers, reused: true };
  }
  log(`indexing ${entries.length} papers in the eval database`);
  deleteEvalPapers(target, allArxivIds);
  psql(target, `insert into auth.users (id) values ('${EVAL_USER_ID}') on conflict do nothing;`);
  const papers: IndexedPaper[] = [];
  for (const entry of entries) {
    const started = performance.now();
    papers.push(await indexPaper(client, target, entry, vectors, model));
    log(`indexed ${entry.paper.key}: ${embeddableChildren(entry.set).length} embedded children in ${Math.round(performance.now() - started)} ms`);
  }
  psql(target, `insert into eval_harness.corpus_state (fingerprint, papers) values (${sqlText(fingerprint)}, ${sqlJson(papers)});`);
  return { papers, reused: false };
}
