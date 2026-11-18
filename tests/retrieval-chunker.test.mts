/**
 * T0047: the chunker (src/lib/retrieval/chunker.ts) on synthetic builds and on the doc-v1 elements of the six CC BY
 * benchmark papers (fixtures/research/doc-v1-elements/, text from the committed page-text fixtures).
 */
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { toStoredPageText } from "../src/lib/anchors/page-text.ts";
import { elementIdFor, type ElementKind } from "../src/lib/research/contracts.ts";
import {
  CHUNKER_VERSION, CHUNK_PARAMETERS, CHUNK_SEPARATOR, ChunkerInvariantError, checkChunkSet, chunkDocument, sentenceRanges,
  type Chunk, type ChunkSet, type ChunkerElement,
} from "../src/lib/retrieval/chunker.ts";
import { estimateTokens } from "../src/lib/retrieval/evidence.ts";

// ---------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------

type Spec = [ElementKind, string, number[]?];

/** Elements from `[kind, text, sectionPathOrdinals]` specs; the ordinal is the position. */
function build(specs: readonly Spec[]): ChunkerElement[] {
  return specs.map(([kind, text, path = []], ordinal) => ({ id: elementIdFor(ordinal), ordinal, kind, sectionPath: path.map(elementIdFor), text }));
}

const words = (count: number, seed = "word") => Array.from({ length: count }, (_, index) => `${seed}${index}`).join(" ");
/** A sentence of about `chars` characters ending in a period. */
const sentence = (chars: number, seed: string) => `${seed.charAt(0).toUpperCase()}${seed.slice(1)} ${words(Math.max(1, Math.round(chars / 8)), seed)}.`.slice(0, Math.max(chars, 10)).replace(/\s*\S*$/, "") + ".";

function pieceTexts(chunk: Chunk, elements: readonly ChunkerElement[]): string[] {
  const byId = new Map(elements.map((element) => [element.id, element]));
  return chunk.pieces.map((piece) => byId.get(piece.elementId)?.text.slice(piece.elementStart, piece.elementEnd) ?? "<missing>");
}

/** The child chunks holding any part of the element. */
const childrenWith = (set: ChunkSet, id: string) => set.children.filter((chunk) => chunk.pieces.some((piece) => piece.elementId === id));

