/**
 * T0049 hybrid search on a real PostgreSQL (PGlite with the app's schema, T0138): the T0042 scope function and the
 * T0049 search functions run as shipped over papers indexed through the shipped stores (chunker, embeddings, publish),
 * with a hashed bag-of-words embedder for documents and queries. No network, no Gemini.
 */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { bagOfWordsVector } from "../scripts/eval/lib/embedders.ts";
import { AiUsageLimitedError, AiUsageUnavailableError } from "../src/lib/ai-usage-policy.ts";
import type { Db } from "../src/lib/db.ts";
import { GeminiConfigurationError, GeminiProviderError } from "../src/lib/gemini-errors.ts";
import { WorkspaceError } from "../src/lib/paper-workspaces-http.ts";
import { EvidencePackSchema, type CanonicalDocument, type DocumentElement, type ElementKind } from "../src/lib/research/contracts.ts";
import { RETRIEVAL_CONFIG, retrievalConfigHash } from "../src/lib/retrieval/config.ts";
import { EmbeddingRateLimitedError } from "../src/lib/retrieval/embeddings.ts";
import { assembleEvidencePack } from "../src/lib/retrieval/evidence.ts";
import {
  degradedReasonFor, evidenceAssemblyInput, hybridSearch, toEvidenceCandidates, type HybridSearchRequest, type SearchDependencies,
} from "../src/lib/retrieval/search.ts";
import { FIXTURE_DOCUMENT, addToLibrary, seedIndexedPaper, seedUser, select, spyDb, testDb, type DbCall, type TestDb } from "./test-db.mts";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MISSING_VERSION = "00009999-0000-4000-8000-000000009999";

// ---------------------------------------------------------------------------------------------------------------
// Papers: small canonical documents, one section per item so each item is its own child chunk
// ---------------------------------------------------------------------------------------------------------------

type Item = { text: string; kind?: Extract<ElementKind, "paragraph" | "equation" | "table_caption" | "reference_entry">; label?: string; latex?: string; section?: string };

/** A one-page build: a heading per item (or per run of items sharing `section`), references under "References". */
function paperDocument(items: readonly Item[], title = "Notes"): { document: CanonicalDocument; elementIds: string[] } {
  const elements: DocumentElement[] = [];
  const lines: string[] = [];
  let offset = 0;
  const add = (kind: ElementKind, text: string, sectionPath: string[], extra: Partial<DocumentElement> = {}): string => {
    const ordinal = elements.length;
    const id = `el_${String(ordinal).padStart(6, "0")}`;
    const y = 750 - ordinal * 14;
    elements.push({
      id, ordinal, kind, sectionPath, text, pdfSpans: [{ page: 1, start: offset, end: offset + text.length }],
      boxes: [{ page: 1, x0: 72, y0: y, x1: 540, y1: y + 10 }], location: { status: "exact", confidence: 1 }, source: "pdf", ...extra,
    });
    lines.push(text);
    offset += text.length + 1;
    return id;
  };
  const elementIds: string[] = [];
  let heading: { title: string; id: string } | null = null;
  items.forEach((item, index) => {
    const section = item.kind === "reference_entry" ? "References" : item.section ?? `${index + 1} Part ${index + 1}`;
    if (heading?.title !== section) heading = { title: section, id: add("heading", section, []) };
    elementIds.push(add(item.kind ?? "paragraph", item.text, [heading.id], {
      ...(item.label === undefined ? {} : { label: item.label }), ...(item.latex === undefined ? {} : { latex: item.latex }),
    }));
  });
  const text = `${lines.join("\n")}\n`;
  let start = 0;
  const lineBoxes = lines.map((line, index): [number, number, number, number, number, number] => {
    const box: [number, number, number, number, number, number] = [start, start + line.length, 72, 750 - index * 14, 540, 760 - index * 14];
    start += line.length + 1;
    return box;
  });
  return {
    document: {
      build: { ...FIXTURE_DOCUMENT.build, quality: { pageCount: 1, warnings: [] } },
      metadata: { arxivId: "2401.00001", version: 1, title, authors: ["A. Author"], licenseUrl: "http://creativecommons.org/licenses/by/4.0/" },
      pages: [{ page: 1, viewBox: [0, 0, 612, 792], rotation: 0, text, lineBoxes }],
      elements,
      relations: [],
    },
    elementIds,
  };
}

