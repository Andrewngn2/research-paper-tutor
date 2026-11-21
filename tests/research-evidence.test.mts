import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { EvidencePackSchema } from "../src/lib/research/contracts.ts";
import {
  EvidenceAuthorizationError, assembleEvidencePack, estimateTokens, joinOverlapping,
  type EvidenceAssemblyInput, type PaperEvidenceCandidate, type SelectionEvidence,
} from "../src/lib/retrieval/evidence.ts";

const PAPER = "11111111-1111-4111-8111-111111111111";
const PAPER_B = "66666666-6666-4666-8666-666666666666";
const FOREIGN = "99999999-9999-4999-8999-999999999999";
const BUILD = "22222222-2222-4222-8222-222222222222";
const BUILD_B = "77777777-7777-4777-8777-777777777777";
const INDEX = "33333333-3333-4333-8333-333333333333";

const el = (ordinal: number) => `el_${String(ordinal).padStart(6, "0")}`;

function candidate(ordinal: number, rank: number | undefined, overrides: Partial<PaperEvidenceCandidate> = {}): PaperEvidenceCandidate {
  return {
    kind: "paper_text",
    paperVersionId: PAPER,
    buildId: BUILD,
    elementIds: [el(ordinal)],
    sectionPath: ["3 Results"],
    pages: [2],
    text: `Paragraph ${ordinal} of the paper.`,
    retrieval: { sources: ["dense"], ...(rank === undefined ? {} : { fusedRank: rank }) },
    ordinal,
    ...overrides,
  };
}

const input = (overrides: Partial<EvidenceAssemblyInput>): EvidenceAssemblyInput => ({ authorizedPaperVersionIds: [PAPER, PAPER_B], indexVersionIds: [INDEX], candidates: [], ...overrides });

function assemble(overrides: Partial<EvidenceAssemblyInput>) {
  const result = assembleEvidencePack(input(overrides));
  assert.ok(result.pack, "expected a pack");
  return { ...result, pack: result.pack };
}

test("retrieved items are ordered by paper, then reading order, and numbered E1..En", () => {
  const { pack } = assemble({
    candidates: [
      candidate(12, 1),
      candidate(2, 2, { sectionPath: [], pages: [1] }),
      candidate(30, 3, { paperVersionId: PAPER_B, buildId: BUILD_B }),
      candidate(8, 4, { kind: "table", label: "Table 1", sectionPath: ["2 Method"], pages: [1] }),
    ],
  });
  assert.deepEqual(pack.items.map((item) => [item.id, item.elementIds[0], item.paperVersionId === PAPER ? "A" : "B"]), [
    ["E1", "el_000002", "A"], ["E2", "el_000008", "A"], ["E3", "el_000012", "A"], ["E4", "el_000030", "B"],
  ]);
  assert.equal(pack.items[1].label, "Table 1");
  assert.equal(pack.truncated, false);
  assert.deepEqual(pack.indexVersionIds, [INDEX]);
  assert.ok(EvidencePackSchema.safeParse(pack).success);
});

test("the explain-equation fixture's order follows from the rules: S0, its neighbor, retrieved, then notes", async () => {
  const expected = EvidencePackSchema.parse(JSON.parse(await readFile(new URL("../fixtures/research/contracts/evidence-pack.valid.explain-equation.json", import.meta.url), "utf8")));
  const [s0, neighbor, retrieved, note] = expected.items;
  const asSelection: SelectionEvidence = { ...s0, buildId: BUILD };
  const asCandidate = (item: typeof neighbor, ordinal: number): PaperEvidenceCandidate => ({ ...item, kind: "paper_text", buildId: BUILD, ordinal });
  const { pack } = assemble({
    selection: { item: asSelection, neighbors: [asCandidate(neighbor, 6)] },
    candidates: [asCandidate(retrieved, 4)],
    notes: [{ paperVersionId: PAPER, text: note.text, sectionPath: note.sectionPath, pages: note.pages }],
  });
  const strip = ({ id, kind, origin, elementIds, text, latex, label, retrieval }: (typeof pack.items)[number]) => ({ id, kind, origin, elementIds, text, latex, label, retrieval });
  assert.deepEqual(pack.items.map(strip), expected.items.map(strip));
  assert.equal(pack.items[0].latex, s0.latex, "LaTeX passes through verbatim");
});

