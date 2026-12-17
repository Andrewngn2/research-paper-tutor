/**
 * T0049 end-to-end search check for a DISPOSABLE database only (connection from the PG* environment variables). It
 * runs the shipped `hybridSearch()` (src/lib/retrieval/search.ts) against the real SQL functions through a tiny
 * stand-in for the Supabase Data API: each `rpc/<fn>` request becomes one `psql` call as service_role with the same
 * named arguments. No PostgREST, no hosted project, no Gemini.
 *
 *   node docs/verification/T0049/real-search.mts seed      # stores the fixture papers (kept for latency.sql)
 *   node docs/verification/T0049/real-search.mts check     # refusals + the dev-split retrieval sanity check
 *   node docs/verification/T0049/real-search.mts timing 200 # hybridSearch() wall time over the 512-child scope
 *   node docs/verification/T0049/real-search.mts cleanup   # deletes everything seed stored
 *
 * `timing` with T0049_DATA_API=1 sends the RPCs through the real Data API of the DISPOSABLE project instead of psql
 * (owner only: it reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY from the environment); seeding and cleanup
 * still use psql. Without it, each call starts a psql process, so local wall times measure process start-up.
 *
 * The papers are the benchmark's four DEV papers only (fixtures/research/benchmark/pages/, never the test split),
 * stored as PSEUDO-BUILDS: the page text cut into paragraph-sized `paragraph` elements whose text is exactly a slice
 * of the page text (one span each), so every result maps back to page offsets and to the gold spans. They have no
 * headings, captions, equations or labels (the real doc-v1 builder needs the PDFs, which are not committed). They are
 * chunked with the shipped chunker and indexed with DETERMINISTIC FAKE vectors: a hashed bag of words of the chunk
 * text (and of the question), unit length. That makes dense search a second lexical retriever, not a semantic one.
 * A fifth version concatenates the four papers twice (≥ 500 children) for latency.sql.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { toStoredPageText } from "../../../src/lib/anchors/page-text.ts";
import { WorkspaceError } from "../../../src/lib/paper-workspaces-http.ts";
import { BenchmarkItemSchema, type BenchmarkItem } from "../../../src/lib/research/contracts.ts";
import { CHUNKER_VERSION, chunkDocument, type ChunkerElement } from "../../../src/lib/retrieval/chunker.ts";
import { GEMINI_EMBEDDING_SPACE } from "../../../src/lib/retrieval/embeddings.ts";
import { hybridSearch, type HybridSearchResult, type SearchDependencies } from "../../../src/lib/retrieval/search.ts";

const DEV_PAPERS = ["2609.00505v1", "2609.00512v1", "2609.00558v1", "2609.00622v1"] as const;
const MARKER = "T0049 real search";
const USER_A = "a0490000-0000-4000-8000-0000000000aa";
const USER_B = "b0490000-0000-4000-8000-0000000000bb";
const ROOT = new URL("../../../", import.meta.url);

const psql = (sql: string) => execFileSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const tag = "$t49$";
const literal = (value: unknown) => {
  const json = JSON.stringify(value);
  if (json.includes(tag)) throw new Error("JSON contains the dollar-quote tag.");
  return `${tag}${json}${tag}::jsonb`;
};
const text = (value: string) => {
  if (value.includes(tag)) throw new Error("Text contains the dollar-quote tag.");
  return `${tag}${value}${tag}`;
};

// ---------------------------------------------------------------------------------------------------------------
// The Data API stand-in
// ---------------------------------------------------------------------------------------------------------------

type ArgType = "uuid" | "uuid[]" | "text" | "text[]" | "jsonb" | "integer" | "boolean";
const RPC_ARGS: Record<string, Array<[string, ArgType]>> = {
  authorize_paper_scope: [["p_user_id", "uuid"], ["p_paper_version_ids", "uuid[]"]],
  describe_search_scope: [["p_index_version_ids", "uuid[]"]],
  search_chunks_dense: [["p_index_version_ids", "uuid[]"], ["p_embedding_space_id", "text"], ["p_query_embedding", "jsonb"], ["p_limit", "integer"]],
  search_chunks_fts: [["p_index_version_ids", "uuid[]"], ["p_query", "text"], ["p_config", "text"], ["p_include_references", "boolean"], ["p_limit", "integer"]],
  search_elements_by_label: [["p_index_version_ids", "uuid[]"], ["p_labels", "text[]"], ["p_include_references", "boolean"], ["p_limit", "integer"]],
  load_search_chunks: [["p_index_version_ids", "uuid[]"], ["p_chunk_ids", "uuid[]"]],
};
const argExpression = (name: string, type: ArgType) => {
  if (type === "uuid[]") return `array(select jsonb_array_elements_text(b->'${name}'))::uuid[]`;
  if (type === "text[]") return `array(select jsonb_array_elements_text(b->'${name}'))`;
  if (type === "jsonb") return `b->'${name}'`;
  return `(b->>'${name}')::${type}`;
};
export const rpcCalls: string[] = [];

const client = createClient("http://local.invalid", "local-only", {
  auth: { persistSession: false },
  global: { fetch: async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const fn = new URL(request.url).pathname.replace("/rest/v1/rpc/", "");
    const args = RPC_ARGS[fn];
    if (!args) return new Response(JSON.stringify({ message: `unexpected ${fn}` }), { status: 404 });
    rpcCalls.push(fn);
    const body: unknown = JSON.parse(await request.text());
    try {
      const out = psql(`set role service_role;
select coalesce(json_agg(r), '[]'::json) from (select ${literal(body)} as b) a,
  lateral public.${fn}(${args.map(([name, type]) => `${name} => ${argExpression(name, type)}`).join(", ")}) r;`).trim();
      return new Response(out, { status: 200, headers: { "content-type": "application/json" } });
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n").find((line) => line.includes("ERROR")) ?? error.message : String(error);
      return new Response(JSON.stringify({ code: "P0001", message }), { status: 400, headers: { "content-type": "application/json" } });
    }
  } },
});

// ---------------------------------------------------------------------------------------------------------------
// Fake vectors and pseudo-builds
// ---------------------------------------------------------------------------------------------------------------

/** A hashed bag of words (768 buckets, signed), unit length: deterministic, lexical, NOT Gemini. */
export function bagOfWordsVector(value: string): number[] {
  const vector = new Array<number>(GEMINI_EMBEDDING_SPACE.dimensions).fill(0);
  for (const word of value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const digest = createHash("sha256").update(word).digest();
    vector[digest.readUInt16BE(0) % vector.length] += digest[2] & 1 ? 1 : -1;
  }
  vector[0] += 1e-3;
  const norm = Math.hypot(...vector);
  return vector.map((x) => Number((x / norm).toFixed(7)));
}