type ChunkRow = { id: string; ordinal: number; kind: string; text: string; parent_chunk_id: string | null };
type Paper = { paperVersionId: string; indexVersionId: string; children: ChunkRow[]; elementIds: string[] };

let arxivCounter = 0;

/** Indexes the items as one paper for `owners` (the first owner's library at seed time, the rest added after). */
async function addPaper(s: TestDb, items: readonly Item[], options: { owners?: string[]; publish?: boolean } = {}): Promise<Paper> {
  const { document, elementIds } = paperDocument(items);
  arxivCounter += 1;
  const [owner, ...others] = options.owners ?? [USER_A];
  const seeded = await seedIndexedPaper(s.db, { document, arxivId: `2401.${String(arxivCounter).padStart(5, "0")}`, userId: owner });
  for (const other of others) await addToLibrary(s.db, other, seeded.paperVersionId);
  if (options.publish === false) await s.pg.query("update public.paper_versions set active_index_version_id = null where id = $1", [seeded.paperVersionId]);
  const children = await select<ChunkRow>(
    s.pg, "select id, ordinal, kind, text, parent_chunk_id from public.chunks where chunk_set_id = $1 and level = 'child' order by ordinal", [seeded.chunkSetId],
  );
  return { paperVersionId: seeded.paperVersionId, indexVersionId: seeded.indexVersionId, children, elementIds };
}

/** The child chunk holding `text`. */
function chunkWith(paper: Paper, text: string): ChunkRow {
  const chunk = paper.children.find((candidate) => candidate.text.includes(text));
  assert.ok(chunk, `a chunk holds ${text}`);
  return chunk;
}

const PAPER_ONE: Item[] = [
  { text: "We train the transformer with a warmup schedule because large learning rates diverge early.", section: "1 Training" },
  { text: "Table 2: BLEU scores on the WMT benchmark for each model size.", kind: "table_caption", label: "Table 2", section: "2  Evaluation" },
  { text: "The attention weights are computed as softmax(QK^T / sqrt(d)) V. (3)", kind: "equation", label: "(3)", latex: "\\mathrm{softmax}(QK^T/\\sqrt{d})V", section: "3 Attention" },
  { text: "Our model reaches 28.4 BLEU, outperforming the baseline by two points.", section: "4 Results" },
  { text: "[3] A. Author. Attention is all you need. 2017.", kind: "reference_entry", label: "[3]" },
];

async function setup(t: TestContext): Promise<TestDb> {
  const s = await testDb();
  t.after(s.close);
  await seedUser(s.pg, USER_A);
  await seedUser(s.pg, USER_B);
  return s;
}

function deps(db: Db, overrides: Partial<SearchDependencies> = {}) {
  const log = { reserved: 0, embedded: [] as string[] };
  let tick = 0;
  const value: SearchDependencies = {
    db,
    reserveQueryEmbedding: async () => { log.reserved += 1; },
    embedQuery: async (text) => { log.embedded.push(text); return bagOfWordsVector(text); },
    now: () => (tick += 5),
    ...overrides,
  };
  return { deps: value, log };
}

/** Database calls other than the library check. */
const searchCalls = (calls: readonly DbCall[]) => calls.filter((call) => call.target !== "authorize_paper_scope");
const rpcArgs = (call: DbCall | undefined): Readonly<Record<string, unknown>> => (call?.kind === "rpc" ? call.params : {});

const request = (paperVersionIds: string[], question: string, userId = USER_A): HybridSearchRequest => ({ userId, paperVersionIds, question });

async function rejectsWith(promise: Promise<unknown>, code: string, status: number) {
  await assert.rejects(promise, (error: unknown) => error instanceof WorkspaceError && error.code === code && error.status === status);
}

// ---------------------------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------------------------