test("dedupe merges overlapping elements of one build with the best rank, all sources and an overlap-joined text", () => {
  const { pack } = assemble({
    candidates: [
      candidate(10, 5, { elementIds: [el(10)], text: "First sentence here. Shared middle sentence." }),
      candidate(10, 2, { elementIds: [el(10), el(11)], text: "Shared middle sentence. Last sentence there.", retrieval: { sources: ["fts"], fusedRank: 2 } }),
      candidate(10, 3, { buildId: BUILD_B, paperVersionId: PAPER_B, text: "Same element id in another build." }),
    ],
  });
  assert.equal(pack.items.length, 2);
  const merged = pack.items.find((item) => item.buildId === BUILD);
  assert.deepEqual(merged?.elementIds, [el(10), el(11)]);
  assert.deepEqual(merged?.retrieval, { sources: ["dense", "fts"], fusedRank: 2 });
  assert.equal(merged?.text, "First sentence here. Shared middle sentence. Last sentence there.");
});

test("joinOverlapping prefers containment, then a suffix/prefix overlap in either order, else a newline", () => {
  assert.equal(joinOverlapping("abc def ghi jkl", "def ghi"), "abc def ghi jkl");
  assert.equal(joinOverlapping("Shared middle part.", "Before. Shared middle part."), "Before. Shared middle part.");
  assert.equal(joinOverlapping("tail of the second one", "head text, tail of the"), "head text, tail of the second one");
  assert.equal(joinOverlapping("unrelated one", "unrelated two"), "unrelated one\nunrelated two");
});

test("a retrieved candidate overlapping a required neighbor merges into the neighbor, and S0 is never rewritten", () => {
  const selection: SelectionEvidence = { paperVersionId: PAPER, buildId: BUILD, elementIds: [el(7)], sectionPath: ["2 Method"], pages: [1], label: "Eq. (1)", text: "w_t = w_{t-1} p", retrieval: { sources: ["selection"] } };
  const { pack } = assemble({
    selection: { item: selection, neighbors: [candidate(6, undefined, { retrieval: { sources: ["neighbor"] } })] },
    candidates: [candidate(6, 1), candidate(7, 2, { text: "The enclosing paragraph with the equation." })],
  });
  assert.deepEqual(pack.items.map((item) => [item.id, item.elementIds.join("+"), item.retrieval.sources.join("+")]), [
    ["S0", el(7), "selection"], ["E1", el(6), "dense+neighbor"], ["E2", el(7), "dense"],
  ]);
  assert.equal(pack.items[0].text, selection.text);
});

test("parent expansion replaces two or more paper_text children of a bounded parent", () => {
  const parent = { id: "parent-3", ordinal: 10, elementIds: [el(10), el(11), el(12)], sectionPath: ["3 Results"], pages: [2], text: "Whole results section text." };
  const { pack } = assemble({
    candidates: [
      candidate(11, 1, { parent }),
      candidate(12, 3, { parent }),
      candidate(13, 2, { kind: "equation", latex: "x^2", label: "Eq. (2)", parent }),
      candidate(20, 4, { parent: { ...parent, id: "parent-4", ordinal: 20, elementIds: [el(20), el(21)] } }),
    ],
  });
  assert.deepEqual(pack.items.map((item) => [item.text, item.retrieval.fusedRank]), [
    ["Whole results section text.", 1],
    ["Paragraph 13 of the paper.", 2],
    ["Paragraph 20 of the paper.", 4],
  ]);
  assert.deepEqual(pack.items[0].elementIds, [el(10), el(11), el(12)]);
  assert.equal(pack.items[1].latex, "x^2", "equation children keep their own item");

  const huge = { ...parent, text: "x".repeat(1_501 * 4) };
  const notExpanded = assemble({ candidates: [candidate(11, 1, { parent: huge }), candidate(12, 2, { parent: huge })] }).pack;
  assert.equal(notExpanded.items.length, 2, "a parent over 1,500 tokens is not used");
});

