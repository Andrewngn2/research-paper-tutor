import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import type { z } from "zod";
import { rectUToV, rectVToU, uToV, viewportMatrix, viewportSize, vToU, type Point, type Rotation, type ViewportSpec } from "../src/lib/anchors/coords.ts";
import { findNormalized, normForMatch, normForMatchWithMap, toSourceRange } from "../src/lib/anchors/normalize.ts";
import { buildPageText, type PdfTextContentItem } from "../src/lib/anchors/page-text.ts";
import {
  AnswerMessageSchema, ApiErrorSchema, ArxivRefSchema, BenchmarkItemSchema, CanonicalDocumentSchema, CitationResultSchema,
  EvidenceItemSchema, EvidencePackSchema, IngestionStatusSchema, MessageEventSchema, PaperVersionSummarySchema, PdfRegionAnchorSchema,
  PdfTextAnchorSchema, RESEARCH_ANSWER_JSON_SCHEMA, ResearchAnswerSchema, ResolvedAnchorSchema, elementIdFor,
  type AnswerMessage, type CanonicalDocument, type EvidencePack, type ResearchAnswer,
} from "../src/lib/research/contracts.ts";

const FIXTURES = new URL("../fixtures/research/contracts/", import.meta.url);
const SCHEMAS: Record<string, z.ZodType> = {
  "answer-message": AnswerMessageSchema,
  "api-error": ApiErrorSchema,
  "arxiv-ref": ArxivRefSchema,
  "benchmark-item": BenchmarkItemSchema,
  "canonical-document": CanonicalDocumentSchema,
  "citation-result": CitationResultSchema,
  "evidence-item": EvidenceItemSchema,
  "evidence-pack": EvidencePackSchema,
  "ingestion-status": IngestionStatusSchema,
  "message-event": MessageEventSchema,
  "paper-version-summary": PaperVersionSummarySchema,
  "pdf-region-anchor": PdfRegionAnchorSchema,
  "pdf-text-anchor": PdfTextAnchorSchema,
  "research-answer": ResearchAnswerSchema,
  "resolved-anchor": ResolvedAnchorSchema,
};
const FIXTURE_NAME = /^([a-z-]+)\.(valid|invalid)\.([a-z0-9-]+)\.(json|ndjson)$/;

type Fixture = { file: string; shape: string; valid: boolean; values: unknown[] };

async function loadFixtures(): Promise<Fixture[]> {
  const files = (await readdir(FIXTURES)).sort();
  return Promise.all(files.map(async (file) => {
    const match = FIXTURE_NAME.exec(file);
    assert.ok(match, `Unexpected fixture name: ${file}`);
    const source = await readFile(new URL(file, FIXTURES), "utf8");
    const values = match[4] === "ndjson" ? source.trimEnd().split("\n").map((line) => JSON.parse(line)) : [JSON.parse(source)];
    return { file, shape: match[1], valid: match[2] === "valid", values };
  }));
}

async function loadFixture(file: string): Promise<unknown> {
  return JSON.parse(await readFile(new URL(file, FIXTURES), "utf8"));
}

