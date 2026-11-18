/**
 * T0049 hybrid search against an in-memory fake of the Data API (the T0042 scope function and the T0049 search
 * functions, mirroring their documented semantics) and a fake embedder. No network, no Gemini. The SQL itself is
 * checked on a real PostgreSQL (docs/verification/T0049.md).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { AiUsageLimitedError, AiUsageUnavailableError } from "../src/lib/ai-usage-policy.ts";
import { GeminiConfigurationError, GeminiProviderError } from "../src/lib/gemini-errors.ts";
import { WorkspaceError } from "../src/lib/paper-workspaces-http.ts";
import { EvidencePackSchema } from "../src/lib/research/contracts.ts";
import { RETRIEVAL_CONFIG, retrievalConfigHash } from "../src/lib/retrieval/config.ts";
import { EmbeddingRateLimitedError, GEMINI_EMBEDDING_SPACE } from "../src/lib/retrieval/embeddings.ts";
import { assembleEvidencePack } from "../src/lib/retrieval/evidence.ts";
import {
  degradedReasonFor, evidenceAssemblyInput, hybridSearch, toEvidenceCandidates, type HybridSearchRequest, type SearchDependencies,
} from "../src/lib/retrieval/search.ts";

const uuid = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const USER_A = uuid(0xa1);
const USER_B = uuid(0xb1);
const el = (ordinal: number) => `el_${String(ordinal).padStart(6, "0")}`;

// ---------------------------------------------------------------------------------------------------------------
// A deterministic bag-of-words "embedding": shared by documents and the fake query embedder
// ---------------------------------------------------------------------------------------------------------------

const words = (text: string) => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
function bowVector(text: string): number[] {
  const vector = new Array<number>(GEMINI_EMBEDDING_SPACE.dimensions).fill(0);
  for (const word of words(text)) vector[createHash("sha256").update(word).digest().readUInt16BE(0) % vector.length] += 1;
  vector[0] += 0.01;
  const norm = Math.hypot(...vector);
  return vector.map((x) => x / norm);
}
const cosine = (a: readonly number[], b: readonly number[]) => a.reduce((sum, x, i) => sum + x * b[i], 0);

// ---------------------------------------------------------------------------------------------------------------
// The fake database
// ---------------------------------------------------------------------------------------------------------------

type Piece = { elementId: string; chunkStart: number; chunkEnd: number; elementStart: number; elementEnd: number; ordinal: number; kind: string; label: string | null; latex: string | null; pdfSpans: Array<{ page: number; start: number; end: number }> };
type FakeChunk = {
  id: string; indexVersionId: string; level: "child" | "parent"; ordinal: number; kind: "text" | "equation" | "table" | "figure_caption" | "reference";
  parentId: string | null; sectionTitles: string[]; text: string; pieces: Piece[]; embedded: boolean;
};
type FakeIndex = { id: string; paperVersionId: string; buildId: string; chunkSetId: string; spaceId: string; status: string };
type Call = { fn: string; body: Record<string, unknown> };

class FakeDb {
  library: Array<{ userId: string; paperVersionId: string }> = [];
  active = new Map<string, string | null>();
  indexes = new Map<string, FakeIndex>();
  chunks: FakeChunk[] = [];
  calls: Call[] = [];
  /** Rows the fake adds to a search answer although they are outside the scope (defense-in-depth test). */
  leak: Record<string, unknown> | null = null;

  scope(ids: string[]): FakeIndex[] {
    return ids.flatMap((id) => {
      const index = this.indexes.get(id);
      return index && index.status === "ready" && this.active.get(index.paperVersionId) === id ? [index] : [];
    });
  }

  chunksOf(ids: string[]) {
    const scope = this.scope(ids);
    return scope.flatMap((index, position) => this.chunks.filter((chunk) => chunk.indexVersionId === index.id).map((chunk) => ({ chunk, index, position })));
  }

  rpc(fn: string, body: Record<string, unknown>): unknown {
    this.calls.push({ fn, body });
    const ids = (body.p_index_version_ids as string[] | undefined) ?? [];
    switch (fn) {
      case "authorize_paper_scope": {
        const wanted = body.p_paper_version_ids as string[];
        return this.library.filter((item) => item.userId === body.p_user_id && wanted.includes(item.paperVersionId))
          .map((item) => ({ paper_version_id: item.paperVersionId, active_index_version_id: this.active.get(item.paperVersionId) ?? null }));
      }
      case "describe_search_scope":
        return this.scope(ids).map((index) => ({
          index_version_id: index.id, paper_version_id: index.paperVersionId, build_id: index.buildId, chunk_set_id: index.chunkSetId,
          embedding_space_id: index.spaceId, child_count: this.chunks.filter((chunk) => chunk.indexVersionId === index.id && chunk.level === "child").length,
        }));
      case "search_chunks_dense": {
        const query = body.p_query_embedding as number[];
        assert.equal(query.length, GEMINI_EMBEDDING_SPACE.dimensions);
        const rows = this.chunksOf(ids)
          .filter(({ chunk, index }) => chunk.level === "child" && chunk.kind !== "reference" && chunk.embedded && index.spaceId === body.p_embedding_space_id)
          .map(({ chunk, index, position }) => ({ chunk, index, position, distance: 1 - cosine(bowVector(chunk.text), query) }))
          .sort((a, b) => a.distance - b.distance || a.position - b.position || a.chunk.ordinal - b.chunk.ordinal)
          .slice(0, body.p_limit as number)
          .map(({ chunk, index, distance }) => ({ chunk_id: chunk.id, index_version_id: index.id, distance }));
        return this.leak ? [...rows, { ...this.leak, distance: 0 }] : rows;
      }
      case "search_chunks_fts": {
        const terms = [...new Set(words(body.p_query as string).filter((word) => !["the", "a", "of", "what", "does", "is", "in", "and", "how", "which"].includes(word)))];
        if (terms.length === 0) return [];
        return this.chunksOf(ids)
          .filter(({ chunk }) => chunk.level === "child" && (body.p_include_references === true || chunk.kind !== "reference"))
          .map(({ chunk, index, position }) => {
            const present = new Set(words(chunk.text));
            const matched = terms.filter((term) => present.has(term)).length;
            return { chunk, index, position, matched };
          })
          .filter((row) => row.matched > 0)
          .sort((a, b) => b.matched - a.matched || a.position - b.position || a.chunk.ordinal - b.chunk.ordinal)
          .slice(0, body.p_limit as number)
          .map(({ chunk, index, matched }) => ({ chunk_id: chunk.id, index_version_id: index.id, score: matched / (matched + 1), matched_terms: matched, query_terms: terms.length }));
      }
      case "search_elements_by_label": {
        const labels = (body.p_labels as string[]).map((label) => label.toLowerCase());
        const rows: Array<{ chunk_id: string; index_version_id: string; element_id: string; label: string; order: number }> = [];
        for (const { chunk, index } of this.chunksOf(ids)) {
          if (chunk.level !== "child" || (body.p_include_references !== true && chunk.kind === "reference")) continue;
          for (const piece of chunk.pieces) {
            if (piece.label && labels.includes(piece.label.toLowerCase())) {
              rows.push({ chunk_id: chunk.id, index_version_id: index.id, element_id: piece.elementId, label: piece.label, order: labels.indexOf(piece.label.toLowerCase()) });
            }
          }
        }
        return rows.sort((a, b) => a.order - b.order).slice(0, body.p_limit as number).map((row) => ({ chunk_id: row.chunk_id, index_version_id: row.index_version_id, element_id: row.element_id, label: row.label }));
      }
      case "load_search_chunks": {
        const wanted = new Set(body.p_chunk_ids as string[]);
        const scoped = this.chunksOf(ids);
        const picked = scoped.filter(({ chunk }) => chunk.level === "child" && wanted.has(chunk.id));
        const parentIds = new Set(picked.flatMap(({ chunk }) => (chunk.parentId ? [chunk.parentId] : [])));
        return scoped.filter(({ chunk }) => picked.some((row) => row.chunk === chunk) || parentIds.has(chunk.id)).map(({ chunk, index }) => ({
          chunk_id: chunk.id, index_version_id: index.id, level: chunk.level, ordinal: chunk.ordinal, kind: chunk.kind,
          parent_chunk_id: chunk.parentId, section_titles: chunk.sectionTitles, text: chunk.text, elements: chunk.pieces,
        }));
      }
      default:
        throw new Error(`unexpected rpc ${fn}`);
    }
  }

  get client() {
    return createClient("https://database.example", "server-test-key", {
      auth: { persistSession: false },
      global: { fetch: async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        const path = new URL(request.url).pathname.replace("/rest/v1/", "");
        assert.ok(path.startsWith("rpc/"), `unexpected request ${path}`);
        const text = await request.text();
        const result = this.rpc(path.slice(4), text ? (JSON.parse(text) as Record<string, unknown>) : {});
        return new Response(JSON.stringify(result), { status: 200, headers: { "content-type": "application/json" } });
      } },
    });
  }

  searchCalls() {
    return this.calls.filter((call) => call.fn !== "authorize_paper_scope");
  }
}