type FixturePage = { page: number; view: [number, number, number, number]; text: string };
type PseudoElement = ChunkerElement & { pdfSpans: Array<{ page: number; start: number; end: number }> };

/** The fixture's page text in its stored form (`toStoredPageText`: U+0000 and unpaired surrogates replaced one for one). */
const readPages = (name: string): FixturePage[] => (JSON.parse(readFileSync(new URL(`fixtures/research/benchmark/pages/${name}.json`, ROOT), "utf8")) as { pages: FixturePage[] }).pages
  .map((page) => ({ ...page, text: toStoredPageText(page.text) }));

/** Paragraph-sized slices of each page (≥ 600 characters ending a sentence, or 1,500), trimmed, exact page offsets. */
function pseudoElements(pages: readonly FixturePage[], firstOrdinal = 0): PseudoElement[] {
  const elements: PseudoElement[] = [];
  for (const page of pages) {
    let start = 0;
    const emit = (end: number) => {
      let s = start;
      let e = end;
      while (s < e && /\s/.test(page.text[s])) s += 1;
      while (e > s && /\s/.test(page.text[e - 1])) e -= 1;
      if (e > s && /[A-Za-z0-9]/.test(page.text.slice(s, e))) {
        const ordinal = firstOrdinal + elements.length;
        elements.push({ id: `el_${String(ordinal).padStart(6, "0")}`, ordinal, kind: "paragraph", sectionPath: [], text: page.text.slice(s, e), pdfSpans: [{ page: page.page, start: s, end: e }] });
      }
      start = end;
    };
    for (let at = page.text.indexOf("\n"); at !== -1; at = page.text.indexOf("\n", at + 1)) {
      const length = at - start;
      if ((length >= 600 && /[.?!:]\s*$/.test(page.text.slice(start, at))) || length >= 1_500) emit(at + 1);
    }
    emit(page.text.length);
  }
  return elements;
}

