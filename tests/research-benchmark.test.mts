import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { z } from "zod";
import { normForMatch } from "../src/lib/anchors/normalize.ts";
import { PAGE_TEXT_VERSION } from "../src/lib/anchors/page-text.ts";
import {
  ArxivIdSchema, BenchmarkCategorySchema, BenchmarkItemSchema, type BenchmarkItem, type VersionedArxivRef,
} from "../src/lib/research/contracts.ts";

/**
 * T0041: the retrieval benchmark v0 (plan §12.2). Every item must validate, and every gold span, distractor and
 * selection must point at real, non-empty text in the committed page-text fixture of the exact arXiv version.
 */

const ROOT = new URL("../fixtures/research/benchmark/", import.meta.url);
const PAGES = new URL("pages/", ROOT);
const SPLITS = ["dev", "test"] as const;
type Split = (typeof SPLITS)[number];

/** One committed page-text fixture: `buildPageText(getTextContent().items).text` for every page of one PDF. */
const PageTextFixtureSchema = z.strictObject({
  arxivId: ArxivIdSchema,
  version: z.int().min(1),
  extractorVersion: z.string(),
  pdfSha256: z.string().regex(/^[0-9a-f]{64}$/),
  pages: z.array(z.strictObject({
    page: z.int().min(1),
    /** pdf.js `page.view` in U space, used to bound region selections. */
    view: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    text: z.string(),
  })).min(1),
});
type PageTextFixture = z.infer<typeof PageTextFixtureSchema>;

const paperKey = (paper: VersionedArxivRef) => `${paper.arxivId}v${paper.version}`;

async function loadPageFixtures(): Promise<Map<string, PageTextFixture>> {
  const fixtures = new Map<string, PageTextFixture>();
  for (const file of (await readdir(PAGES)).filter((name) => name.endsWith(".json")).sort()) {
    const fixture = PageTextFixtureSchema.parse(JSON.parse(await readFile(new URL(file, PAGES), "utf8")));
    assert.equal(file, `${paperKey(fixture)}.json`, `${file}: file name does not match its arxivId/version`);
    fixtures.set(paperKey(fixture), fixture);
  }
  return fixtures;
}

async function loadSplit(split: Split): Promise<BenchmarkItem[]> {
  const source = await readFile(new URL(`v0/${split}.jsonl`, ROOT), "utf8");
  assert.ok(source.endsWith("\n"), `${split}.jsonl must end with a newline`);
  return source.slice(0, -1).split("\n").map((line, index) => {
    const result = BenchmarkItemSchema.safeParse(JSON.parse(line));
    assert.ok(result.success, `${split}.jsonl line ${index + 1}: ${result.error?.message}`);
    assert.equal(result.data.split, split, `${result.data.id} is in ${split}.jsonl but has split "${result.data.split}"`);
    return result.data;
  });
}

async function loadAll(): Promise<{ fixtures: Map<string, PageTextFixture>; items: Record<Split, BenchmarkItem[]> }> {
  const [fixtures, dev, test] = await Promise.all([loadPageFixtures(), loadSplit("dev"), loadSplit("test")]);
  return { fixtures, items: { dev, test } };
}

function pageOf(fixtures: Map<string, PageTextFixture>, label: string, paper: VersionedArxivRef, page: number) {
  const fixture = fixtures.get(paperKey(paper));
  assert.ok(fixture, `${label}: no page-text fixture for ${paperKey(paper)}`);
  const entry = fixture.pages[page - 1];
  assert.ok(entry, `${label}: ${paperKey(paper)} has no page ${page}`);
  return entry;
}

/** Returns the referenced text after checking the offsets are in range and the span holds letters or digits. */
function spanText(fixtures: Map<string, PageTextFixture>, label: string, span: { paper: VersionedArxivRef; page: number; start: number; end: number }): string {
  const { text } = pageOf(fixtures, label, span.paper, span.page);
  assert.ok(span.start >= 0 && span.start < span.end && span.end <= text.length, `${label}: [${span.start}, ${span.end}) is outside page ${span.page} (length ${text.length})`);
  const slice = text.slice(span.start, span.end);
  assert.ok(normForMatch(slice).length > 0, `${label}: span has no letters or digits`);
  return slice;
}