describe("contract fixtures", () => {
  it("round-trips every valid fixture and rejects every invalid one", async () => {
    const fixtures = await loadFixtures();
    for (const fixture of fixtures) {
      const schema = SCHEMAS[fixture.shape];
      assert.ok(schema, `${fixture.file}: no schema for shape "${fixture.shape}"`);
      for (const value of fixture.values) {
        const result = schema.safeParse(value);
        if (fixture.valid) {
          assert.ok(result.success, `${fixture.file}: ${result.error?.message}`);
          assert.deepEqual(result.data, value, `${fixture.file} does not round-trip`);
          assert.deepEqual(JSON.parse(JSON.stringify(result.data)), value, `${fixture.file} does not survive JSON`);
        } else {
          assert.equal(result.success, false, `${fixture.file} should be rejected`);
        }
      }
    }
  });

  it("has at least one valid and one invalid fixture for every shape, and two valid evidence packs", async () => {
    const fixtures = await loadFixtures();
    for (const shape of Object.keys(SCHEMAS)) {
      assert.ok(fixtures.some((fixture) => fixture.shape === shape && fixture.valid), `${shape} has no valid fixture`);
      assert.ok(fixtures.some((fixture) => fixture.shape === shape && !fixture.valid), `${shape} has no invalid fixture`);
    }
    assert.ok(fixtures.filter((fixture) => fixture.shape === "evidence-pack" && fixture.valid).length >= 2);
  });

  it("keeps the downstream fixtures consistent with the canonical document", async () => {
    const document: CanonicalDocument = CanonicalDocumentSchema.parse(await loadFixture("canonical-document.valid.synthetic-filter.json"));
    const answer: ResearchAnswer = ResearchAnswerSchema.parse(await loadFixture("research-answer.valid.ask-threshold.json"));
    const message: AnswerMessage = AnswerMessageSchema.parse(await loadFixture("answer-message.valid.ask-threshold.json"));
    const packs: EvidencePack[] = await Promise.all(["ask-threshold", "explain-equation"].map(async (name) => EvidencePackSchema.parse(await loadFixture(`evidence-pack.valid.${name}.json`))));
    const elementIds = new Set(document.elements.map((element) => element.id));

    for (const item of packs.flatMap((pack) => pack.items)) {
      assert.equal(item.paperVersionId, document.build.paperVersionId);
      for (const id of item.elementIds) assert.ok(elementIds.has(id), `${item.id} cites unknown element ${id}`);
    }
    const askPack = new Map(packs[0].items.map((item) => [item.id, item]));
    for (const block of answer.blocks) {
      if (block.type !== "paper_claim") continue;
      const [first] = block.citations;
      const item = askPack.get(first.evidenceId);
      assert.ok(item, `${first.evidenceId} is not in the pack`);
      assert.ok(normForMatch(item.text).includes(normForMatch(first.quote)), `quote not in ${first.evidenceId}`);
    }
    for (const block of message.blocks) {
      if (block.type !== "paper_claim" && block.type !== "interpretation") continue;
      for (const citation of block.citations) {
        if (!citation.anchor) continue;
        for (const segment of citation.anchor.segments) {
          const pageText = document.pages[segment.page - 1].text;
          assert.equal(normForMatch(pageText.slice(segment.start, segment.end)), normForMatch(citation.quote));
        }
      }
    }
  });
});

describe("contract invariants", () => {
  it("encodes element ordinals as IDs", () => {
    assert.equal(elementIdFor(0), "el_000000");
    assert.equal(elementIdFor(123), "el_000123");
    assert.throws(() => elementIdFor(1_000_000), RangeError);
    assert.throws(() => elementIdFor(1.5), RangeError);
  });

  it("exports an answer JSON schema that uses anyOf, not oneOf", () => {
    const json = JSON.stringify(RESEARCH_ANSWER_JSON_SCHEMA);
    assert.match(json, /"anyOf"/);
    assert.doesNotMatch(json, /"oneOf"/);
    assert.deepEqual(RESEARCH_ANSWER_JSON_SCHEMA.required, ["outcome", "blocks"]);
  });

  it("strips unknown keys from model output but rejects them on stored shapes", async () => {
    const answer = { ...(await loadFixture("research-answer.valid.ask-threshold.json") as object), reasoning: "extra" };
    assert.equal("reasoning" in ResearchAnswerSchema.parse(answer), false);
    const error = { code: "PAPER_NOT_READY", error: "Not ready.", detail: "extra" };
    assert.equal(ApiErrorSchema.safeParse(error).success, false);
  });
});

// --- Coordinates ------------------------------------------------------------------------------------------------------

const ROTATIONS: Rotation[] = [0, 90, 180, 270];
const SCALES = [1, 1.5, 2.25, 0.75];
const VIEW_BOXES: ViewportSpec["viewBox"][] = [[0, 0, 612, 792], [10, 20, 622, 812]];