test("hybrid search: one reservation and one prefixed embedding; four searches scoped to the authorized index only", async (t) => {
  const s = await setup(t);
  const paper = await addPaper(s, PAPER_ONE);
  await addPaper(s, [{ text: "Another user's paper about warmup schedules." }], { owners: [USER_B] });
  const spy = spyDb(s.db);
  const { deps: d, log } = deps(spy.db);
  const result = await hybridSearch(d, request([paper.paperVersionId], "What does Table 2 report about BLEU?"));

  assert.equal(log.reserved, 1);
  assert.deepEqual(log.embedded, ["task: search result | query: What does Table 2 report about BLEU?"]);
  assert.deepEqual(spy.calls.map((call) => call.target).sort(), [
    "authorize_paper_scope", "describe_search_scope", "load_search_chunks", "search_chunks_dense", "search_chunks_fts", "search_chunks_fts", "search_elements_by_label",
  ]);
  for (const call of searchCalls(spy.calls)) assert.deepEqual(rpcArgs(call).p_index_version_ids, [paper.indexVersionId], call.target);
  const fts = spy.calls.filter((call) => call.target === "search_chunks_fts").map(rpcArgs);
  assert.deepEqual(fts.map((args) => [args.p_config, args.p_include_references, args.p_limit]), [["english", false, 30], ["simple", false, 30]]);
  assert.equal(rpcArgs(spy.calls.find((call) => call.target === "search_chunks_dense")).p_limit, 30);
  assert.deepEqual(rpcArgs(spy.calls.find((call) => call.target === "search_elements_by_label")).p_labels, ["table 2"]);

  assert.equal(result.degraded, null);
  assert.deepEqual(result.indexVersionIds, [paper.indexVersionId]);
  assert.deepEqual(result.paperVersionIds, [paper.paperVersionId]);
  assert.equal(result.configHash, retrievalConfigHash());
  assert.equal(result.configVersion, RETRIEVAL_CONFIG.version);
  assert.deepEqual(result.missingReferences, []);
  assert.equal(result.weakRetrieval, false);

  // The label match is pinned first and carries its provenance.
  const table = chunkWith(paper, "Table 2:");
  const [top] = result.hits;
  assert.equal(top.rank, 1);
  assert.equal(top.pinned, true);
  assert.equal(top.kind, "table");
  assert.equal(top.label, "Table 2");
  assert.deepEqual(top.chunkIds, [table.id]);
  assert.ok(top.sources.includes("structural"));
  assert.deepEqual(top.provenance.map((piece) => [piece.elementId, piece.elementStart, piece.elementEnd]), [[paper.elementIds[1], 0, PAPER_ONE[1].text.length]]);
  assert.deepEqual(top.pages, [1]);
  assert.deepEqual(top.sectionPath, ["2 Evaluation"]);
  assert.ok(table.parent_chunk_id);
  assert.equal(top.parent?.id, table.parent_chunk_id);
  assert.deepEqual(result.hits.map((hit) => hit.rank), result.hits.map((_, index) => index + 1));
  // No reference chunk without a citation in the question.
  assert.ok(result.hits.every((hit) => hit.kind !== "reference"));
  assert.ok(Object.values(result.timings).every((ms) => ms >= 0));
});

test("hybrid search: sentence-split windows of one element are merged into one hit (element + range overlap)", async (t) => {
  const s = await setup(t);
  // One paragraph well over the chunker's 400-token window, so it is split at sentences with a one-sentence overlap.
  const sentences = Array.from({ length: 24 }, (_, i) => `Run ${i + 1} of the model improves BLEU over the baseline by a margin that we measured carefully on held out data.`);
  const long = sentences.join(" ");
  const paper = await addPaper(s, [{ text: "We train the transformer with a warmup schedule.", section: "1 Training" }, { text: long, section: "4 Results" }]);
  const windows = paper.children.filter((chunk) => long.includes(chunk.text));
  assert.ok(windows.length >= 2, "the paragraph is split into windows");
  const result = await hybridSearch(deps(s.db).deps, request([paper.paperVersionId], "How much does the model improve BLEU over the baseline?"));
  const merged = result.hits.find((hit) => hit.chunkIds.includes(windows[0].id));
  assert.ok(merged);
  assert.deepEqual(merged.chunkIds, windows.map((chunk) => chunk.id));
  assert.equal(merged.text, long);
  for (const window of windows) assert.equal(result.hits.filter((hit) => hit.chunkIds.includes(window.id)).length, 1);
  assert.deepEqual([...merged.sources].sort(), ["dense", "fts"]);
});