/** One paper: a parent section, children with pieces of real elements, a labelled table and equation, a reference. */
function addPaper(db: FakeDb, n: number, texts: Array<{ text: string; kind?: FakeChunk["kind"]; label?: string; latex?: string; element?: number; range?: [number, number] }>, options: { owners?: string[]; publish?: boolean } = {}) {
  const paperVersionId = uuid(0x1000 + n);
  const index: FakeIndex = { id: uuid(0x2000 + n), paperVersionId, buildId: uuid(0x3000 + n), chunkSetId: uuid(0x4000 + n), spaceId: GEMINI_EMBEDDING_SPACE.id, status: "ready" };
  db.indexes.set(index.id, index);
  db.active.set(paperVersionId, options.publish === false ? null : index.id);
  for (const owner of options.owners ?? [USER_A]) db.library.push({ userId: owner, paperVersionId });
  const parentId = uuid(0x5000 + n * 100);
  const children = texts.map((item, ordinal): FakeChunk => {
    const element = item.element ?? ordinal + 1;
    const [start, end] = item.range ?? [0, item.text.length];
    return {
      id: uuid(0x6000 + n * 100 + ordinal), indexVersionId: index.id, level: "child", ordinal, kind: item.kind ?? "text",
      parentId: item.kind === "reference" ? null : parentId, sectionTitles: item.kind === "reference" ? ["References"] : ["Paper", "4  Results"], text: item.text,
      pieces: [{
        elementId: el(element), chunkStart: 0, chunkEnd: item.text.length, elementStart: start, elementEnd: end, ordinal: element,
        kind: item.kind === "equation" ? "equation" : item.kind === "table" ? "table_caption" : item.kind === "reference" ? "reference_entry" : "paragraph",
        label: item.label ?? null, latex: item.latex ?? null, pdfSpans: [{ page: 1 + Math.floor(element / 3), start: start + 100 * element, end: end + 100 * element }],
      }],
      embedded: item.kind !== "reference",
    };
  });
  const parentText = children.filter((chunk) => chunk.kind !== "reference").map((chunk) => chunk.text).join("\n\n");
  db.chunks.push({
    id: parentId, indexVersionId: index.id, level: "parent", ordinal: 0, kind: "text", parentId: null, sectionTitles: ["Paper", "4  Results"], text: parentText,
    pieces: children.filter((chunk) => chunk.kind !== "reference").map((chunk) => chunk.pieces[0]), embedded: false,
  }, ...children);
  return { paperVersionId, indexVersionId: index.id, children };
}