function storePaper(arxivId: string, title: string, pages: FixturePage[], elements: PseudoElement[], owners: string[], publish = true): { versionId: string; indexId: string | null; children: number } {
  const sha = createHash("sha256").update(`${MARKER}:${arxivId}`).digest("hex");
  const versionId = psql(`set role service_role;
select id from public.get_or_create_paper_version('${arxivId}', 1, ${text(`${MARKER}: ${title}`)}, '["A"]', '', '{}', null, null, '{}');`).trim();
  psql(`set role service_role;
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  values ('${versionId}', 'pdf', '${sha}', 1000, 'sha256/${sha.slice(0, 2)}/${sha}.pdf', 'https://export.arxiv.org/pdf/${arxivId}v1') on conflict do nothing;
${owners.map((owner) => `select 1 from public.add_library_item('${owner}', '${versionId}');`).join("\n")}`);
  if (!publish) return { versionId, indexId: null, children: 0 };
  const storedPages = pages.map((page) => ({ page: page.page, viewBox: page.view, rotation: 0, text: page.text, lineBoxes: [] }));
  const storedElements = elements.map((element) => ({ ...element, boxes: [], location: { status: "exact", confidence: 1 }, source: "pdf" }));
  const buildId = psql(`set role service_role;
select build_id from public.insert_document_build('${versionId}', (select id from public.source_files where paper_version_id = '${versionId}'), 'doc-v1',
  'pdfjs-6.4.299/pt-v1', '{"pageCount": ${pages.length}, "warnings": []}', ${literal(storedPages)}, ${literal(storedElements)});`).trim();
  const set = chunkDocument({ title, elements });
  const chunkSetId = psql(`set role service_role;
select chunk_set_id from public.insert_chunk_set('${buildId}', '${CHUNKER_VERSION}', ${literal(set.stats)}, ${literal([...set.parents, ...set.children])});`).trim();
  const indexId = psql(`set role service_role;\nselect index_version_id from public.ensure_index_version('${chunkSetId}', '${GEMINI_EMBEDDING_SPACE.id}');`).trim();
  for (;;) {
    const missing = JSON.parse(psql(`set role service_role;
select coalesce(json_agg(json_build_object('id', chunk_id, 'header', context_header, 'text', text)), '[]') from public.list_missing_chunk_embeddings('${indexId}', 50);`).trim()) as Array<{ id: string; header: string; text: string }>;
    if (missing.length === 0) break;
    const payload = missing.map((chunk) => ({ chunkId: chunk.id, embedding: bagOfWordsVector(`${chunk.header}\n${chunk.text}`) }));
    psql(`set role service_role;\nselect 1 from public.insert_chunk_embeddings('${indexId}', ${literal(payload)});`);
  }
  const validation = psql(`set role service_role;\nselect status from public.validate_index_version('${indexId}');`).trim();
  if (validation !== "validating") throw new Error(`${arxivId}: validation ${validation}`);
  const state = psql(`set role service_role;\nselect state from public.publish_index_version('${indexId}', null);`).trim();
  if (state !== "published") throw new Error(`${arxivId}: publish ${state}`);
  return { versionId, indexId, children: set.children.length };
}

const TITLES: Record<string, string> = {
  "2609.00505v1": "ViTAL-X: Video-Text Alignment with Cross-Modal Temporal Edits",
  "2609.00512v1": "Optical-Phonon-Enabled Large Lattice Thermal Conductivity Anisotropy in Hexagonal Perovskites CsBX₃ (B = Mg, Cd; X = Cl, Br, I)",
  "2609.00558v1": "Iso-μ/T holographic entropy and its attractor for a strongly coupled quantum fluid",
  "2609.00622v1": "Feedback-Enhanced Quantum Metrology and Clock Precision under Thermodynamic Uncertainty",
};

function seed() {
  psql(`insert into auth.users (id) values ('${USER_A}'), ('${USER_B}') on conflict do nothing;`);
  const stored: Record<string, unknown> = {};
  DEV_PAPERS.forEach((name, index) => {
    const pages = readPages(name);
    stored[name] = storePaper(`2611.${49100 + index}`, TITLES[name], pages, pseudoElements(pages), [USER_A]);
  });
  // ≥ 500 children in one index version: the four papers' pages twice, renumbered as one document.
  const pages: FixturePage[] = [];
  for (let copy = 0; copy < 2; copy += 1) for (const name of DEV_PAPERS) for (const page of readPages(name)) pages.push({ ...page, page: pages.length + 1 });
  stored.latency = storePaper("2611.49110", "Latency scope", pages, pseudoElements(pages), [USER_A]);
  // Authorization fixtures: a published paper only in B's library, and an unpublished one in A's.
  const other = readPages(DEV_PAPERS[0]);
  stored.otherAccount = storePaper("2611.49120", "B only", other, pseudoElements(other), [USER_B]);
  stored.unpublished = storePaper("2611.49130", "Unpublished", other, [], [USER_A], false);
  console.log(JSON.stringify(stored, null, 1));
}