function assertClose(actual: readonly number[], expected: readonly number[], message?: string) {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-9, `${message ?? ""} ${actual} vs ${expected}`));
}

describe("coords U ↔ V", () => {
  it("round-trips points for every rotation and scale", () => {
    const points: Point[] = [[72, 700], [300.25, 41.5], [0, 0], [612, 792]];
    for (const viewBox of VIEW_BOXES) for (const rotation of ROTATIONS) for (const scale of SCALES) {
      const viewport = { viewBox, rotation, scale };
      for (const point of points) assertClose(vToU(uToV(point, viewport), viewport), point, `r${rotation} s${scale}`);
      const rect = [100, 200, 180, 230] as const;
      assertClose(rectVToU(rectUToV(rect, viewport), viewport), rect);
    }
  });

  it("puts the view box inside the viewport with the top-left corner at the origin", () => {
    const viewBox = [10, 20, 622, 812] as const;
    const topLeftU: Record<Rotation, Point> = { 0: [10, 812], 90: [10, 20], 180: [622, 20], 270: [622, 812] };
    for (const rotation of ROTATIONS) for (const scale of SCALES) {
      const viewport = { viewBox, rotation, scale };
      const { width, height } = viewportSize(viewport);
      assertClose(uToV(topLeftU[rotation], viewport), [0, 0], `r${rotation}`);
      assertClose(rectUToV(viewBox, viewport), [0, 0, width, height], `r${rotation}`);
      assert.deepEqual(rotation % 180 === 0 ? [width, height] : [height, width], [612 * scale, 792 * scale]);
    }
  });

  it("rejects a non-positive scale and an empty view box", () => {
    assert.throws(() => viewportMatrix({ viewBox: [0, 0, 612, 792], rotation: 0, scale: 0 }), RangeError);
    assert.throws(() => viewportMatrix({ viewBox: [0, 0, 0, 792], rotation: 0, scale: 1 }), RangeError);
  });

  it("matches pdf.js PageViewport for the committed sample PDF", async () => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const data = new Uint8Array(await readFile(new URL("../fixtures/papers/sample-paper.pdf", import.meta.url)));
    const loadingTask = pdfjs.getDocument({ data, verbosity: 0 });
    const document = await loadingTask.promise;
    try {
      const page = await document.getPage(1);
      const [x0, y0, x1, y1] = page.view;
      for (const rotation of ROTATIONS) for (const scale of SCALES) {
        const viewport = page.getViewport({ scale, rotation });
        const spec: ViewportSpec = { viewBox: [x0, y0, x1, y1], rotation, scale, userUnit: page.userUnit };
        assertClose(viewportMatrix(spec), viewport.transform, `transform r${rotation} s${scale}`);
        const point: Point = [123.4, 567.8];
        assertClose(uToV(point, spec), viewport.convertToViewportPoint(point[0], point[1]));
        assertClose(vToU([40, 60], spec), viewport.convertToPdfPoint(40, 60));
        assert.deepEqual(viewportSize(spec), { width: viewport.width, height: viewport.height });
      }
    } finally {
      await loadingTask.destroy();
    }
  });
});

// --- Page text --------------------------------------------------------------------------------------------------------

const textItem = (str: string, hasEOL: boolean) => ({ str, hasEOL, transform: [10, 0, 0, 10, 72, 700], width: str.length * 5, height: 10 });