test("hybrid search: reference chunks only for citation questions; equations get the math prior; missing labels are reported", async (t) => {
  const s = await setup(t);
  const paper = await addPaper(s, PAPER_ONE);
  const spy = spyDb(s.db);
  const cited = await hybridSearch(deps(spy.db).deps, request([paper.paperVersionId], "What does [3] say about attention?"));
  assert.equal(cited.route.includeReferences, true);
  assert.equal(cited.hits[0].kind, "reference");
  assert.equal(cited.hits[0].pinned, true);
  assert.ok(spy.calls.filter((call) => call.target === "search_chunks_fts").every((call) => rpcArgs(call).p_include_references === true));

  const missing = await hybridSearch(deps(s.db).deps, request([paper.paperVersionId], "What does Table 7 show about BLEU?"));
  assert.deepEqual(missing.missingReferences, ["Table 7"]);
  assert.ok(missing.hits.every((hit) => !hit.pinned));
  assert.ok(missing.hits.length > 0, "falls back to normal hybrid search");

  const math = await hybridSearch(deps(s.db).deps, request([paper.paperVersionId], "How are the attention weights derived?"));
  const equation = math.hits.find((hit) => hit.kind === "equation");
  assert.ok(equation);
  assert.equal(equation.latex, "\\mathrm{softmax}(QK^T/\\sqrt{d})V");
  assert.ok(math.route.categories.includes("math"));
});

test("fallback: a refused budget, quota, missing key, provider error or bad vector searches FTS + labels only and says why", async (t) => {
  const s = await setup(t);
  const paper = await addPaper(s, PAPER_ONE);
  const training = chunkWith(paper, "warmup schedule");
  const cases: Array<[string, Partial<SearchDependencies>, string, boolean]> = [
    ["budget", { reserveQueryEmbedding: async () => { throw new AiUsageLimitedError(30); } }, "embedding_budget_exhausted", false],
    ["paused", { reserveQueryEmbedding: async () => { throw new AiUsageUnavailableError(); } }, "embedding_usage_unavailable", false],
    ["no key", { embedQuery: async () => { throw new GeminiConfigurationError(); } }, "embedding_not_configured", true],
    ["429", { embedQuery: async () => { throw new EmbeddingRateLimitedError(35_000); } }, "embedding_rate_limited", true],
    ["503", { embedQuery: async () => { throw new GeminiProviderError(503); } }, "embedding_failed", true],
    ["short vector", { embedQuery: async () => [1, 0, 0] }, "embedding_failed", true],
    ["not unit", { embedQuery: async () => new Array<number>(768).fill(1) }, "embedding_failed", true],
  ];
  for (const [name, override, reason, embedCalled] of cases) {
    const spy = spyDb(s.db);
    let embedded = 0;
    const base = deps(spy.db, override).deps;
    const counting: SearchDependencies = { ...base, embedQuery: async (text, signal) => { embedded += 1; return base.embedQuery(text, signal); } };
    const result = await hybridSearch(counting, request([paper.paperVersionId], "Why does training need a warmup schedule?"));
    assert.deepEqual(result.degraded, { reason }, name);
    assert.equal(embedded, embedCalled ? 1 : 0, name);
    assert.ok(!spy.calls.some((call) => call.target === "search_chunks_dense"), name);
    assert.equal(result.counts.dense, 0, name);
    assert.ok(result.hits.length > 0, name);
    assert.equal(result.hits[0].chunkIds[0], training.id, name);
    assert.deepEqual(result.hits[0].sources, ["fts"], name);
  }
  assert.equal(degradedReasonFor(new Error("x")), "embedding_failed");
});

test("fallback: a cancelled request is not degraded, it fails", async (t) => {
  const s = await setup(t);
  const paper = await addPaper(s, PAPER_ONE);
  const controller = new AbortController();
  const { deps: d } = deps(s.db, { embedQuery: async () => { controller.abort(); throw new DOMException("aborted", "AbortError"); } });
  await assert.rejects(hybridSearch(d, { ...request([paper.paperVersionId], "warmup"), signal: controller.signal }), { name: "AbortError" });
});

