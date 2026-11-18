import assert from "node:assert/strict";
import test from "node:test";
import { RETRIEVAL_CONFIG, retrievalConfigHash } from "../src/lib/retrieval/config.ts";
import {
  applyRankBonuses, bonusFor, candidatesOverlap, dedupeByElementOverlap, interleaveByPaper, reciprocalRankFusion, sourcesOf,
  type FusionCandidate, type MergedHit, type ProvenancePiece,
} from "../src/lib/retrieval/fuse.ts";
import { parseReferences, routeQuery } from "../src/lib/retrieval/route-query.ts";

// ---------------------------------------------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------------------------------------------

const route = (question: string, paperCount = 1) => routeQuery(question, { paperCount });

test("router: equation references become (N) labels and route as structural + math", () => {
  const r = route("What does Eq. 3 define?");
  assert.deepEqual(r.categories, ["structural", "math"]);
  assert.equal(r.primary, "structural");
  assert.deepEqual(r.labels, ["(3)"]);
  assert.equal(r.includeReferences, false);
  assert.deepEqual(route("Compare equations (2.1) and (S6b)").labels, ["(2.1)", "(s6b)"]);
  assert.deepEqual(route("Derive Eqs. (3), (4) and 5").labels, ["(3)", "(4)", "(5)"]);
  // The digits of a reference do not make a question quantitative.
  assert.ok(!route("What does Eq. 3 define?").categories.includes("quantitative"));
});

test("router: tables, figures, theorems, sections and appendices", () => {
  const r = route("What do Table 2 and Fig. 3a show?");
  assert.deepEqual(r.labels, ["table 2", "figure 3"]);
  assert.deepEqual(r.categories, ["structural", "quantitative"]);
  assert.deepEqual(route("Summarize Tables I and IV").labels, ["table i", "table iv"]);
  assert.deepEqual(route("What is in FIG. S1?").labels, ["figure s1"]);
  assert.deepEqual(route("State Theorem 1").labels, ["theorem 1"]);
  const section = route("What does Section 3.2 argue?");
  assert.equal(section.primary, "structural");
  assert.deepEqual(section.references, [{ kind: "section", text: "Section 3.2", labels: [] }]);
  assert.deepEqual(route("See Appendix B").references.map((reference) => reference.kind), ["appendix"]);
  // Words that only look like labels are not references.
  assert.deepEqual(route("Is the table in the appendix complete?").references, []);
  assert.deepEqual(route("Are the results equal?").references, []);
});

test("router: references are searched only for citations and reference numbers (§6.2)", () => {
  const bracket = route("What does [12] propose?");
  assert.equal(bracket.includeReferences, true);
  assert.deepEqual(bracket.labels, ["[12]", "12."]);
  assert.deepEqual(route("Which works are cited in [3, 7]?").labels, ["[3]", "3.", "[7]", "7."]);
  // "Ref. [12]" is one reference.
  assert.deepEqual(parseReferences("See Ref. [12] for details").map((reference) => reference.text), ["[12]"]);
  assert.deepEqual(route("What is reference 4 about?").labels, ["[4]", "4."]);
  assert.equal(route("Which papers do the authors cite for attention?").includeReferences, true);
  assert.equal(route("What reference model do they compare against?").includeReferences, false);
  assert.equal(route("Why does the method need warmup?").includeReferences, false);
});

test("router: quantitative, math, limitations, comparison and general categories with their priors", () => {
  const quantitative = route("What accuracy does the model reach on ImageNet?");
  assert.deepEqual(quantitative.categories, ["quantitative"]);
  assert.deepEqual(quantitative.bonuses, RETRIEVAL_CONFIG.rankBonuses.quantitative);
  assert.deepEqual(route("How does ResNet-50 compare?").categories, ["quantitative"]);
  assert.deepEqual(route("Explain the gradient of λ with respect to W_q").categories, ["math"]);
  assert.deepEqual(route("Why is \\alpha needed?").bonuses, RETRIEVAL_CONFIG.rankBonuses.math);
  assert.deepEqual(route("What are the main limitations?").categories, ["limitations"]);
  const general = route("Why does the method need warmup?");
  assert.deepEqual(general.categories, ["general"]);
  assert.deepEqual(general.bonuses, []);
  const comparison = route("How do the two methods differ?", 2);
  assert.deepEqual(comparison.categories, ["comparison"]);
  assert.equal(comparison.primary, "comparison");
  // Deterministic.
  assert.deepEqual(route("What does Table 2 report about BLEU?"), route("What does Table 2 report about BLEU?"));
});