function countOccurrences(text: string, needle: string): number {
  let count = 0;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) count += 1;
  return count;
}

describe("retrieval benchmark v0 page-text fixtures", () => {
  it("are page-text streams of the pinned pdf.js version with consecutive pages", async () => {
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as { dependencies: Record<string, string> };
    const expected = `pdfjs-${pkg.dependencies["pdfjs-dist"]}/${PAGE_TEXT_VERSION}`;
    const fixtures = await loadPageFixtures();
    assert.ok(fixtures.size >= 6, "expected at least six papers");
    for (const [key, fixture] of fixtures) {
      assert.equal(fixture.extractorVersion, expected, `${key}: extractorVersion`);
      fixture.pages.forEach((entry, index) => {
        assert.equal(entry.page, index + 1, `${key}: pages must be numbered 1..N in order`);
        const [x0, y0, x1, y1] = entry.view;
        assert.ok(x0 < x1 && y0 < y1, `${key} page ${entry.page}: empty view box`);
      });
      assert.ok(fixture.pages.some((entry) => entry.text.length > 0), `${key}: no text on any page`);
    }
  });

  it("are all listed in the README with their PDF SHA-256", async () => {
    const readme = await readFile(new URL("README.md", ROOT), "utf8");
    for (const [key, fixture] of await loadPageFixtures()) {
      assert.ok(readme.includes(`https://arxiv.org/abs/${key}`), `README does not link ${key}`);
      assert.ok(readme.includes(fixture.pdfSha256), `README does not record the SHA-256 of ${key}`);
    }
  });
});

describe("retrieval benchmark v0 items", () => {
  it("validate, have unique IDs across splits, and cover every category in both splits", async () => {
    const { items } = await loadAll();
    const all = [...items.dev, ...items.test];
    assert.ok(all.length >= 100, `expected at least 100 items, found ${all.length}`);
    const ids = new Set<string>();
    for (const item of all) {
      assert.ok(!ids.has(item.id), `duplicate item id ${item.id}`);
      ids.add(item.id);
    }
    for (const split of SPLITS) {
      const categories = new Set(items[split].map((item) => item.category));
      for (const category of BenchmarkCategorySchema.options) assert.ok(categories.has(category), `${split} has no ${category} item`);
    }
  });

  it("split by paper: no paper appears in both dev and test", async () => {
    const { items } = await loadAll();
    const papersOf = (split: Split) => new Set(items[split].flatMap((item) => item.papers.map(paperKey)));
    const dev = papersOf("dev");
    const test = papersOf("test");
    for (const key of dev) assert.ok(!test.has(key), `${key} is used by both dev and test items`);
  });

  it("point every gold span, distractor and selection at non-empty text of the referenced fixture", async () => {
    const { fixtures, items } = await loadAll();
    const used = new Set<string>();
    for (const item of [...items.dev, ...items.test]) {
      for (const paper of item.papers) {
        assert.ok(fixtures.has(paperKey(paper)), `${item.id}: no page-text fixture for ${paperKey(paper)}`);
        used.add(paperKey(paper));
      }
      item.gold.spans.forEach((span, index) => spanText(fixtures, `${item.id} gold[${index}]`, span));
      (item.gold.distractors ?? []).forEach((span, index) => spanText(fixtures, `${item.id} distractor[${index}]`, span));
      const { selection } = item;
      if (selection?.type === "pdf_text") {
        const selected = spanText(fixtures, `${item.id} selection`, selection);
        if (item.category === "repeated_phrase") {
          const { text } = pageOf(fixtures, item.id, selection.paper, selection.page);
          assert.ok(countOccurrences(text, selected) >= 2, `${item.id}: a repeated_phrase selection must occur at least twice on its page`);
        }
      } else if (selection?.type === "pdf_region") {
        const [vx0, vy0, vx1, vy1] = pageOf(fixtures, `${item.id} selection`, selection.paper, selection.page).view;
        const [x0, y0, x1, y1] = selection.rect;
        assert.ok(x0 >= vx0 && y0 >= vy0 && x1 <= vx1 && y1 <= vy1, `${item.id}: region ${JSON.stringify(selection.rect)} is outside the page view box`);
      }
    }
    for (const key of fixtures.keys()) assert.ok(used.has(key), `fixture ${key} is not used by any item`);
  });
});