function cleanup() {
  psql(`update public.paper_versions set active_index_version_id = null, active_build_id = null where title like ${text(`${MARKER}:%`)};
delete from public.index_versions where paper_version_id in (select id from public.paper_versions where title like ${text(`${MARKER}:%`)});
delete from public.chunk_sets where build_id in (select b.id from public.document_builds b join public.paper_versions v on v.id = b.paper_version_id where v.title like ${text(`${MARKER}:%`)});
delete from public.document_builds where paper_version_id in (select id from public.paper_versions where title like ${text(`${MARKER}:%`)});
delete from public.library_items where paper_version_id in (select id from public.paper_versions where title like ${text(`${MARKER}:%`)});
delete from public.source_files where paper_version_id in (select id from public.paper_versions where title like ${text(`${MARKER}:%`)});
delete from public.paper_versions where title like ${text(`${MARKER}:%`)};
delete from public.papers where arxiv_id like '2611.491%';
delete from auth.users where id in ('${USER_A}', '${USER_B}');`);
  console.log("cleaned up");
}

// ---------------------------------------------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------------------------------------------

const versionOf = (arxivId: string) => psql(`select id from public.paper_versions where title like ${text(`${MARKER}:%`)} and paper_id = (select id from public.papers where arxiv_id = '${arxivId}');`).trim();

function dependencies(dense: boolean): SearchDependencies {
  return {
    client,
    reserveQueryEmbedding: async () => { if (!dense) throw new Error("dense disabled for this run"); },
    embedQuery: async (query) => bagOfWordsVector(query.replace(/^task: search result \| query: /, "")),
  };
}

async function refusals() {
  const outcome = async (label: string, userId: string, ids: string[]) => {
    rpcCalls.length = 0;
    try {
      const result = await hybridSearch(dependencies(true), { userId, paperVersionIds: ids, question: "What does the method measure?" });
      return { label, ok: true, hits: result.hits.length, rpc: [...rpcCalls] };
    } catch (error) {
      return { label, ok: false, error: error instanceof WorkspaceError ? `${error.status} ${error.code}` : String(error), rpc: [...rpcCalls] };
    }
  };
  const own = versionOf("2611.49100");
  const other = versionOf("2611.49120");
  const unpublished = versionOf("2611.49130");
  return [
    await outcome("A, own published paper", USER_A, [own]),
    await outcome("A, B's paper", USER_A, [other]),
    await outcome("A, own + B's paper", USER_A, [own, other]),
    await outcome("A, a version in no library", USER_A, ["0b490000-0000-4000-8000-000000000999"]),
    await outcome("A, own unpublished version", USER_A, [unpublished]),
    await outcome("B, own published paper", USER_B, [other]),
  ];
}

type Coverage = { recall: number; all: boolean; any: boolean };

/** Fraction of gold spans with at least half their characters inside the first `k` hits' pieces. */
function coverage(item: BenchmarkItem, result: HybridSearchResult, k: number, arxivOf: ReadonlyMap<string, string>): Coverage {
  const spans = item.gold.spans;
  const covered = spans.map((gold) => {
    const ranges = result.hits.slice(0, k).flatMap((hit) => hit.provenance.flatMap((piece) => piece.pdfSpans
      .filter((span) => span.page === gold.page && arxivOf.get(hit.paperVersionId) === `${gold.paper.arxivId}v${gold.paper.version}`)
      .map((span) => [span.start + piece.elementStart, span.start + piece.elementEnd] as const)));
    let inside = 0;
    for (let at = gold.start; at < gold.end; at += 1) if (ranges.some(([s, e]) => s <= at && at < e)) inside += 1;
    return inside >= (gold.end - gold.start) / 2;
  });
  const hitCount = covered.filter(Boolean).length;
  return { recall: spans.length === 0 ? 0 : hitCount / spans.length, all: hitCount === spans.length, any: hitCount > 0 };
}