test("the budget drops the lowest-ranked items first and records truncation", () => {
  const long = (ordinal: number, rank: number) => candidate(ordinal, rank, { text: "y".repeat(400) });
  const { pack } = assemble({ candidates: [long(1, 3), long(2, 1), long(3, 2), long(4, 4)], budget: { paperTokens: 250 } });
  assert.deepEqual(pack.items.map((item) => item.retrieval.fusedRank), [1, 2]);
  assert.equal(pack.truncated, true);
  assert.equal(pack.tokenEstimate, 200);

  const capped = assemble({ candidates: Array.from({ length: 10 }, (_, index) => candidate(index, index + 1)) }).pack;
  assert.equal(capped.items.length, 8, "eight retrieved items by default (§6.6)");
  assert.equal(capped.truncated, true);

  const unranked = assemble({ candidates: [candidate(1, undefined), candidate(2, 1)], budget: { maxRetrievedItems: 1 } }).pack;
  assert.deepEqual(unranked.items.map((item) => item.elementIds[0]), [el(2)], "unranked items rank last");
});

test("S0 and its neighbors are never dropped by the budget", () => {
  const selection: SelectionEvidence = { paperVersionId: PAPER, buildId: BUILD, elementIds: [el(5)], sectionPath: [], pages: [1], text: "s".repeat(30_000), retrieval: { sources: ["selection"] } };
  const { pack } = assemble({ selection: { item: selection, neighbors: [candidate(4, undefined)] }, candidates: [candidate(9, 1)] });
  assert.deepEqual(pack.items.map((item) => item.id), ["S0", "E1"]);
  assert.equal(pack.items[1].elementIds[0], el(4));
  assert.equal(pack.truncated, true);
});

test("notes become U1..Un after paper evidence, within their own budget", () => {
  const { pack } = assemble({
    candidates: [candidate(1, 1)],
    notes: [
      { paperVersionId: PAPER, text: "n".repeat(2_000) },
      { paperVersionId: PAPER, text: "n".repeat(2_000) },
      { paperVersionId: PAPER, text: "n".repeat(2_000) },
    ],
  });
  assert.deepEqual(pack.items.map((item) => [item.id, item.origin]), [["E1", "paper"], ["U1", "user"], ["U2", "user"]]);
  assert.deepEqual(pack.items[1].elementIds, []);
  assert.equal(pack.truncated, true);
});

test("authorization is re-checked: foreign candidates and notes are dropped and counted, a foreign selection throws", () => {
  const result = assembleEvidencePack(input({
    candidates: [candidate(1, 1), candidate(2, 2, { paperVersionId: FOREIGN })],
    notes: [{ paperVersionId: FOREIGN, text: "Someone else's note." }],
  }));
  assert.equal(result.droppedUnauthorized, 2);
  assert.deepEqual(result.pack?.items.map((item) => item.paperVersionId), [PAPER]);

  const selection: SelectionEvidence = { paperVersionId: FOREIGN, buildId: BUILD, elementIds: [el(1)], sectionPath: [], pages: [1], text: "Selected.", retrieval: { sources: ["selection"] } };
  assert.throws(() => assembleEvidencePack(input({ selection: { item: selection, neighbors: [] } })), EvidenceAuthorizationError);
});

test("no surviving evidence gives no pack, so the caller can abstain without a model call", () => {
  assert.deepEqual(assembleEvidencePack(input({ candidates: [candidate(1, 1, { paperVersionId: FOREIGN })] })), { pack: null, droppedUnauthorized: 1 });
  assert.deepEqual(assembleEvidencePack(input({})), { pack: null, droppedUnauthorized: 0 });
});

test("assembly is deterministic and does not mutate its input", () => {
  const candidates = [candidate(3, 2), candidate(1, 1, { elementIds: [el(1), el(3)] }), candidate(5, undefined)];
  const snapshot = structuredClone(candidates);
  const first = assembleEvidencePack(input({ candidates }));
  const second = assembleEvidencePack(input({ candidates }));
  assert.deepEqual(first, second);
  assert.deepEqual(candidates, snapshot);
  assert.equal(estimateTokens("abcd", "ef"), 2);
});