test("weak retrieval: degraded and no full-text hit with two query terms is weak; a label match or a strong hit is not", async (t) => {
  const s = await setup(t);
  const paper = await addPaper(s, PAPER_ONE);
  const noDense = { reserveQueryEmbedding: async () => { throw new AiUsageLimitedError(30); } };
  const weak = await hybridSearch(deps(s.db, noDense).deps, request([paper.paperVersionId], "Explain photosynthesis in chloroplasts"));
  assert.equal(weak.weakRetrieval, true);
  assert.deepEqual(weak.hits, []);
  const strong = await hybridSearch(deps(s.db, noDense).deps, request([paper.paperVersionId], "warmup schedule learning rates"));
  assert.equal(strong.weakRetrieval, false);
  // A one-term question needs only that term.
  assert.equal((await hybridSearch(deps(s.db, noDense).deps, request([paper.paperVersionId], "warmup"))).weakRetrieval, false);
  assert.equal((await hybridSearch(deps(s.db, noDense).deps, request([paper.paperVersionId], "Table 2"))).weakRetrieval, false);
  // τ is uncalibrated (null): dense results are never weak by τ.
  assert.equal((await hybridSearch(deps(s.db).deps, request([paper.paperVersionId], "Explain photosynthesis in chloroplasts"))).weakRetrieval, false);
  const tau = await hybridSearch(deps(s.db, { config: { ...RETRIEVAL_CONFIG, weakDenseSimilarity: 0.99 } }).deps, request([paper.paperVersionId], "Explain photosynthesis in chloroplasts"));
  assert.equal(tau.weakRetrieval, true);
});

test("authorization: another user's version and a version not in the library are 404; nothing is searched or embedded", async (t) => {
  const s = await setup(t);
  const mine = await addPaper(s, PAPER_ONE);
  const theirs = await addPaper(s, [{ text: "warmup" }], { owners: [USER_B] });
  for (const ids of [[theirs.paperVersionId], [mine.paperVersionId, theirs.paperVersionId], [MISSING_VERSION], ["not-a-uuid"], []]) {
    const spy = spyDb(s.db);
    const { deps: d, log } = deps(spy.db);
    await rejectsWith(hybridSearch(d, request(ids, "warmup")), "PAPER_VERSION_NOT_FOUND", 404);
    assert.deepEqual(searchCalls(spy.calls), [], JSON.stringify(ids));
    assert.equal(log.reserved + log.embedded.length, 0);
  }
  // The other account can search its own paper.
  const own = await hybridSearch(deps(s.db).deps, request([theirs.paperVersionId], "warmup", USER_B));
  assert.deepEqual(own.indexVersionIds, [theirs.indexVersionId]);
});

test("authorization: an unpublished version is 409, and so is an index that is no longer ready and active", async (t) => {
  const s = await setup(t);
  const unpublished = await addPaper(s, PAPER_ONE, { publish: false });
  const spy = spyDb(s.db);
  const { deps: d, log } = deps(spy.db);
  await rejectsWith(hybridSearch(d, request([unpublished.paperVersionId], "warmup")), "PAPER_NOT_READY", 409);
  assert.deepEqual(searchCalls(spy.calls), []);
  assert.equal(log.reserved, 0);

  const published = await addPaper(s, PAPER_ONE);
  await s.pg.query("update public.index_versions set status = 'retired', retired_at = now() where id = $1", [published.indexVersionId]);
  spy.calls.length = 0;
  await rejectsWith(hybridSearch(d, request([published.paperVersionId], "warmup")), "PAPER_NOT_READY", 409);
  assert.deepEqual(searchCalls(spy.calls).map((call) => call.target), ["describe_search_scope"]);
  assert.equal(log.reserved, 0);
});