async function benchmark() {
  const items = readFileSync(new URL("fixtures/research/benchmark/v0/dev.jsonl", ROOT), "utf8").split("\n").filter(Boolean)
    .map((line) => BenchmarkItemSchema.parse(JSON.parse(line)))
    .filter((item) => item.split === "dev" && item.mode === "ask");
  const versionByArxiv = new Map(DEV_PAPERS.map((name, index) => [name, versionOf(`2611.${49100 + index}`)]));
  const arxivOf = new Map([...versionByArxiv].map(([name, id]) => [id, name]));
  const report: Record<string, unknown> = {};
  for (const dense of [false, true]) {
    const rows: Array<{ item: BenchmarkItem; at8: Coverage; at40: Coverage; weak: boolean; hits: number; degraded: boolean }> = [];
    for (const item of items) {
      const ids = item.papers.map((paper) => versionByArxiv.get(`${paper.arxivId}v${paper.version}`) ?? "");
      const result = await hybridSearch(dependencies(dense), { userId: USER_A, paperVersionIds: ids, question: item.question });
      rows.push({ item, at8: coverage(item, result, 8, arxivOf), at40: coverage(item, result, 40, arxivOf), weak: result.weakRetrieval, hits: result.hits.length, degraded: result.degraded !== null });
    }
    const answerable = rows.filter((row) => !row.item.gold.expectAbstention && row.item.gold.spans.length > 0);
    const mean = (values: number[]) => Number((values.reduce((sum, x) => sum + x, 0) / Math.max(values.length, 1)).toFixed(3));
    const categories = [...new Set(answerable.map((row) => row.item.category))].sort();
    report[dense ? "fused_with_fake_dense" : "fts_and_labels_only"] = {
      items: rows.length, answerable: answerable.length, degradedRuns: rows.filter((row) => row.degraded).length,
      recallAt8: mean(answerable.map((row) => row.at8.recall)), allGoldAt8: mean(answerable.map((row) => Number(row.at8.all))), anyGoldAt8: mean(answerable.map((row) => Number(row.at8.any))),
      recallAt40: mean(answerable.map((row) => row.at40.recall)), allGoldAt40: mean(answerable.map((row) => Number(row.at40.all))),
      meanHits: mean(rows.map((row) => row.hits)),
      weakFlag: { answerable: mean(answerable.map((row) => Number(row.weak))), unanswerable: mean(rows.filter((row) => row.item.gold.expectAbstention).map((row) => Number(row.weak))) },
      recallAt8ByCategory: Object.fromEntries(categories.map((category) => [category, { n: answerable.filter((row) => row.item.category === category).length, recall: mean(answerable.filter((row) => row.item.category === category).map((row) => row.at8.recall)) }])),
    };
  }
  return report;
}

/** p50 / p95 / max of hybridSearch() over the latency scope, embedding excluded (a fake, instant embedder). */
async function timing(iterations: number) {
  const useDataApi = process.env.T0049_DATA_API === "1";
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (useDataApi && (!url || !key)) throw new Error("T0049_DATA_API=1 needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY");
  const searchClient = useDataApi && url && key ? createClient(url, key, { auth: { persistSession: false } }) : client;
  const scope = [versionOf("2611.49110")];
  const questions = [
    "What is the lattice thermal conductivity anisotropy and what causes it?",
    "How does feedback change the Fano factor and the clock precision bound?",
    "What does Table 2 report about temporal edits?",
    "What does the holographic entropy attractor depend on?",
  ];
  const samples: Array<{ total: number; scope: number; search: number; load: number }> = [];
  for (let run = 0; run < iterations + 3; run += 1) {
    const result = await hybridSearch({ ...dependencies(true), client: searchClient }, { userId: USER_A, paperVersionIds: scope, question: questions[run % questions.length] });
    const { totalMs, embedMs, scopeMs, searchMs, loadMs } = result.timings;
    if (run >= 3) samples.push({ total: totalMs - embedMs, scope: scopeMs, search: searchMs, load: loadMs });
  }
  const pct = (values: number[], p: number) => {
    const sorted = [...values].sort((a, b) => a - b);
    return Number(sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)].toFixed(1));
  };
  const summary = (pick: (sample: (typeof samples)[number]) => number) => ({ p50: pct(samples.map(pick), 0.5), p95: pct(samples.map(pick), 0.95), max: pct(samples.map(pick), 1) });
  console.log(JSON.stringify({
    via: useDataApi ? "data-api" : "psql (process start-up per call; not a latency measurement)", iterations: samples.length,
    totalExcludingEmbedMs: summary((sample) => sample.total), scopeMs: summary((sample) => sample.scope), searchMs: summary((sample) => sample.search), loadMs: summary((sample) => sample.load),
  }, null, 1));
}

const mode = process.argv[2];
if (mode === "seed") seed();
else if (mode === "cleanup") cleanup();
else if (mode === "timing") await timing(Number(process.argv[3] ?? "100"));
else if (mode === "check") {
  console.log(JSON.stringify({ refusals: await refusals() }, null, 1));
  console.log(JSON.stringify({ benchmark: await benchmark() }, null, 1));
} else {
  console.error("usage: real-search.mts seed | check | timing [iterations] | cleanup");
  process.exitCode = 2;
}