const PAPER_ONE = [
  { text: "We train the transformer with a warmup schedule because large learning rates diverge early." },
  { text: "Table 2: BLEU scores on the WMT benchmark for each model size.", kind: "table" as const, label: "Table 2" },
  { text: "The attention weights are computed as softmax(QK^T / sqrt(d)) V.", kind: "equation" as const, label: "(3)", latex: "\\mathrm{softmax}(QK^T/\\sqrt{d})V" },
  { text: "Our model reaches 28.4 BLEU, outperforming the baseline by two points.", element: 9, range: [0, 70] as [number, number] },
  { text: "two points. The improvement holds across all language pairs we tried.", element: 9, range: [55, 125] as [number, number] },
  { text: "[3] A. Author. Attention is all you need. 2017.", kind: "reference" as const, label: "[3]" },
];

function deps(db: FakeDb, overrides: Partial<SearchDependencies> = {}) {
  const log = { reserved: 0, embedded: [] as string[] };
  let tick = 0;
  const value: SearchDependencies = {
    client: db.client,
    reserveQueryEmbedding: async () => { log.reserved += 1; },
    embedQuery: async (text) => { log.embedded.push(text); return bowVector(text.replace(/^task: search result \| query: /, "")); },
    now: () => (tick += 5),
    ...overrides,
  };
  return { deps: value, log };
}

const request = (paperVersionIds: string[], question: string, userId = USER_A): HybridSearchRequest => ({ userId, paperVersionIds, question });

async function rejectsWith(promise: Promise<unknown>, code: string, status: number) {
  await assert.rejects(promise, (error: unknown) => error instanceof WorkspaceError && error.code === code && error.status === status);
}