function assertValid(set: ChunkSet, elements: readonly ChunkerElement[]): void {
  assert.deepEqual(checkChunkSet(set, elements), []);
  const byId = new Map(elements.map((element) => [element.id, element]));
  for (const chunk of [...set.children, ...set.parents]) {
    assert.ok(chunk.pieces.length > 0, "every chunk has provenance");
    assert.equal(chunk.text, pieceTexts(chunk, elements).join(CHUNK_SEPARATOR), "the pieces are the chunk text");
    for (const piece of chunk.pieces) {
      assert.equal(chunk.text.slice(piece.chunkStart, piece.chunkEnd), byId.get(piece.elementId)?.text.slice(piece.elementStart, piece.elementEnd));
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Sentences
// ---------------------------------------------------------------------------------------------------------------

test("sentence boundaries skip abbreviations, initials, pdf.js number spacing and digits", () => {
  const text = "As in Fig. 3 and Eq. 2, see Smith et al. 2020 for details. J. Smith found 8 . 70 Gyr, i.e. old ages. Then it ended! (A new one.) Done.";
  const ranges = sentenceRanges(text, 0, text.length).map((range) => text.slice(range.start, range.end));
  assert.deepEqual(ranges, [
    "As in Fig. 3 and Eq. 2, see Smith et al. 2020 for details.",
    "J. Smith found 8 . 70 Gyr, i.e. old ages.",
    "Then it ended!",
    "(A new one.)",
    "Done.",
  ]);
  const inner = "  First one. Second one.  ";
  assert.deepEqual(sentenceRanges(inner, 0, inner.length).map((range) => inner.slice(range.start, range.end)), ["First one.", "Second one."], "trimmed");
  assert.deepEqual(sentenceRanges("   ", 0, 3), [], "whitespace has no sentences");
});

// ---------------------------------------------------------------------------------------------------------------
// Synthetic builds
// ---------------------------------------------------------------------------------------------------------------

test("the chunker is deterministic and independent of input order", () => {
  const elements = build([
    ["title", "A Paper"], ["heading", "1 Introduction"], ["paragraph", sentence(600, "alpha"), [1]], ["paragraph", sentence(700, "beta"), [1]],
    ["figure_caption", "Figure 1. A plot of things.", [1]], ["paragraph", sentence(500, "gamma"), [1]], ["heading", "References"],
    ["reference_entry", "[1] A. Author, A title, J. 1 (2020).", [6]],
  ]);
  const first = chunkDocument({ title: "A Paper", elements });
  const again = chunkDocument({ title: "A Paper", elements: [...elements].reverse() });
  assert.deepEqual(again, first);
  assert.equal(JSON.stringify(chunkDocument({ title: "A Paper", elements })), JSON.stringify(first));
  assert.equal(first.chunkerVersion, CHUNKER_VERSION);
  assertValid(first, elements);
});

test("an equation keeps its introducing sentence and its where-paragraph, and no text appears twice", () => {
  const elements = build([
    ["heading", "2 Method"],
    ["paragraph", "We train the model on pairs. The loss is defined as", [0]],
    ["equation", "L = − Σ log p ( y | x ) (1)", [0]],
    ["paragraph", "where p is the model and x the input. It is minimized with Adam.", [0]],
    ["paragraph", "Training uses eight GPUs.", [0]],
  ]);
  const set = chunkDocument({ title: "T", elements });
  assertValid(set, elements);
  const equation = set.children.filter((chunk) => chunk.kind === "equation");
  assert.equal(equation.length, 1);
  assert.equal(equation[0].text, "The loss is defined as\n\nL = − Σ log p ( y | x ) (1)\n\nwhere p is the model and x the input. It is minimized with Adam.");
  const text = set.children.filter((chunk) => chunk.kind === "text").map((chunk) => chunk.text);
  assert.deepEqual(text, ["We train the model on pairs.\n\nTraining uses eight GPUs."], "the rest packs around the equation");
  assert.deepEqual([set.stats["equationIntroductions"], set.stats["equationDefinitions"]], [1, 1]);
  assert.equal(childrenWith(set, "el_000002").length, 1, "the equation element is in exactly one chunk");
});

test("a paragraph that does not continue the equation stays text; derivation steps pack together", () => {
  const elements = build([
    ["heading", "A Proofs"],
    ["paragraph", "Expanding to first order gives", [0]],
    ["equation", "a = b + c (S1)", [0]],
    ["paragraph", "and therefore", [0]],
    ["equation", "b = a − c . (S2)", [0]],
    ["paragraph", "Equation (S2) is the claimed identity, which we use below.", [0]],
  ]);
  const set = chunkDocument({ title: "T", elements });
  assertValid(set, elements);
  const equations = set.children.filter((chunk) => chunk.kind === "equation");
  assert.equal(equations.length, 1, "S1 and S2 are one derivation chunk, bridged by the claimed 'and therefore'");
  assert.equal(equations[0].text, "Expanding to first order gives\n\na = b + c (S1)\n\nand therefore\n\nb = a − c . (S2)");
  assert.deepEqual(set.children.filter((chunk) => chunk.kind === "text").map((chunk) => chunk.text), ["Equation (S2) is the claimed identity, which we use below."]);
});

test("captions and tables are never split, even over the maximum; only a parser-size block is", () => {
  const longCaption = `Table 2. ${words(420)}`; // ~ 900 tokens: over maxTokens, under maxIntactTokens
  const hugeCaption = `Figure 9. ${Array.from({ length: 60 }, (_, index) => sentence(300, `s${index}`)).join(" ")}`; // over maxIntactTokens
  const elements = build([
    ["heading", "Results"], ["table_caption", longCaption, [0]], ["table", "a b c\n1 2 3", [0]], ["figure_caption", "Figure 1. Small.", [0]],
    ["paragraph", "Body text here.", [0]], ["figure_caption", hugeCaption, [0]],
  ]);
  assert.ok(estimateTokens(longCaption) > CHUNK_PARAMETERS.maxTokens && estimateTokens(longCaption) < CHUNK_PARAMETERS.maxIntactTokens);
  assert.ok(estimateTokens(hugeCaption) > CHUNK_PARAMETERS.maxIntactTokens);
  const set = chunkDocument({ title: "T", elements });
  assertValid(set, elements);
  const table = set.children.filter((chunk) => chunk.kind === "table");
  assert.equal(table.length, 1);
  assert.equal(table[0].text, `${longCaption}\n\na b c\n1 2 3`, "the caption and its table, whole, in one chunk");
  const small = set.children.find((chunk) => chunk.text === "Figure 1. Small.");
  assert.equal(small?.kind, "figure_caption");
  assert.equal(set.stats["forcedSplits"], 1, "only the parser-size caption is split");
  assert.ok(childrenWith(set, "el_000005").every((chunk) => chunk.kind === "figure_caption" && chunk.tokenEstimate <= CHUNK_PARAMETERS.maxTokens));
});

test("a long paragraph is split at sentences with a one-sentence overlap; a sentence without boundaries at whitespace", () => {
  const sentences = Array.from({ length: 24 }, (_, index) => sentence(180, `topic${index}`));
  const long = sentences.join(" ");
  const run = `Start ${words(500, "x")}`; // no sentence boundary, ~ 900 tokens
  const elements = build([["heading", "Discussion"], ["paragraph", long, [0]], ["paragraph", run, [0]]]);
  const set = chunkDocument({ title: "T", elements });
  assertValid(set, elements);
  const windows = childrenWith(set, "el_000001");
  assert.ok(windows.length >= 3);
  for (const window of windows) assert.ok(window.tokenEstimate <= CHUNK_PARAMETERS.maxTokens && window.pieces.length === 1);
  for (let index = 1; index < windows.length; index += 1) {
    const [previous] = windows[index - 1].pieces;
    const [current] = windows[index].pieces;
    const shared = long.slice(current.elementStart, previous.elementEnd);
    assert.ok(current.elementStart < previous.elementEnd, "consecutive windows overlap");
    assert.equal(sentenceRanges(shared, 0, shared.length).length, 1, "by exactly one sentence");
  }
  const runPieces = childrenWith(set, "el_000002").map((chunk) => chunk.pieces.find((piece) => piece.elementId === "el_000002"));
  assert.ok(runPieces.length >= 3);
  for (let index = 1; index < runPieces.length; index += 1) assert.ok((runPieces[index]?.elementStart ?? 0) > (runPieces[index - 1]?.elementEnd ?? 0), "no overlap without sentences");
});

test("text packs to the target within one section, small leftovers join the previous chunk, and sections never mix", () => {
  const paragraphs = Array.from({ length: 9 }, (_, index) => ["paragraph", sentence(400, `p${index}`), [0]] as Spec); // ~100 tokens each
  const elements = build([["heading", "Intro"], ...paragraphs, ["heading", "Next"], ["paragraph", "Short.", [10]], ["other", "12"]]);
  const set = chunkDocument({ title: "T", elements });
  assertValid(set, elements);
  const intro = set.children.filter((chunk) => chunk.sectionPath[0] === "el_000000");
  assert.ok(intro.every((chunk) => chunk.tokenEstimate <= CHUNK_PARAMETERS.maxTokens));
  assert.ok(intro.slice(0, -1).every((chunk) => chunk.tokenEstimate >= CHUNK_PARAMETERS.minTokens), "only the last chunk may be small");
  const next = set.children.filter((chunk) => chunk.sectionPath[0] === "el_000010");
  assert.deepEqual(next.map((chunk) => chunk.text), ["Short."], "a new section starts a new chunk");
  assert.equal(childrenWith(set, "el_000012").length, 0, "page furniture is not chunked");
  assert.ok(set.children.every((chunk) => chunk.pieces.every((piece) => elements[Number(piece.elementId.slice(3))].sectionPath.join() === chunk.sectionPath.join())));
});

test("references are one chunk per entry, without a parent; an entry cut at a column break is rejoined", () => {
  const elements = build([
    ["heading", "References"],
    ["reference_entry", "[1] A. Author, First paper, J. Phys. 1 (2020).", [0]],
    ["reference_entry", "[2] B. Author, Second paper, in", [0]],
    ["other", "7"],
    ["reference_entry", "Proceedings of Something (2021).", [0]],
    ["reference_entry", "[3] C. Author, Third paper (2022).", [0]],
  ]);
  const set = chunkDocument({ title: "T", elements });
  assertValid(set, elements);
  assert.deepEqual(set.children.map((chunk) => [chunk.kind, chunk.text, chunk.parentOrdinal]), [
    ["reference", "[1] A. Author, First paper, J. Phys. 1 (2020).", null],
    ["reference", "[2] B. Author, Second paper, in\n\nProceedings of Something (2021).", null],
    ["reference", "[3] C. Author, Third paper (2022).", null],
  ]);
  assert.equal(set.parents.length, 0);
  assert.equal(set.children[0].contextHeader, "T › References");
});

test("context headers carry the title and the section path; title and headings are not chunk text", () => {
  const elements = build([
    ["title", "Deep   Things"], ["author_block", "A. Person"], ["abstract", "We study things."],
    ["heading", "3 Model"], ["heading", "3.2 Attention\nLayers", [3]], ["paragraph", "Attention is computed.", [3, 4]],
  ]);
  const set = chunkDocument({ title: "Deep\nThings: a study", elements });
  assertValid(set, elements);
  assert.deepEqual(set.children.map((chunk) => [chunk.contextHeader, chunk.text, chunk.sectionPath]), [
    ["Deep Things: a study", "A. Person\n\nWe study things.", []],
    ["Deep Things: a study › 3 Model › 3.2 Attention Layers", "Attention is computed.", ["el_000003", "el_000004"]],
  ]);
  assert.equal(chunkDocument({ title: "  ", elements }).children[0].contextHeader, "Untitled");
});

test("parents cover a section; a long section splits into parents of about 1,000 tokens", () => {
  const paragraphs = Array.from({ length: 30 }, (_, index) => ["paragraph", sentence(900, `q${index}`), [0]] as Spec); // ~225 tokens each
  const elements = build([["heading", "Long"], ...paragraphs, ["heading", "Short"], ["paragraph", "One.", [31]], ["paragraph", "Two.", [31]]]);
  const set = chunkDocument({ title: "T", elements });
  assertValid(set, elements);
  const longParents = set.parents.filter((chunk) => chunk.sectionPath[0] === "el_000000");
  assert.ok(longParents.length >= 6);
  for (const parent of longParents) assert.ok(parent.tokenEstimate <= CHUNK_PARAMETERS.parentTargetTokens);
  const shortParents = set.parents.filter((chunk) => chunk.sectionPath[0] === "el_000031");
  assert.equal(shortParents.length, 1);
  assert.equal(shortParents[0].text, "One.\n\nTwo.");
  for (const child of set.children) {
    const parent = set.parents[child.parentOrdinal ?? -1];
    for (const piece of child.pieces) {
      assert.ok(parent.pieces.some((outer) => outer.elementId === piece.elementId && outer.elementStart <= piece.elementStart && outer.elementEnd >= piece.elementEnd), "a parent contains its children's text");
    }
  }
});

test("astral characters keep exact UTF-16 provenance, and whitespace-only elements are skipped", () => {
  const elements = build([["heading", "Maths"], ["paragraph", "  The time 𝑡 grows. Then 𝑥 shrinks.  ", [0]], ["paragraph", " \n ", [0]], ["equation", "𝑡 = 𝑥 + 1 (2)", [0]]]);
  const set = chunkDocument({ title: "𝑇", elements });
  assertValid(set, elements);
  assert.deepEqual(set.children.map((chunk) => chunk.text), ["The time 𝑡 grows.", "Then 𝑥 shrinks.\n\n𝑡 = 𝑥 + 1 (2)"]);
  assert.equal(childrenWith(set, "el_000002").length, 0);
});

test("checkChunkSet catches broken provenance, coverage and parents", () => {
  const elements = build([["heading", "S"], ["paragraph", "First paragraph text.", [0]], ["paragraph", "Second paragraph text.", [0]]]);
  const set = chunkDocument({ title: "T", elements });
  const clone = () => structuredClone(set);
  const shifted = clone();
  shifted.children[0].pieces[0].elementStart += 1;
  shifted.children[0].pieces[0].elementEnd += 1;
  assert.ok(checkChunkSet(shifted, elements).some((problem) => problem.includes("differs")));
  const bare = clone();
  bare.children[0].pieces = [];
  assert.ok(checkChunkSet(bare, elements).some((problem) => problem.includes("no provenance")));
  const partial = clone();
  partial.children[0].pieces = partial.children[0].pieces.slice(0, 1);
  partial.children[0].text = partial.children[0].text.slice(0, partial.children[0].pieces[0].chunkEnd);
  partial.children[0].tokenEstimate = estimateTokens(partial.children[0].text);
  assert.ok(checkChunkSet(partial, elements).some((problem) => problem.includes("el_000002")), "an element left out is reported");
  const orphan = clone();
  orphan.children[0].parentOrdinal = null;
  assert.ok(checkChunkSet(orphan, elements).some((problem) => problem.includes("parent")));
  const heading = clone();
  heading.children[0].pieces.push({ elementId: "el_000000", elementStart: 0, elementEnd: 1, chunkStart: heading.children[0].text.length + 2, chunkEnd: heading.children[0].text.length + 3 });
  heading.children[0].text += "\n\nS";
  heading.children[0].tokenEstimate = estimateTokens(heading.children[0].text);
  assert.ok(checkChunkSet(heading, elements).some((problem) => problem.includes("excluded")));
  assert.ok(new ChunkerInvariantError(["x"]) instanceof Error);
});

// ---------------------------------------------------------------------------------------------------------------
// The six benchmark papers
// ---------------------------------------------------------------------------------------------------------------

type ElementFixture = { arxivId: string; version: number; elements: Array<[ElementKind, number, number, number, number[], string?]> };
type PageFixture = { pages: Array<{ text: string }> };

const ELEMENTS = new URL("../fixtures/research/doc-v1-elements/", import.meta.url);
const PAGES = new URL("../fixtures/research/benchmark/pages/", import.meta.url);

async function benchmarkBuilds(): Promise<Array<{ name: string; elements: ChunkerElement[] }>> {
  const builds = [];
  for (const file of (await readdir(ELEMENTS)).filter((name) => name.endsWith(".json")).sort()) {
    const fixture = JSON.parse(await readFile(new URL(file, ELEMENTS), "utf8")) as ElementFixture;
    const pages = (JSON.parse(await readFile(new URL(file, PAGES), "utf8")) as PageFixture).pages.map((page) => toStoredPageText(page.text));
    const elements = fixture.elements.map(([kind, page, start, end, path], ordinal) => ({
      id: elementIdFor(ordinal), ordinal, kind, sectionPath: path.map(elementIdFor), text: pages[page - 1].slice(start, end),
    }));
    builds.push({ name: file.replace(/\.json$/, ""), elements });
  }
  return builds;
}

/** T0039's counting rule (scripts/spikes/research/measure-pdf.mjs countChunks) applied to the same elements. */
function t0039Count(elements: readonly ChunkerElement[]): number {
  let chunks = 0;
  let open = 0;
  for (const element of elements) {
    if (element.kind === "other" || element.kind === "title" || element.kind === "reference_entry") continue;
    const tokens = Math.ceil(element.text.replace(/\s+/g, " ").length / 4);
    if (element.kind === "heading") { if (open) chunks += 1; open = 0; continue; }
    if (tokens > 250) { if (open) chunks += 1; chunks += Math.ceil(tokens / 250); open = 0; continue; }
    if (open + tokens > 250) { chunks += 1; open = 0; }
    open += tokens;
  }
  return chunks + (open ? 1 : 0);
}

test("benchmark papers: valid, deterministic, equations and captions intact, references separate", async () => {
  const builds = await benchmarkBuilds();
  assert.equal(builds.length, 6);
  for (const { name, elements } of builds) {
    const set = chunkDocument({ title: name, elements });
    assertValid(set, elements);
    assert.deepEqual(chunkDocument({ title: name, elements: [...elements].reverse() }), set, `${name}: deterministic`);
    const children = new Map<string, Chunk[]>();
    for (const chunk of set.children) for (const piece of chunk.pieces) children.set(piece.elementId, [...(children.get(piece.elementId) ?? []), chunk]);
    for (const element of elements) {
      const holding = children.get(element.id) ?? [];
      if (["equation", "figure_caption", "table_caption"].includes(element.kind)) {
        assert.equal(holding.length, 1, `${name} ${element.id}: an intact ${element.kind} is in one chunk`);
        const piece = holding[0].pieces.find((candidate) => candidate.elementId === element.id);
        assert.equal(element.text.slice(piece?.elementStart, piece?.elementEnd), element.text.trim(), `${name} ${element.id}: whole`);
        const expected = element.kind === "equation" ? "equation" : element.kind === "table_caption" ? "table" : "figure_caption";
        assert.equal(holding[0].kind, expected);
      }
      if (element.kind === "reference_entry") assert.ok(holding.length === 1 && holding[0].kind === "reference" && holding[0].parentOrdinal === null, `${name} ${element.id}`);
      if (holding.length > 1) {
        // Only text is ever split: a long paragraph into windows, or a sentence lent to an equation chunk.
        assert.ok(["paragraph", "abstract", "list_item", "author_block", "footnote"].includes(element.kind), `${name} ${element.id} ${element.kind} split`);
      }
      if (["title", "heading", "other"].includes(element.kind)) assert.equal(holding.length, 0);
    }
    for (const chunk of set.children) {
      if (chunk.kind === "text" || chunk.kind === "equation" || chunk.kind === "reference") assert.ok(chunk.tokenEstimate <= CHUNK_PARAMETERS.maxTokens, `${name} child ${chunk.ordinal}: ${chunk.tokenEstimate} tokens`);
      else assert.ok(chunk.tokenEstimate <= CHUNK_PARAMETERS.maxIntactTokens);
      assert.ok(chunk.contextHeader.startsWith(name));
    }
    for (const parent of set.parents) assert.ok(parent.tokenEstimate <= CHUNK_PARAMETERS.parentMaxTokens, `${name} parent ${parent.ordinal}`);
    assert.equal(set.stats["forcedSplits"], 0);
  }
});

test("benchmark papers: child chunk counts are within ±30% of the T0039 estimate", async (t) => {
  // Baselines (T0039 §5): C ≈ 65.5 child chunks per paper (measured mean, ≤250-token packing over HTML text with math
  // removed); and, per paper, T0039's counting rule applied to the same doc-v1 elements (references left out,
  // since they are separate chunks here). The published per-paper HTML counts are reported, not asserted: the two
  // math-heavy papers exceed them because the HTML count left display math out.
  const published: Record<string, number> = { "2609.00505v1": 93, "2609.00512v1": 49, "2609.00536v1": 72, "2609.00558v1": 29, "2609.00622v1": 65, "2609.00693v1": 67 };
  const rows: string[] = [];
  let total = 0;
  for (const { name, elements } of await benchmarkBuilds()) {
    const set = chunkDocument({ title: name, elements });
    const retrievable = set.stats["retrievableChildren"];
    const sameRule = t0039Count(elements);
    total += retrievable;
    rows.push(`${name}: ${retrievable} retrievable (+${set.stats["reference"]} reference, ${set.parents.length} parents); T0039 rule ${sameRule} (${Math.round((retrievable / sameRule - 1) * 100)}%); published ${published[name]} (${Math.round((retrievable / published[name] - 1) * 100)}%)`);
    assert.ok(Math.abs(retrievable / sameRule - 1) <= 0.3, `${name}: ${retrievable} vs ${sameRule}`);
  }
  const mean = total / 6;
  rows.push(`mean ${mean.toFixed(1)} vs 65.5 (${Math.round((mean / 65.5 - 1) * 100)}%)`);
  for (const row of rows) t.diagnostic(row);
  assert.ok(Math.abs(mean / 65.5 - 1) <= 0.3, `mean ${mean}`);
});