test("config: the hash is stable, canonical and changes with any parameter", () => {
  assert.match(retrievalConfigHash(), /^sha256:[0-9a-f]{64}$/);
  assert.equal(retrievalConfigHash(), retrievalConfigHash({ ...RETRIEVAL_CONFIG }));
  assert.notEqual(retrievalConfigHash(), retrievalConfigHash({ ...RETRIEVAL_CONFIG, rrfK: 61 }));
  assert.equal(RETRIEVAL_CONFIG.rrfK, 60);
  assert.equal(RETRIEVAL_CONFIG.denseLimit, 30);
  assert.equal(RETRIEVAL_CONFIG.ftsLimit, 30);
  assert.equal(RETRIEVAL_CONFIG.fusionPool, 40);
  assert.ok(Object.isFrozen(RETRIEVAL_CONFIG));
});

// ---------------------------------------------------------------------------------------------------------------
// Fusion
// ---------------------------------------------------------------------------------------------------------------

test("RRF: Σ 1/(k + rank) over the lists, with deterministic ties", () => {
  const fused = reciprocalRankFusion([
    { retriever: "dense", chunkIds: ["a", "b", "c"] },
    { retriever: "fts_english", chunkIds: ["b", "d"] },
    { retriever: "fts_simple", chunkIds: ["d", "b", "d"] },
  ], 60);
  assert.deepEqual(fused.map((entry) => entry.chunkId), ["b", "d", "a", "c"]);
  const b = fused[0];
  assert.equal(b.rrfScore, 1 / 62 + 1 / 61 + 1 / 62);
  assert.deepEqual(b.ranks, { dense: 2, fts_english: 1, fts_simple: 2 });
  // A repeated ID keeps its first rank in a list.
  assert.deepEqual(fused[1].ranks, { fts_english: 2, fts_simple: 1 });
  // Equal scores: the better single rank, then the earlier list, then the ID.
  const tie = reciprocalRankFusion([{ retriever: "dense", chunkIds: ["y", "x"] }, { retriever: "fts_english", chunkIds: ["x", "y"] }], 60);
  assert.deepEqual(tie.map((entry) => entry.chunkId), ["x", "y"]);
  assert.deepEqual(reciprocalRankFusion([], 60), []);
});

const BUILD = "b1";
const piece = (chunkId: string, elementId: string, elementStart: number, elementEnd: number, ordinal = Number(elementId.slice(-2))): ProvenancePiece => ({
  chunkId, elementId, chunkStart: 0, chunkEnd: elementEnd - elementStart, elementStart, elementEnd, elementOrdinal: ordinal, elementKind: "paragraph",
  pdfSpans: [{ page: 1, start: elementStart, end: elementEnd }],
});

function candidate(chunkId: string, position: number, pieces: ProvenancePiece[], overrides: Partial<FusionCandidate> = {}): FusionCandidate {
  return {
    chunkId, indexVersionId: "iv1", paperVersionId: "pv1", buildId: BUILD, kind: "text", chunkOrdinal: position, sectionTitles: ["2 Method"],
    text: `text of ${chunkId}`, pieces, parentChunkId: "parent1", position, pinned: false, rrfScore: 1 / (60 + position), ranks: { dense: position },
    ...overrides,
  };
}