// ---------------------------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------------------------

test("hybrid search: one reservation and one prefixed embedding; four searches scoped to the authorized index only", async () => {
  const db = new FakeDb();
  const paper = addPaper(db, 1, PAPER_ONE);
  addPaper(db, 2, [{ text: "Another user's paper about warmup schedules." }], { owners: [USER_B] });
  const { deps: d, log } = deps(db);
  const result = await hybridSearch(d, request([paper.paperVersionId], "What does Table 2 report about BLEU?"));

  assert.equal(log.reserved, 1);
  assert.deepEqual(log.embedded, ["task: search result | query: What does Table 2 report about BLEU?"]);
  assert.deepEqual(db.calls.map((call) => call.fn).sort(), [
    "authorize_paper_scope", "describe_search_scope", "load_search_chunks", "search_chunks_dense", "search_chunks_fts", "search_chunks_fts", "search_elements_by_label",
  ]);
  for (const call of db.searchCalls()) assert.deepEqual(call.body.p_index_version_ids, [paper.indexVersionId], call.fn);
  const fts = db.calls.filter((call) => call.fn === "search_chunks_fts");
  assert.deepEqual(fts.map((call) => [call.body.p_config, call.body.p_include_references, call.body.p_limit]), [["english", false, 30], ["simple", false, 30]]);
  assert.equal(db.calls.find((call) => call.fn === "search_chunks_dense")?.body.p_limit, 30);
  assert.deepEqual(db.calls.find((call) => call.fn === "search_elements_by_label")?.body.p_labels, ["table 2"]);

  assert.equal(result.degraded, null);
  assert.deepEqual(result.indexVersionIds, [paper.indexVersionId]);
  assert.deepEqual(result.paperVersionIds, [paper.paperVersionId]);
  assert.equal(result.configHash, retrievalConfigHash());
  assert.equal(result.configVersion, RETRIEVAL_CONFIG.version);
  assert.deepEqual(result.missingReferences, []);
  assert.equal(result.weakRetrieval, false);

  // The label match is pinned first and carries its provenance.
  const [top] = result.hits;
  assert.equal(top.rank, 1);
  assert.equal(top.pinned, true);
  assert.equal(top.kind, "table");
  assert.equal(top.label, "Table 2");
  assert.deepEqual(top.chunkIds, [paper.children[1].id]);
  assert.ok(top.sources.includes("structural"));
  assert.deepEqual(top.provenance.map((piece) => [piece.elementId, piece.elementStart, piece.elementEnd]), [[el(2), 0, PAPER_ONE[1].text.length]]);
  assert.deepEqual(top.pages, [1]);
  assert.deepEqual(top.sectionPath, ["Paper", "4 Results"]);
  assert.equal(top.parent?.id, uuid(0x5000 + 100));
  assert.deepEqual(result.hits.map((hit) => hit.rank), result.hits.map((_, index) => index + 1));
  // No reference chunk without a citation in the question.
  assert.ok(result.hits.every((hit) => hit.kind !== "reference"));
  assert.ok(Object.values(result.timings).every((ms) => ms >= 0));
});

test("hybrid search: sentence-split windows of one element are merged into one hit (element + range overlap)", async () => {
  const db = new FakeDb();
  const paper = addPaper(db, 1, PAPER_ONE);
  const result = await hybridSearch(deps(db).deps, request([paper.paperVersionId], "How many BLEU points does the improvement over the baseline give?"));
  const merged = result.hits.find((hit) => hit.chunkIds.includes(paper.children[3].id));
  assert.ok(merged);
  assert.deepEqual(merged.chunkIds, [paper.children[3].id, paper.children[4].id]);
  assert.equal(merged.text, "Our model reaches 28.4 BLEU, outperforming the baseline by two points. The improvement holds across all language pairs we tried.");
  assert.equal(result.hits.filter((hit) => hit.chunkIds.includes(paper.children[4].id)).length, 1);
  assert.deepEqual(merged.sources, ["dense", "fts"]);
});