describe("buildPageText", () => {
  it("joins items with newline or space, skips marked content and indexes empty items", () => {
    const items: PdfTextContentItem[] = [
      textItem("Title", true),
      { type: "beginMarkedContentProps", id: "mc1" },
      textItem("0", false),
      textItem(".", false),
      textItem("10", true),
      { type: "endMarkedContent" },
      textItem("", false),
      textItem("end", true),
    ];
    const { text, itemStarts } = buildPageText(items);
    assert.equal(text, "Title\n0 . 10\n end\n");
    assert.deepEqual(itemStarts, [0, 6, 8, 10, 13, 14]);
    assert.equal(text.slice(itemStarts[3], itemStarts[3] + 2), "10");
    assert.equal(text[itemStarts[4]], " ", "an empty item still gets an index and its separator");
  });

  it("returns empty text for a page without text items", () => {
    assert.deepEqual(buildPageText([{ type: "beginMarkedContent" }, { type: "endMarkedContent" }]), { text: "", itemStarts: [] });
  });

  it("gives every pdf.js item with str an itemStart on the committed sample PDF", async () => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const data = new Uint8Array(await readFile(new URL("../fixtures/papers/sample-paper.pdf", import.meta.url)));
    const loadingTask = pdfjs.getDocument({ data, verbosity: 0 });
    const document = await loadingTask.promise;
    try {
      const content = await (await document.getPage(1)).getTextContent({ includeMarkedContent: true });
      const { text, itemStarts } = buildPageText(content.items);
      const withStr = content.items.filter((item) => "str" in item);
      assert.equal(itemStarts.length, withStr.length);
      withStr.forEach((item, index) => assert.ok(text.startsWith(item.str, itemStarts[index]), `item ${index}`));
    } finally {
      await loadingTask.destroy();
    }
  });
});

// --- Normalization ----------------------------------------------------------------------------------------------------

describe("normForMatch", () => {
  it("folds ligatures, soft hyphens and line-end hyphenation", () => {
    assert.equal(normForMatch("ﬁne ﬂow"), "fineflow");
    assert.equal(normForMatch("soft­ware"), "software");
    assert.equal(normForMatch("exam-\nple"), normForMatch("example"));
  });

  it("drops NBSP, curly quotes, dashes and case", () => {
    assert.equal(normForMatch("“Particle filters” — Part 2"), "particlefilterspart2");
    assert.equal(normForMatch("‘a’ \"b\" 'c'"), "abc");
  });

  it("matches a spaced-out number and the PDF form of a diacritic", () => {
    assert.equal(normForMatch("0 . 10"), normForMatch("0.10"));
    assert.equal(normForMatch("H¨ older"), normForMatch("Hölder"));
    assert.equal(normForMatch("Hölder"), "holder");
  });

  it("maps math alphanumerics to plain letters", () => {
    assert.equal(normForMatch("𝑡"), "t");
    assert.equal(normForMatch("𝑤𝑡−1 𝐱"), "wt1x");
  });
});

describe("normalized offsets", () => {
  it("maps a normalized match back to page-text offsets", () => {
    const source = "a toy ﬁlter whose resam-\npling threshold is 0 . 10 of";
    const [range] = findNormalized(source, "filter whose resampling threshold is 0.10");
    assert.deepEqual(range, { start: 6, end: 50 });
    assert.equal(source.slice(range.start, range.end), "ﬁlter whose resam-\npling threshold is 0 . 10");
  });

  it("covers a whole ligature or surrogate pair and finds every occurrence", () => {
    const source = "x 𝑡 ﬁ, so 𝑡 again";
    const normalized = normForMatchWithMap(source);
    assert.equal(normalized.text, "xtfisotagain");
    assert.equal(normalized.text.length, normalized.sourceStarts.length);
    assert.deepEqual(toSourceRange(normalized, 1, 2), { start: 2, end: 4 });
    assert.deepEqual(toSourceRange(normalized, 3, 4), { start: 5, end: 6 }, "the i of ﬁ maps to the whole ligature");
    assert.deepEqual(findNormalized(source, "𝑡").map(({ start, end }) => source.slice(start, end)), ["𝑡", "𝑡"]);
    assert.deepEqual(findNormalized(source, " — "), []);
  });

  it("rejects empty and out-of-range normalized ranges", () => {
    const normalized = normForMatchWithMap("abc");
    assert.throws(() => toSourceRange(normalized, 1, 1), RangeError);
    assert.throws(() => toSourceRange(normalized, 0, 4), RangeError);
  });
});