test("dedup: shared element with overlapping ranges merges (union of sources, best rank); disjoint ranges do not", () => {
  const first = candidate("c1", 3, [piece("c1", "el_000010", 0, 120)], { chunkOrdinal: 1, text: "Alpha beta gamma. Delta epsilon zeta.", ranks: { dense: 3 } });
  const second = candidate("c2", 1, [piece("c2", "el_000010", 100, 220)], { chunkOrdinal: 2, text: "Delta epsilon zeta. Eta theta iota.", ranks: { fts_simple: 1 }, matchedTerms: 2 });
  const disjoint = candidate("c3", 2, [piece("c3", "el_000010", 220, 300)], { chunkOrdinal: 3 });
  assert.equal(candidatesOverlap(first, second), true);
  assert.equal(candidatesOverlap(second, disjoint), false);
  assert.equal(candidatesOverlap(first, { ...second, buildId: "other" }), false);

  const merged = dedupeByElementOverlap([first, second, disjoint]);
  assert.equal(merged.length, 2);
  const [top, rest] = merged;
  assert.deepEqual(top.chunkIds, ["c1", "c2"]);
  assert.equal(top.position, 1);
  assert.deepEqual(top.ranks, { dense: 3, fts_simple: 1 });
  assert.deepEqual(sourcesOf(top.ranks), ["dense", "fts"]);
  assert.equal(top.text, "Alpha beta gamma. Delta epsilon zeta. Eta theta iota.");
  assert.equal(top.pieces.length, 2);
  assert.equal(top.matchedTerms, 2);
  assert.deepEqual(rest.chunkIds, ["c3"]);
});

test("dedup: transitive, keeps a special kind and pinned status, never merges across builds", () => {
  const a = candidate("a", 4, [piece("a", "el_000001", 0, 50)], { chunkOrdinal: 1 });
  const b = candidate("b", 2, [piece("b", "el_000001", 40, 90), piece("b", "el_000002", 0, 30)], { kind: "equation", pinned: true, ranks: { label: 1 }, chunkOrdinal: 2 });
  const c = candidate("c", 3, [piece("c", "el_000002", 20, 60)], { chunkOrdinal: 3 });
  const other = candidate("d", 1, [piece("d", "el_000001", 0, 50)], { buildId: "b2" });
  const merged = dedupeByElementOverlap([a, b, c, other]);
  assert.deepEqual(merged.map((hit) => hit.chunkIds), [["d"], ["a", "b", "c"]]);
  assert.equal(merged[1].kind, "equation");
  assert.equal(merged[1].pinned, true);
  assert.deepEqual(sourcesOf(merged[1].ranks), ["dense", "structural"]);
});

const hit = (id: string, position: number, overrides: Partial<MergedHit> = {}): MergedHit => ({
  ...candidate(id, position, [piece(id, `el_0000${String(position).padStart(2, "0")}`, 0, 10)]),
  chunkIds: [id], parentChunkIds: [], bonus: 0, ...overrides,
});

test("rank bonuses: +3 moves a table from place 5 to place 2; the largest rule applies, not a sum; pinned stay first", () => {
  const rules = RETRIEVAL_CONFIG.rankBonuses.quantitative ?? [];
  const hits = [
    hit("pin", 1, { pinned: true }), hit("h2", 2), hit("h3", 3), hit("h4", 4),
    hit("table", 5, { kind: "table", sectionTitles: ["4 Results"] }), hit("h6", 6),
  ];
  assert.equal(bonusFor(hits[4], rules), 3);
  assert.equal(bonusFor(hit("x", 1, { sectionTitles: ["5 Experimental Results"] }), rules), 3);
  assert.equal(bonusFor(hit("x", 1), rules), 0);
  const ordered = applyRankBonuses(hits, rules);
  assert.deepEqual(ordered.map((item) => item.chunkIds[0]), ["pin", "table", "h2", "h3", "h4", "h6"]);
  assert.equal(ordered[1].bonus, 3);
  // A pinned hit gets no bonus and is never overtaken.
  assert.equal(applyRankBonuses([hit("pin", 1, { pinned: true, kind: "table" }), hit("t", 2, { kind: "table" })], rules)[0].chunkIds[0], "pin");
  assert.deepEqual(applyRankBonuses(hits, []).map((item) => item.chunkIds[0]), ["pin", "h2", "h3", "h4", "table", "h6"]);
});

test("comparison: hits after the pinned ones alternate between papers, best paper first", () => {
  const hits = [
    hit("pin", 1, { pinned: true, paperVersionId: "p2" }), hit("a1", 2, { paperVersionId: "p1" }), hit("a2", 3, { paperVersionId: "p1" }),
    hit("a3", 4, { paperVersionId: "p1" }), hit("b1", 5, { paperVersionId: "p2" }),
  ];
  assert.deepEqual(interleaveByPaper(hits).map((item) => item.chunkIds[0]), ["pin", "a1", "b1", "a2", "a3"]);
});