test("hybrid search: reference chunks only for citation questions; equations get the math prior; missing labels are reported", async () => {
  const db = new FakeDb();
  const paper = addPaper(db, 1, PAPER_ONE);
  const cited = await hybridSearch(deps(db).deps, request([paper.paperVersionId], "What does [3] say about attention?"));
  assert.equal(cited.route.includeReferences, true);
  assert.equal(cited.hits[0].kind, "reference");
  assert.equal(cited.hits[0].pinned, true);
  assert.ok(db.calls.filter((call) => call.fn === "search_chunks_fts").every((call) => call.body.p_include_references === true));

  const missing = await hybridSearch(deps(db).deps, request([paper.paperVersionId], "What does Table 7 show about BLEU?"));
  assert.deepEqual(missing.missingReferences, ["Table 7"]);
  assert.ok(missing.hits.every((hit) => !hit.pinned));
  assert.ok(missing.hits.length > 0, "falls back to normal hybrid search");

  const math = await hybridSearch(deps(db).deps, request([paper.paperVersionId], "How are the attention weights derived?"));
  const equation = math.hits.find((hit) => hit.kind === "equation");
  assert.ok(equation);
  assert.equal(equation.latex, "\\mathrm{softmax}(QK^T/\\sqrt{d})V");
  assert.ok(math.route.categories.includes("math"));
});

test("fallback: a refused budget, quota, missing key, provider error or bad vector searches FTS + labels only and says why", async () => {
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
    const db = new FakeDb();
    const paper = addPaper(db, 1, PAPER_ONE);
    let embedded = 0;
    const base = deps(db, override).deps;
    const counting: SearchDependencies = { ...base, embedQuery: async (text, signal) => { embedded += 1; return base.embedQuery(text, signal); } };
    const result = await hybridSearch(counting, request([paper.paperVersionId], "Why does training need a warmup schedule?"));
    assert.deepEqual(result.degraded, { reason }, name);
    assert.equal(embedded, embedCalled ? 1 : 0, name);
    assert.ok(!db.calls.some((call) => call.fn === "search_chunks_dense"), name);
    assert.equal(result.counts.dense, 0, name);
    assert.ok(result.hits.length > 0, name);
    assert.equal(result.hits[0].chunkIds[0], paper.children[0].id, name);
    assert.deepEqual(result.hits[0].sources, ["fts"], name);
  }
  assert.equal(degradedReasonFor(new Error("x")), "embedding_failed");
});

test("fallback: a cancelled request is not degraded, it fails", async () => {
  const db = new FakeDb();
  const paper = addPaper(db, 1, PAPER_ONE);
  const controller = new AbortController();
  const { deps: d } = deps(db, { embedQuery: async () => { controller.abort(); throw new DOMException("aborted", "AbortError"); } });
  await assert.rejects(hybridSearch(d, { ...request([paper.paperVersionId], "warmup"), signal: controller.signal }), { name: "AbortError" });
});

test("weak retrieval: degraded and no full-text hit with two query terms is weak; a label match or a strong hit is not", async () => {
  const db = new FakeDb();
  const paper = addPaper(db, 1, PAPER_ONE);
  const noDense = { reserveQueryEmbedding: async () => { throw new AiUsageLimitedError(30); } };
  const weak = await hybridSearch(deps(db, noDense).deps, request([paper.paperVersionId], "Explain photosynthesis in chloroplasts"));
  assert.equal(weak.weakRetrieval, true);
  assert.deepEqual(weak.hits, []);
  const strong = await hybridSearch(deps(db, noDense).deps, request([paper.paperVersionId], "warmup schedule learning rates"));
  assert.equal(strong.weakRetrieval, false);
  // A one-term question needs only that term.
  assert.equal((await hybridSearch(deps(db, noDense).deps, request([paper.paperVersionId], "warmup"))).weakRetrieval, false);
  assert.equal((await hybridSearch(deps(db, noDense).deps, request([paper.paperVersionId], "Table 2"))).weakRetrieval, false);
  // τ is uncalibrated (null): dense results are never weak by τ.
  assert.equal((await hybridSearch(deps(db).deps, request([paper.paperVersionId], "Explain photosynthesis in chloroplasts"))).weakRetrieval, false);
  const tau = await hybridSearch(deps(db, { config: { ...RETRIEVAL_CONFIG, weakDenseSimilarity: 0.99 } }).deps, request([paper.paperVersionId], "Explain photosynthesis in chloroplasts"));
  assert.equal(tau.weakRetrieval, true);
});

