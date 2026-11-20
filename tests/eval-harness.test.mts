/**
 * T0054: the evaluation harness's pure parts (scripts/eval/lib/): metrics, the gate, pacing and budgets, caches,
 * the audit sheet, page-range mapping, the split guard and sampling, and the shared generation request. Offline:
 * no database, no provider, no sleeping.
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { z } from "zod";
import { GeminiProviderError } from "../src/lib/gemini-errors.ts";
import { buildResearchAnswerRequest } from "../src/lib/research/answer.ts";
import { DocumentContentSchema, ResearchAnswerSchema, type DocumentElement, type EvidenceItem, type EvidencePack } from "../src/lib/research/contracts.ts";
import { RESEARCH_ANSWER_TIMEOUT_MS, requestResearchAnswerText } from "../src/lib/research/gemini-research-request.ts";
import { EmbeddingRateLimitedError, GEMINI_EMBEDDING_SPACE } from "../src/lib/retrieval/embeddings.ts";
import { auditRows, parseAuditCsv, parseCsv, scoreAudit, toCsv, type AuditItem } from "../scripts/eval/lib/audit.ts";
import { loadBenchmarkItems, phaseOneItems, resolveSplit, stratifiedSample } from "../scripts/eval/lib/benchmark.ts";
import { JsonlCache, VectorSchema, embeddingCacheKey, templateId } from "../scripts/eval/lib/cache.ts";
import { UsageError, parseArgs } from "../scripts/eval/lib/common.ts";
import { buildFromElementFixture, chunkBuild, loadCorpus } from "../scripts/eval/lib/corpus.ts";
import { bagOfWordsVector, ensureEmbeddings, fakeEmbedder, type BatchEmbedder } from "../scripts/eval/lib/embedders.ts";
import { elementRangeOnPages, evidenceItemRanges, type CorpusLookup } from "../scripts/eval/lib/evaluate.ts";
import { EVAL_DEFAULT_GEMINI_MODEL, cachedGenerate, fakeGenerator, GenerationCacheValueSchema, summarizeGeneration, type GenerationRecord, type Generator } from "../scripts/eval/lib/generate.ts";
import {
  allAtK, coveredAtRanks, e3AdoptionRule, goldInPack, ndcgAtK, phaseOneGate, recallAtK, reciprocalRank, resultVsDescription, spanCoverage, summarize,
  type ExperimentSummary, type GateCitationInput, type GateRetrievalInput, type ItemOutcome, type PageRange,
} from "../scripts/eval/lib/metrics.ts";
import { BudgetExhaustedError, Pacer, RateLimitStopError, estimatePace, type Clock } from "../scripts/eval/lib/pacer.ts";

const r = (page: number, start: number, end: number, paper = "p"): PageRange => ({ paper, page, start, end });
const noText = () => undefined;

// ---------------------------------------------------------------------------------------------------------------
// Coverage and ranking metrics
// ---------------------------------------------------------------------------------------------------------------

test("span coverage counts non-whitespace characters, per paper and page", () => {
  const text = "abcd    efgh"; // 8 counted characters, 4 spaces
  const lookup = () => text;
  assert.equal(spanCoverage(r(1, 0, 12), [r(1, 0, 4)], lookup), 0.5);
  assert.equal(spanCoverage(r(1, 0, 12), [r(1, 0, 8)], lookup), 0.5, "whitespace does not count");
  assert.equal(spanCoverage(r(1, 0, 12), [r(2, 0, 12)], lookup), 0, "another page");
  assert.equal(spanCoverage(r(1, 0, 12), [r(1, 0, 12, "q")], lookup), 0, "another paper");
  assert.equal(spanCoverage(r(1, 4, 8), [r(1, 0, 12)], lookup), 0, "an all-whitespace span is never covered");
  assert.equal(spanCoverage(r(1, 0, 10), [r(1, 0, 5)], noText), 0.5, "unknown text counts every character");
});

test("a span split across two hits is covered at the second hit's rank", () => {
  const gold = [r(1, 0, 100), r(2, 0, 10)];
  const ranked = [[r(1, 0, 40)], [r(3, 0, 50)], [r(1, 40, 60)], [r(2, 0, 10)]];
  assert.deepEqual(coveredAtRanks(gold, ranked, noText), [3, 4]);
  assert.deepEqual(coveredAtRanks(gold, ranked, noText, 0.4), [1, 4], "the threshold is configurable");
  assert.deepEqual(coveredAtRanks([r(9, 0, 5)], ranked, noText), [null]);
});

test("Recall@k, all-gold, MRR and nDCG@k from covered-at ranks", () => {
  assert.equal(recallAtK([1, 3, null], 2), 1 / 3);
  assert.equal(recallAtK([1, 3, null], 10), 2 / 3);
  assert.equal(recallAtK([], 10), 0);
  assert.equal(allAtK([1, 3], 3), true);
  assert.equal(allAtK([1, null], 10), false);
  assert.equal(reciprocalRank([4, 2, null]), 0.5);
  assert.equal(reciprocalRank([null]), 0);
  assert.equal(ndcgAtK([1, 2], 10), 1, "one new span per rank is ideal");
  assert.equal(ndcgAtK([null], 10), 0);
  const expected = (1 / Math.log2(3)) / (1 + 1 / Math.log2(3));
  assert.ok(Math.abs(ndcgAtK([2, null], 10) - expected) < 1e-12);
  assert.equal(ndcgAtK([11], 10), 0, "beyond k");
});

test("gold-in-pack needs every span; result-vs-description compares best ranks", () => {
  assert.equal(goldInPack([r(1, 0, 10), r(2, 0, 10)], [r(1, 0, 10), r(2, 0, 6)], noText), true);
  assert.equal(goldInPack([r(1, 0, 10), r(2, 0, 10)], [r(1, 0, 10)], noText), false);
  assert.equal(goldInPack([], [r(1, 0, 10)], noText), false, "no gold: not an answerable item");
  assert.equal(resultVsDescription([2], [5]), "pass");
  assert.equal(resultVsDescription([2], [null]), "pass");
  assert.equal(resultVsDescription([3], [3]), "tie");
  assert.equal(resultVsDescription([4], [1]), "fail");
  assert.equal(resultVsDescription([null], [1]), "fail");
});

const outcome = (overrides: Partial<ItemOutcome>): ItemOutcome => ({
  id: "x", category: "direct_fact", answerable: true, recallAt5: 1, recallAt10: 1, allGoldAt10: true, reciprocalRank: 1, ndcgAt10: 1,
  goldInPack: true, weakRetrieval: false, hits: 10, packItems: 8, packTokens: 4000, packTruncated: false, degraded: null, ...overrides,
});

test("summaries use answerable items for ranking metrics and keep per-category rates", () => {
  const summary = summarize([
    outcome({ id: "a", goldInPack: true, structural: true, resultVsDescription: "pass", bestDenseSimilarity: 0.8 }),
    outcome({ id: "b", goldInPack: false, category: "table_result", recallAt10: 0.5, structural: false, resultVsDescription: "tie" }),
    outcome({ id: "c", answerable: false, category: "unanswerable", goldInPack: false, recallAt10: 0, weakRetrieval: true, bestDenseSimilarity: 0.2 }),
  ]);
  assert.equal(summary.answerable, 2);
  assert.equal(summary.unanswerable, 1);
  assert.equal(summary.goldInPack, 0.5);
  assert.equal(summary.recallAt10, 0.75);
  assert.deepEqual(summary.structural, { n: 2, accuracy: 0.5 });
  assert.deepEqual(summary.resultVsDescription, { n: 2, pass: 1, tie: 1, fail: 0, rate: 0.5 });
  assert.deepEqual(Object.keys(summary.byCategory), ["direct_fact", "table_result"]);
  assert.deepEqual(summary.weakRetrieval, { answerableRate: 0, unanswerableRate: 1 });
  assert.equal(summary.bestDenseSimilarity.unanswerable.p50, 0.2);
});

const withGold = (goldInPack: number, byCategory: Record<string, number>): ExperimentSummary => ({
  ...summarize([outcome({})]), goldInPack,
  byCategory: Object.fromEntries(Object.entries(byCategory).map(([category, value]) => [category, { n: 10, recallAt10: 0, goldInPack: value }])),
});

test("the E3 adoption rule: ≥ 3 pp over the best single retriever and no category down > 2 pp", () => {
  const e1 = withGold(0.6, { a: 0.6, b: 0.6 });
  const e2 = withGold(0.7, { a: 0.7, b: 0.7 });
  assert.deepEqual(e3AdoptionRule(e1, e2, withGold(0.73, { a: 0.72, b: 0.74 })), { bestSingle: "E2", gainPp: 3, regressions: [], adopt: true });
  const regressed = e3AdoptionRule(e1, e2, withGold(0.8, { a: 0.67, b: 0.9 }));
  assert.equal(regressed.adopt, false);
  assert.deepEqual(regressed.regressions, [{ category: "a", deltaPp: -3, n: 10 }]);
  assert.equal(e3AdoptionRule(e1, e2, withGold(0.72, { a: 0.72, b: 0.72 })).adopt, false, "2 pp is not enough");
  assert.equal(e3AdoptionRule(withGold(0.7, {}), withGold(0.7, {}), withGold(0.7, {})).bestSingle, "E1", "ties go to E1");
});

// ---------------------------------------------------------------------------------------------------------------
// The Phase 1 gate
// ---------------------------------------------------------------------------------------------------------------

const retrieval = (overrides: Partial<GateRetrievalInput> = {}): GateRetrievalInput => ({ split: "test", embedder: "gemini", goldInPack: 0.8, answerable: 60, unverifiedItems: 0, ...overrides });
const citations = (overrides: Partial<GateCitationInput> = {}): GateCitationInput => ({
  split: "test", embedder: "gemini", generator: "gemini", judged: 40, supported: 36, unjudged: 0, unverifiedItems: 0, ...overrides,
});

test("the gate: GO only with live, verified, fully judged test results meeting both thresholds", () => {
  assert.equal(phaseOneGate(retrieval(), citations()).decision, "GO");
  assert.equal(phaseOneGate(retrieval({ goldInPack: 0.74 }), citations()).decision, "NO-GO");
  assert.equal(phaseOneGate(retrieval(), citations({ supported: 33 })).decision, "NO-GO", "33/40 = 0.825 < 0.85");
  assert.equal(phaseOneGate(retrieval({ goldInPack: 0.75 }), citations({ supported: 34 })).decision, "GO", "thresholds are inclusive");
  for (const [label, decision] of [
    ["fake embeddings", phaseOneGate(retrieval({ embedder: "fake" }), citations())],
    ["unverified items", phaseOneGate(retrieval({ unverifiedItems: 3 }), citations())],
    ["unjudged citations", phaseOneGate(retrieval(), citations({ unjudged: 1 }))],
    ["fake generator", phaseOneGate(retrieval(), citations({ generator: "fake" }))],
    ["dev split without interim", phaseOneGate(retrieval({ split: "dev" }), citations({ split: "dev" }))],
    ["missing audit", phaseOneGate(retrieval(), null)],
    ["missing retrieval", phaseOneGate(null, citations())],
  ] as const) assert.equal(decision.decision, "INCOMPLETE", label);
  const interim = phaseOneGate(retrieval({ split: "dev" }), citations({ split: "dev" }), true);
  assert.deepEqual([interim.decision, interim.interim], ["GO", true]);
  assert.equal(phaseOneGate(retrieval({ embedder: "fake", goldInPack: 0.1 }), citations()).decision, "INCOMPLETE", "preconditions win over thresholds");
});

// ---------------------------------------------------------------------------------------------------------------
// Pacing and budgets
// ---------------------------------------------------------------------------------------------------------------

function fakeClock(): Clock & { sleeps: number[] } {
  let now = 0;
  const sleeps: number[] = [];
  return { now: () => now, sleep: async (ms) => { sleeps.push(ms); now += ms; }, sleeps };
}

test("the pacer admits units per sliding minute and refuses to exceed the budget without waiting", async () => {
  const clock = fakeClock();
  const pacer = new Pacer({ label: "items", perMinute: 50, budget: 120, clock });
  await pacer.acquire(50);
  await pacer.acquire(50);
  assert.deepEqual(clock.sleeps, [60_000], "the second batch waits for the window");
  await assert.rejects(pacer.acquire(30), BudgetExhaustedError);
  assert.equal(pacer.used, 100);
  assert.deepEqual(clock.sleeps, [60_000], "a refused batch never waits");
  await pacer.acquire(20);
  assert.equal(pacer.fits(1), false);
  await assert.rejects(pacer.acquire(51), RangeError, "a batch larger than the pace is a caller error");
  assert.deepEqual(estimatePace(597, 50, 100), { units: 597, calls: 12, minutes: 11 });
  assert.deepEqual(estimatePace(0, 50, 100), { units: 0, calls: 0, minutes: 0 });
});

test("ensureEmbeddings caches each batch, skips cached texts, and waits once on a 429", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "t0054-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cache = new JsonlCache(join(dir, "cache.jsonl"), VectorSchema);
  const clock = fakeClock();
  const calls: number[] = [];
  let throwOnce = true;
  const embedder: BatchEmbedder = {
    kind: "fake", model: "m",
    embed: async (texts) => {
      if (throwOnce) { throwOnce = false; throw new EmbeddingRateLimitedError(35_000); }
      calls.push(texts.length);
      return texts.map((text) => bagOfWordsVector(text));
    },
  };
  const requests = Array.from({ length: 7 }, (_, index) => ({ key: `k${index % 6}`, text: `text ${index % 6}` }));
  const stats = await ensureEmbeddings(requests, { embedder, cache, pacer: new Pacer({ label: "items", perMinute: 4, budget: 100, clock }), batchSize: 100 });
  assert.deepEqual(calls, [4, 2], "batches are capped at the pace; the duplicate key is sent once");
  assert.deepEqual(clock.sleeps, [35_000, 25_000], "the 429 delay, then the rest of the window");
  assert.equal(stats.embedded, 6);
  assert.equal(new JsonlCache(join(dir, "cache.jsonl"), VectorSchema).size, 6, "persisted");
  const again = await ensureEmbeddings(requests, { embedder, cache, pacer: new Pacer({ label: "items", perMinute: 4, budget: 0, clock }), batchSize: 100 });
  assert.equal(again.embedded, 0, "everything cached: no budget needed");

  const always: BatchEmbedder = { kind: "fake", model: "m", embed: async () => { throw new EmbeddingRateLimitedError(1_000); } };
  await assert.rejects(ensureEmbeddings([{ key: "new", text: "new" }], { embedder: always, cache, pacer: new Pacer({ label: "items", perMinute: 4, budget: 10, clock }), batchSize: 10 }), RateLimitStopError);
});

// ---------------------------------------------------------------------------------------------------------------
// Caches
// ---------------------------------------------------------------------------------------------------------------

test("the JSONL cache survives a torn last line and validates values", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "t0054-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "c.jsonl");
  const cache = new JsonlCache(path, z.object({ text: z.string().nullable() }));
  cache.set("a", { text: "x" });
  cache.set("b", { text: null });
  appendFileSync(path, '{"k":"c","v":{"te');
  const reloaded = new JsonlCache(path, z.object({ text: z.string().nullable() }));
  assert.equal(reloaded.size, 2);
  assert.deepEqual(reloaded.get("b"), { text: null });
  assert.throws(() => new JsonlCache(join(dir, "v.jsonl"), VectorSchema).set("x", [Number.NaN]));
});

test("embedding cache keys depend on space, model, template and exact text", () => {
  const key = embeddingCacheKey(GEMINI_EMBEDDING_SPACE, "gemini-embedding-2", "query", "task: search result | query: q");
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.equal(embeddingCacheKey(GEMINI_EMBEDDING_SPACE, "gemini-embedding-2", "query", "task: search result | query: q"), key);
  assert.notEqual(embeddingCacheKey(GEMINI_EMBEDDING_SPACE, "fake-bow-v1", "query", "task: search result | query: q"), key);
  assert.notEqual(embeddingCacheKey(GEMINI_EMBEDDING_SPACE, "gemini-embedding-2", "document", "task: search result | query: q"), key);
  assert.notEqual(embeddingCacheKey({ id: "other@768" }, "gemini-embedding-2", "query", "task: search result | query: q"), key);
  assert.notEqual(embeddingCacheKey(GEMINI_EMBEDDING_SPACE, "gemini-embedding-2", "query", "task: search result | query: q "), key);
  assert.match(templateId("document"), /^document:[a-f0-9]{12}$/);
  assert.notEqual(templateId("document").slice(-12), templateId("query").slice(-12));
});

test("the fake embedder is deterministic, unit length and ignores the shipped prefixes", async () => {
  const [a, b] = await fakeEmbedder().embed(["task: search result | query: phonon thermal conductivity", "title: T | text: header\nphonon thermal conductivity"]);
  assert.equal(a.length, 768);
  assert.ok(Math.abs(Math.hypot(...a) - 1) < 1e-5);
  assert.deepEqual(a, bagOfWordsVector("task: search result | query: phonon thermal conductivity"));
  const dot = a.reduce((sum, x, index) => sum + x * b[index], 0);
  assert.ok(dot > 0.5, `shared words dominate (cosine ${dot})`);
});

// ---------------------------------------------------------------------------------------------------------------
// Command line, split guard and sampling
// ---------------------------------------------------------------------------------------------------------------

test("arguments: unknown options and missing values are errors", () => {
  const parsed = parseArgs(["run", "--live", "--limit", "5", "--out=x/"], { live: "flag", limit: "value", out: "value" });
  assert.deepEqual([parsed.positional, [...parsed.flags], parsed.values.get("limit"), parsed.values.get("out")], [["run"], ["live"], "5", "x/"]);
  assert.throws(() => parseArgs(["--lmit", "5"], { limit: "value" }), UsageError);
  assert.throws(() => parseArgs(["--limit"], { limit: "value" }), UsageError);
  assert.throws(() => parseArgs(["--limit", "--live"], { limit: "value", live: "flag" }), UsageError);
});

test("the test split needs --i-have-verified; dev is the default", () => {
  assert.equal(resolveSplit(undefined, false), "dev");
  assert.equal(resolveSplit("test", true), "test");
  assert.throws(() => resolveSplit("test", false), /i-have-verified/);
  assert.throws(() => resolveSplit("train", true), UsageError);
});

test("Phase 1 evaluates ask items; the generation sample is deterministic and covers every category", () => {
  const items = loadBenchmarkItems("dev");
  const { evaluated, skippedModes } = phaseOneItems(items);
  assert.ok(evaluated.every((item) => item.mode === "ask"));
  assert.equal(evaluated.length + Object.values(skippedModes).reduce((sum, count) => sum + count, 0), items.length);
  const sample = stratifiedSample(evaluated, 20);
  assert.equal(sample.length, 20);
  assert.deepEqual(stratifiedSample([...evaluated].reverse(), 20).map((item) => item.id), sample.map((item) => item.id), "independent of input order");
  assert.deepEqual(new Set(sample.map((item) => item.category)), new Set(evaluated.map((item) => item.category)));
  assert.ok(new Set(sample.map((item) => item.papers[0].arxivId)).size >= 3, "papers mix");
  assert.equal(stratifiedSample(evaluated, 500).length, evaluated.length);
});

// ---------------------------------------------------------------------------------------------------------------
// Corpus and page ranges
// ---------------------------------------------------------------------------------------------------------------

test("the corpus table matches the fixtures, and element-fixture builds are valid doc-v1 content", () => {
  const corpus = loadCorpus();
  assert.deepEqual(corpus.map((paper) => `${paper.key}:${paper.split}`), [
    "2609.00505v1:dev", "2609.00512v1:dev", "2609.00558v1:dev", "2609.00622v1:dev", "2609.00536v1:test", "2609.00693v1:test",
  ]);
  const paper = corpus[2];
  const build = buildFromElementFixture(paper);
  assert.ok(DocumentContentSchema.safeParse({ pages: build.pages, elements: build.elements, relations: [] }).success);
  const set = chunkBuild(paper, build);
  assert.ok(set.children.length > 0 && set.children[0].contextHeader.startsWith(paper.title.slice(0, 20)));
});

test("element ranges map to page offsets; evidence items count only the text they contain", () => {
  assert.deepEqual(elementRangeOnPages("p", [{ page: 2, start: 100, end: 200 }], 10, 20), [r(2, 110, 120)]);
  assert.deepEqual(elementRangeOnPages("p", [{ page: 2, start: 100, end: 200 }, { page: 3, start: 0, end: 5 }], 10, 20), [r(2, 100, 200), r(3, 0, 5)]);
  const element: DocumentElement = {
    id: "el_000001", ordinal: 1, kind: "paragraph", sectionPath: [], text: "First sentence here. Second sentence there.",
    pdfSpans: [{ page: 1, start: 50, end: 93 }], boxes: [], location: { status: "exact", confidence: 1 }, source: "pdf",
  };
  const lookup: CorpusLookup = {
    textOf: noText, paperOfVersion: new Map(), versionOfPaper: new Map(),
    builds: new Map([["b", { paper: "p", elements: new Map([[element.id, element]]), pieces: new Map([[element.id, [{ start: 0, end: 20 }, { start: 21, end: 43 }]]]) }]]),
  };
  const item = (text: string): EvidenceItem => ({ id: "E1", kind: "paper_text", origin: "paper", paperVersionId: "00000000-0000-4000-8000-000000000001", buildId: "b", elementIds: [element.id], sectionPath: [], pages: [1], text, retrieval: { sources: ["fts"] } });
  assert.deepEqual(evidenceItemRanges(item("Second sentence there."), lookup), [r(1, 71, 93)], "one window of the paragraph");
  assert.deepEqual(evidenceItemRanges(item(`Intro.\n\n${element.text}`), lookup), [r(1, 50, 93)], "the whole element");
  assert.deepEqual(evidenceItemRanges(item("Unrelated text."), lookup), []);
});

// ---------------------------------------------------------------------------------------------------------------
// Audit sheet
// ---------------------------------------------------------------------------------------------------------------

test("CSV round-trips commas, quotes and newlines", () => {
  assert.deepEqual(parseCsv('a,"b,c","d ""e""\nf"\r\ng,,\n'), [["a", "b,c", 'd "e"\nf'], ["g", "", ""]]);
  assert.throws(() => parseCsv('"open'), /Unterminated/);
});

test("the audit sheet lists shown citations only and scores owner judgements strictly", () => {
  const message: AuditItem["message"] = {
    id: "00000000-0000-4000-8000-000000000002", outcome: "answered",
    blocks: [
      { type: "paper_claim", text: 'It says "x", really.', citations: [
        { evidenceId: "E1", quote: "a quote, with comma", status: "element_only", paperVersionId: "00000000-0000-4000-8000-000000000001", elementIds: ["el_000001"] },
        { evidenceId: "E2", quote: "not in the evidence", status: "rejected", reason: "quote_not_found", elementIds: [] },
      ] },
      { type: "background", text: "General." },
    ],
  };
  const rows = auditRows([{ id: "i1", category: "direct_fact", question: "Q?", shortAnswer: "A.", message, goldOverlap: [[true, null], []] }]);
  assert.deepEqual(rows.map((row) => row.row_type), ["answer", "citation"]);
  assert.equal(rows[1].quote_overlaps_gold, "yes");
  const parsed = parseAuditCsv(toCsv(rows));
  assert.deepEqual(parsed, rows);
  assert.equal(scoreAudit(parsed).unjudged, 1);
  parsed[0].owner_correctness = "2";
  parsed[1].owner_support = "Partial";
  const scored = scoreAudit(parsed);
  assert.deepEqual([scored.answersJudged, scored.meanCorrectness, scored.partial, scored.supportPrecision, scored.unjudged], [1, 2, 1, 0, 0], "partial is not supported");
  parsed[1].owner_support = "maybe";
  assert.deepEqual(scoreAudit(parsed).invalid, [{ row: 3, column: "owner_support", value: "maybe" }]);
  assert.throws(() => parseAuditCsv("wrong,header\n"), /header/);
});

// ---------------------------------------------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------------------------------------------

const pack: EvidencePack = {
  items: [{ id: "E1", kind: "paper_text", origin: "paper", paperVersionId: "00000000-0000-4000-8000-000000000001", buildId: "00000000-0000-4000-8000-000000000003", elementIds: ["el_000001"], sectionPath: [], pages: [1], text: "The lattice thermal conductivity is strongly anisotropic. It reaches 3 W/mK.", retrieval: { sources: ["fts"], fusedRank: 1 } }],
  tokenEstimate: 20, truncated: false, indexVersionIds: [],
};

test("the shared request core sends the app's request and maps failures", async () => {
  const body = buildResearchAnswerRequest({ question: "Q?", pack });
  const sent: Array<{ url: string; init: RequestInit }> = [];
  const ok = await requestResearchAnswerText({
    apiKey: "test-key", model: "gemini-x", body,
    send: async (url, init) => { sent.push({ url, init }); return Response.json({ candidates: [{ content: { parts: [{ text: "{}" }] } }] }); },
  });
  assert.equal(ok, "{}");
  assert.equal(sent[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent");
  assert.deepEqual(sent[0].init.headers, { "Content-Type": "application/json", "x-goog-api-key": "test-key" });
  assert.equal(sent[0].init.body, JSON.stringify(body));
  assert.ok(sent[0].init.signal instanceof AbortSignal);
  assert.equal(RESEARCH_ANSWER_TIMEOUT_MS, 45_000);
  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(requestResearchAnswerText({ apiKey: "k", model: "m", body, send: async () => new Response("", { status: 429 }) }), (error: unknown) => error instanceof GeminiProviderError && error.status === 429);
  } finally {
    console.error = originalError;
  }
});

test("the eval default model is the app's default model", () => {
  const source = readFileSync(new URL("../src/lib/gemini.ts", import.meta.url), "utf8");
  assert.equal(/const DEFAULT_GEMINI_MODEL = "([^"]+)"/.exec(source)?.[1], EVAL_DEFAULT_GEMINI_MODEL);
});

test("generations are cached for live generators; a 429 stops the run; the fake answers in schema", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "t0054-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cache = new JsonlCache(join(dir, "g.jsonl"), GenerationCacheValueSchema);
  let calls = 0;
  const live: Generator = { kind: "gemini", model: "m", generate: async () => { calls += 1; return "text"; } };
  const counter = { calls: 0, cached: 0 };
  const generate = cachedGenerate(live, cache, new Pacer({ label: "calls", perMinute: 10, budget: 5, clock: fakeClock() }), counter);
  const body = buildResearchAnswerRequest({ question: "What is the thermal conductivity?", pack });
  assert.equal(await generate(body), "text");
  assert.equal(await generate(body), "text");
  assert.deepEqual([calls, counter.calls, counter.cached], [1, 1, 1]);
  const limited: Generator = { kind: "gemini", model: "m2", generate: async () => { throw new GeminiProviderError(429); } };
  await assert.rejects(cachedGenerate(limited, cache, new Pacer({ label: "calls", perMinute: 10, budget: 5, clock: fakeClock() }), counter)(body), RateLimitStopError);

  const text = await fakeGenerator().generate(body);
  const answer = ResearchAnswerSchema.parse(JSON.parse(text ?? ""));
  assert.equal(answer.blocks[0].type, "paper_claim");
  assert.ok(answer.blocks[0].type === "paper_claim" && pack.items[0].text.includes(answer.blocks[0].citations[0].quote), "quotes are copied from the evidence");
});

test("abstention: strict recall counts insufficient_evidence; a partial answer naming what is missing is counted separately (F103)", () => {
  const record = (id: string, expectAbstention: boolean, outcome: GenerationRecord["outcome"], notAddressed?: string): GenerationRecord => ({
    id, category: expectAbstention ? "unanswerable" : "direct_fact", question: "Q?", shortAnswer: "A.", expectAbstention, verified: true,
    packItems: 8, weakRetrieval: false, outcome, calls: 1, repair: "none", warning: null,
    citations: { generated: 0, shown: 0, verified: 0, elementOnly: 0, unlocated: 0, rejected: 0 },
    downgradedClaims: 0, supportUnverifiedBlocks: 0, generationMs: 10, goldOverlap: [[]],
    message: { id: "00000000-0000-4000-8000-000000000003", outcome, blocks: [{ type: "uncertainty", text: "Not covered." }], ...(notAddressed ? { notAddressed } : {}) },
  });
  const { abstention } = summarizeGeneration([
    record("u1", true, "insufficient_evidence"),
    record("u2", true, "partial", "The paper makes no comparison with measured data."),
    record("u3", true, "partial"),
    record("u4", true, "answered"),
    record("a1", false, "partial", "Part of the question is not covered."),
  ]);
  assert.deepEqual([abstention.unanswerable, abstention.abstained, abstention.recall], [4, 1, 0.25], "strict reading unchanged");
  assert.deepEqual([abstention.flaggedPartial, abstention.recallIncludingFlagged], [1, 0.5]);
  assert.equal(abstention.falseAbstentions, 0, "a partial answer on an answerable item is never a false abstention");
});