test("requests: empty or long questions and more than five papers are refused before any database call", async (t) => {
  const s = await setup(t);
  const papers: Paper[] = [];
  for (const n of [1, 2, 3, 4, 5, 6]) papers.push(await addPaper(s, [{ text: `paper ${n}` }]));
  const spy = spyDb(s.db);
  const { deps: d } = deps(spy.db);
  await rejectsWith(hybridSearch(d, request([papers[0].paperVersionId], "   ")), "INVALID_QUESTION", 400);
  await rejectsWith(hybridSearch(d, request([papers[0].paperVersionId], "x".repeat(2_001))), "INVALID_QUESTION", 400);
  await rejectsWith(hybridSearch(d, request(papers.map((paper) => paper.paperVersionId), "paper")), "TOO_MANY_PAPERS", 400);
  assert.deepEqual(spy.calls, []);
  const five = await hybridSearch(d, request(papers.slice(0, 5).map((paper) => paper.paperVersionId), "paper"));
  assert.equal(five.indexVersionIds.length, 5);
});

test("defense in depth: rows outside the scope are dropped even if the database returned them", async (t) => {
  const s = await setup(t);
  const mine = await addPaper(s, PAPER_ONE);
  const theirs = await addPaper(s, [{ text: "warmup schedule secret" }], { owners: [USER_B] });
  const leaked = theirs.children[0];
  // A database that adds another account's chunk to every dense answer.
  const leaky: Db = {
    ...s.db,
    rpc: async (fn, args, options) => {
      const result = await s.db.rpc(fn, args, options);
      if (fn !== "search_chunks_dense" || result.error || !Array.isArray(result.data)) return result;
      return { data: [...result.data, { chunk_id: leaked.id, index_version_id: theirs.indexVersionId, distance: 0 }], error: null };
    },
  };
  const spy = spyDb(leaky);
  const result = await hybridSearch(deps(spy.db).deps, request([mine.paperVersionId], "warmup schedule"));
  assert.ok(result.hits.length > 0);
  assert.ok(result.hits.every((hit) => hit.indexVersionId === mine.indexVersionId && !hit.chunkIds.includes(leaked.id)));
  const loads = spy.calls.filter((call) => call.target === "load_search_chunks").map(rpcArgs);
  assert.ok(loads.length > 0 && loads.every((args) => Array.isArray(args.p_chunk_ids) && !args.p_chunk_ids.includes(leaked.id)));
});

test("comparison: two papers alternate in the results", async (t) => {
  const s = await setup(t);
  const first = await addPaper(s, [{ text: "warmup schedule one" }, { text: "warmup schedule two" }, { text: "warmup schedule three" }]);
  const second = await addPaper(s, [{ text: "a warmup approach" }, { text: "another warmup approach" }]);
  const result = await hybridSearch(deps(s.db).deps, request([first.paperVersionId, second.paperVersionId], "How do warmup schedules differ?"));
  assert.ok(result.route.categories.includes("comparison"));
  assert.deepEqual(result.hits.slice(0, 4).map((hit) => hit.paperVersionId), [first.paperVersionId, second.paperVersionId, first.paperVersionId, second.paperVersionId]);
});

test("evidence hand-off: the hits assemble into a valid T0050 pack, best first, with provenance and the index versions", async (t) => {
  const s = await setup(t);
  const paper = await addPaper(s, PAPER_ONE);
  const result = await hybridSearch(deps(s.db).deps, request([paper.paperVersionId], "What does Table 2 report about BLEU?"));
  const candidates = toEvidenceCandidates(result);
  assert.equal(candidates.length, result.hits.length);
  assert.deepEqual(candidates.map((candidate) => candidate.retrieval.fusedRank), result.hits.map((hit) => hit.rank));
  assert.equal(candidates[0].kind, "table");
  assert.equal(candidates[0].label, "Table 2");
  const { pack, droppedUnauthorized } = assembleEvidencePack(evidenceAssemblyInput(result));
  assert.equal(droppedUnauthorized, 0);
  assert.ok(pack);
  assert.doesNotThrow(() => EvidencePackSchema.parse(pack));
  assert.deepEqual(pack.indexVersionIds, [paper.indexVersionId]);
  assert.ok(pack.items.some((item) => item.label === "Table 2" && item.retrieval.sources.includes("structural")));
  assert.ok(pack.items.every((item) => item.paperVersionId === paper.paperVersionId && item.elementIds.length > 0 && item.pages.length > 0));
  // A hit without a located page cannot be evidence.
  assert.deepEqual(toEvidenceCandidates({ hits: [{ ...result.hits[0], pages: [] }] }), []);
});