test("authorization: another user's version and a version not in the library are 404; nothing is searched or embedded", async () => {
  const db = new FakeDb();
  const mine = addPaper(db, 1, PAPER_ONE);
  const theirs = addPaper(db, 2, [{ text: "warmup" }], { owners: [USER_B] });
  for (const ids of [[theirs.paperVersionId], [mine.paperVersionId, theirs.paperVersionId], [uuid(0x9999)], ["not-a-uuid"], []]) {
    db.calls = [];
    const { deps: d, log } = deps(db);
    await rejectsWith(hybridSearch(d, request(ids, "warmup")), "PAPER_VERSION_NOT_FOUND", 404);
    assert.deepEqual(db.searchCalls(), [], JSON.stringify(ids));
    assert.equal(log.reserved + log.embedded.length, 0);
  }
  // The other account can search its own paper.
  const own = await hybridSearch(deps(db).deps, request([theirs.paperVersionId], "warmup", USER_B));
  assert.deepEqual(own.indexVersionIds, [theirs.indexVersionId]);
});

test("authorization: an unpublished version is 409, and so is an index that is no longer ready and active", async () => {
  const db = new FakeDb();
  const unpublished = addPaper(db, 1, PAPER_ONE, { publish: false });
  const { deps: d, log } = deps(db);
  await rejectsWith(hybridSearch(d, request([unpublished.paperVersionId], "warmup")), "PAPER_NOT_READY", 409);
  assert.deepEqual(db.searchCalls(), []);
  assert.equal(log.reserved, 0);

  const published = addPaper(db, 2, PAPER_ONE);
  db.indexes.set(published.indexVersionId, { ...(db.indexes.get(published.indexVersionId) as FakeIndex), status: "retired" });
  db.calls = [];
  await rejectsWith(hybridSearch(d, request([published.paperVersionId], "warmup")), "PAPER_NOT_READY", 409);
  assert.deepEqual(db.searchCalls().map((call) => call.fn), ["describe_search_scope"]);
  assert.equal(log.reserved, 0);
});

test("requests: empty or long questions and more than five papers are refused before any database call", async () => {
  const db = new FakeDb();
  const papers = [1, 2, 3, 4, 5, 6].map((n) => addPaper(db, n, [{ text: `paper ${n}` }]));
  const { deps: d } = deps(db);
  await rejectsWith(hybridSearch(d, request([papers[0].paperVersionId], "   ")), "INVALID_QUESTION", 400);
  await rejectsWith(hybridSearch(d, request([papers[0].paperVersionId], "x".repeat(2_001))), "INVALID_QUESTION", 400);
  await rejectsWith(hybridSearch(d, request(papers.map((paper) => paper.paperVersionId), "paper")), "TOO_MANY_PAPERS", 400);
  assert.deepEqual(db.calls, []);
  const five = await hybridSearch(d, request(papers.slice(0, 5).map((paper) => paper.paperVersionId), "paper"));
  assert.equal(five.indexVersionIds.length, 5);
});

test("defense in depth: rows outside the scope are dropped even if the database returned them", async () => {
  const db = new FakeDb();
  const mine = addPaper(db, 1, PAPER_ONE);
  const theirs = addPaper(db, 2, [{ text: "warmup schedule secret" }], { owners: [USER_B] });
  db.leak = { chunk_id: theirs.children[0].id, index_version_id: theirs.indexVersionId };
  const result = await hybridSearch(deps(db).deps, request([mine.paperVersionId], "warmup schedule"));
  assert.ok(result.hits.every((hit) => hit.indexVersionId === mine.indexVersionId && !hit.chunkIds.includes(theirs.children[0].id)));
  assert.ok(db.calls.filter((call) => call.fn === "load_search_chunks").every((call) => !(call.body.p_chunk_ids as string[]).includes(theirs.children[0].id)));
});

test("comparison: two papers alternate in the results", async () => {
  const db = new FakeDb();
  const first = addPaper(db, 1, [{ text: "warmup schedule one" }, { text: "warmup schedule two" }, { text: "warmup schedule three" }]);
  const second = addPaper(db, 2, [{ text: "a warmup approach" }, { text: "another warmup approach" }]);
  const result = await hybridSearch(deps(db).deps, request([first.paperVersionId, second.paperVersionId], "How do warmup schedules differ?"));
  assert.ok(result.route.categories.includes("comparison"));
  assert.deepEqual(result.hits.slice(0, 4).map((hit) => hit.paperVersionId), [first.paperVersionId, second.paperVersionId, first.paperVersionId, second.paperVersionId]);
});

test("evidence hand-off: the hits assemble into a valid T0050 pack, best first, with provenance and the index versions", async () => {
  const db = new FakeDb();
  const paper = addPaper(db, 1, PAPER_ONE);
  const result = await hybridSearch(deps(db).deps, request([paper.paperVersionId], "What does Table 2 report about BLEU?"));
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
