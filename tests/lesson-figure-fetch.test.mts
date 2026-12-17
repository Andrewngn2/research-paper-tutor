import assert from "node:assert/strict";
import test from "node:test";
import { ArxivError } from "../src/lib/ingestion/arxiv-fetch.ts";
import {
  MAX_IMAGE_BYTES, MAX_TOTAL_IMAGE_BYTES, clearFigureHtmlCacheForTests, collectLessonFigures, imageTypeOf,
} from "../src/lib/lesson-figure-fetch.ts";

const ID = "2609.00693v1";
const BASE = `https://arxiv.org/html/${ID}/`;
const HTML_URL = `https://arxiv.org/html/${ID}`;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];
const GIF = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];

function bytes(head: number[], size = head.length) {
  const out = new Uint8Array(Math.max(size, head.length));
  out.set(head);
  return out;
}
function fig(id: string, label: string, src: string) {
  return `<figure id="${id}" class="ltx_figure"><img class="ltx_graphics" src="${ID}/${src}" width="400" height="200"><figcaption><span class="ltx_tag">${label}: </span>A caption.</figcaption></figure>`;
}
const html = (...figures: string[]) => `<html><body><article class="ltx_document">${figures.join("")}</article></body></html>`;
const members = [{ title: "Intro", occurrence: 1, content: "See Figure 1 and Figure 2 and Figure 3." }];
const enc = (text: string) => new TextEncoder().encode(text);

function fake(responses: Record<string, Uint8Array | Error>) {
  const urls: string[] = [];
  const download = async (url: string, _limit: number, signal: AbortSignal) => {
    urls.push(url);
    signal.throwIfAborted();
    const response = responses[url];
    if (response === undefined) throw new ArxivError("NOT_AVAILABLE", "missing");
    if (response instanceof Error) throw response;
    return response;
  };
  return { urls, download };
}

test("collects a section's figures and their images", async () => {
  clearFigureHtmlCacheForTests();
  const { urls, download } = fake({
    [HTML_URL]: enc(html(fig("F1", "Figure 1", "x1.png"), fig("F2", "Figure 2", "x2.jpg"))),
    [`${BASE}x1.png`]: bytes(PNG, 20),
    [`${BASE}x2.jpg`]: bytes(JPEG, 20),
  });
  const result = await collectLessonFigures({ versionedId: ID, members }, { download });
  assert.equal(result.figures.length, 2);
  assert.deepEqual(result.images.map((image) => [image.figureId, image.mimeType]), [["F1", "image/png"], ["F2", "image/jpeg"]]);
  assert.equal(result.images[0].base64, Buffer.from(bytes(PNG, 20)).toString("base64"));
  assert.deepEqual(urls, [HTML_URL, `${BASE}x1.png`, `${BASE}x2.jpg`]);
});

test("a 404 for the HTML gives no figures", async () => {
  clearFigureHtmlCacheForTests();
  const { download } = fake({});
  assert.deepEqual(await collectLessonFigures({ versionedId: ID, members }, { download }), { figures: [], images: [] });
});

test("GATE_BUSY on an image gives that figure no image", async () => {
  clearFigureHtmlCacheForTests();
  const { download } = fake({
    [HTML_URL]: enc(html(fig("F1", "Figure 1", "x1.png"), fig("F2", "Figure 2", "x2.png"))),
    [`${BASE}x1.png`]: new ArxivError("GATE_BUSY", "busy"),
    [`${BASE}x2.png`]: bytes(PNG, 20),
  });
  const result = await collectLessonFigures({ versionedId: ID, members }, { download });
  assert.equal(result.figures.length, 2);
  assert.deepEqual(result.images.map((image) => image.figureId), ["F2"]);
});

test("the budget stops slow downloads", async () => {
  clearFigureHtmlCacheForTests();
  const download = (_url: string, _limit: number, signal: AbortSignal) =>
    new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => resolve(enc("late")), 1000);
      signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); });
    });
  const started = Date.now();
  const result = await collectLessonFigures({ versionedId: ID, members }, { download, budgetMs: 50 });
  assert.ok(Date.now() - started < 800);
  assert.deepEqual(result, { figures: [], images: [] });
});

test("SVG, GIF and oversized images are not sent", async () => {
  clearFigureHtmlCacheForTests();
  const limits: number[] = [];
  const responses = {
    [HTML_URL]: enc(html(fig("F1", "Figure 1", "a.svg"), fig("F2", "Figure 2", "b.gif"), fig("F3", "Figure 3", "c.png"))),
    [`${BASE}a.svg`]: enc("<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
    [`${BASE}b.gif`]: bytes(GIF, 20),
    [`${BASE}c.png`]: new ArxivError("TOO_LARGE", "big"),
  };
  const inner = fake(responses);
  const download = (url: string, limit: number, signal: AbortSignal) => { limits.push(limit); return inner.download(url, limit, signal); };
  const result = await collectLessonFigures({ versionedId: ID, members }, { download });
  assert.equal(result.figures.length, 3);
  assert.deepEqual(result.images, []);
  assert.deepEqual(limits.slice(1), [MAX_IMAGE_BYTES, MAX_IMAGE_BYTES, MAX_IMAGE_BYTES]);
});

test("the total image cap stops further images", async () => {
  clearFigureHtmlCacheForTests();
  const big = MAX_IMAGE_BYTES;
  const { download } = fake({
    [HTML_URL]: enc(html(fig("F1", "Figure 1", "a.png"), fig("F2", "Figure 2", "b.png"), fig("F3", "Figure 3", "c.png"))),
    [`${BASE}a.png`]: bytes(PNG, big),
    [`${BASE}b.png`]: bytes(PNG, big),
    [`${BASE}c.png`]: bytes(PNG, 100),
  });
  // Shrink nothing: 3 MB + 3 MB fits in 8 MB, so use a fourth large pair to exceed it.
  const first = await collectLessonFigures({ versionedId: ID, members }, { download });
  assert.equal(first.images.length, 3);
  assert.ok(MAX_TOTAL_IMAGE_BYTES >= 2 * big);

  clearFigureHtmlCacheForTests();
  const sizes = [big, big, big, 100];
  const names = ["a", "b", "c", "d"];
  const responses: Record<string, Uint8Array> = {
    [HTML_URL]: enc(html(...names.map((n, i) => fig(`F${i + 1}`, `Figure ${i + 1}`, `${n}.png`)))),
  };
  names.forEach((n, i) => { responses[`${BASE}${n}.png`] = bytes(PNG, sizes[i]); });
  const second = await collectLessonFigures(
    { versionedId: ID, members: [{ title: "Intro", occurrence: 1, content: "Figure 1 Figure 2 Figure 3 Figure 4" }] },
    { download: fake(responses).download },
  );
  // 3 MB + 3 MB = 6 MB; the third 3 MB would reach 9 MB > 8 MB and is skipped; the small fourth still fits.
  assert.deepEqual(second.images.map((image) => image.figureId), ["F1", "F2", "F4"]);
});

test("the HTML is fetched once per paper while cached", async () => {
  clearFigureHtmlCacheForTests();
  let clock = 1_000;
  const { urls, download } = fake({
    [HTML_URL]: enc(html(fig("F1", "Figure 1", "x1.png"))),
    [`${BASE}x1.png`]: bytes(PNG, 20),
  });
  const now = () => clock;
  await collectLessonFigures({ versionedId: ID, members }, { download, now });
  await collectLessonFigures({ versionedId: ID, members }, { download, now });
  assert.equal(urls.filter((url) => url === HTML_URL).length, 1);
  clock += 31 * 60 * 1000;
  await collectLessonFigures({ versionedId: ID, members }, { download, now });
  assert.equal(urls.filter((url) => url === HTML_URL).length, 2);
});

test("the cache keeps at most 10 papers and evicts the oldest", async () => {
  clearFigureHtmlCacheForTests();
  const responses: Record<string, Uint8Array> = {};
  for (let i = 0; i < 11; i++) responses[`https://arxiv.org/html/2609.${1000 + i}v1`] = enc(html());
  const { urls, download } = fake(responses);
  for (let i = 0; i < 11; i++) await collectLessonFigures({ versionedId: `2609.${1000 + i}v1`, members }, { download });
  await collectLessonFigures({ versionedId: "2609.1000v1", members }, { download });
  assert.equal(urls.filter((url) => url.endsWith("2609.1000v1")).length, 2);
});

test("imageTypeOf recognises PNG, JPEG and WebP only", () => {
  assert.equal(imageTypeOf(bytes(PNG)), "image/png");
  assert.equal(imageTypeOf(bytes(JPEG)), "image/jpeg");
  assert.equal(imageTypeOf(bytes(WEBP)), "image/webp");
  assert.equal(imageTypeOf(bytes(GIF)), null);
  assert.equal(imageTypeOf(enc("<svg></svg>")), null);
  assert.equal(imageTypeOf(new Uint8Array()), null);
});

test("a figure image that is skipped is logged with its reason, not its bytes (T0108)", async (t) => {
  clearFigureHtmlCacheForTests();
  const warn = t.mock.method(console, "warn", () => {});
  const { download } = fake({
    [HTML_URL]: enc(html(fig("F1", "Figure 1", "x1.png"), fig("F2", "Figure 2", "x2.gif"))),
    [`${BASE}x2.gif`]: bytes(GIF, 20),
  });
  const result = await collectLessonFigures({ versionedId: ID, members }, { download });
  assert.equal(result.images.length, 0);
  assert.deepEqual(warn.mock.calls.map((call) => call.arguments), [
    ["Figure image skipped", { figureId: "F1", reason: "NOT_AVAILABLE" }],
    ["Figure image skipped", { figureId: "F2", reason: "unsupported-type" }],
  ]);
});

// T0129: a paper's figures and images are fetched from arXiv once and stored for every later lesson.
function memoryStore(options: { failing?: boolean } = {}) {
  const papers = new Map<string, unknown>();
  const images = new Map<string, { figureId: string; mimeType: "image/png" | "image/jpeg" | "image/webp"; base64: string; bytes: number }>();
  const fail = async () => { if (options.failing) throw new Error("storage down"); };
  return {
    papers, images,
    store: {
      async loadFigures(versionedId: string) { await fail(); return (papers.get(versionedId) as never) ?? null; },
      async saveFigures(versionedId: string, figures: unknown) { await fail(); papers.set(versionedId, structuredClone(figures)); },
      async loadImages(versionedId: string, figureIds: readonly string[]) {
        await fail();
        return figureIds.flatMap((figureId) => images.get(`${versionedId}/${figureId}`) ?? []);
      },
      async saveImage(versionedId: string, image: { figureId: string; mimeType: "image/png" | "image/jpeg" | "image/webp"; base64: string; bytes: number }) {
        await fail();
        images.set(`${versionedId}/${image.figureId}`, image);
      },
    },
  };
}

test("a second lesson for the same paper reads stored figures and makes no arXiv request (T0129)", async () => {
  clearFigureHtmlCacheForTests();
  const memory = memoryStore();
  const first = fake({
    [HTML_URL]: enc(html(fig("F1", "Figure 1", "x1.png"), fig("F2", "Figure 2", "x2.jpg"))),
    [`${BASE}x1.png`]: bytes(PNG, 20),
    [`${BASE}x2.jpg`]: bytes(JPEG, 20),
  });
  const firstResult = await collectLessonFigures({ versionedId: ID, members }, { download: first.download, store: memory.store });
  assert.equal(first.urls.length, 3);
  assert.equal(memory.images.size, 2);

  clearFigureHtmlCacheForTests();
  const second = fake({});
  const secondResult = await collectLessonFigures({ versionedId: ID, members }, { download: second.download, store: memory.store });
  assert.deepEqual(second.urls, [], "no HTML or image request once stored");
  assert.deepEqual(secondResult, firstResult);
});

test("a failed image is retried by a later lesson, not stored as missing", async () => {
  clearFigureHtmlCacheForTests();
  const memory = memoryStore();
  const first = fake({
    [HTML_URL]: enc(html(fig("F1", "Figure 1", "x1.png"), fig("F2", "Figure 2", "x2.png"))),
    [`${BASE}x1.png`]: new ArxivError("GATE_BUSY", "busy"),
    [`${BASE}x2.png`]: bytes(PNG, 20),
  });
  await collectLessonFigures({ versionedId: ID, members }, { download: first.download, store: memory.store });
  assert.deepEqual([...memory.images.keys()], [`${ID}/F2`]);

  const second = fake({ [`${BASE}x1.png`]: bytes(PNG, 24) });
  const result = await collectLessonFigures({ versionedId: ID, members }, { download: second.download, store: memory.store });
  assert.deepEqual(second.urls, [`${BASE}x1.png`], "only the missing image is downloaded");
  assert.deepEqual(result.images.map(({ figureId }) => figureId), ["F1", "F2"]);
});

test("an HTML failure stores nothing, and a store failure falls back to downloading", async () => {
  clearFigureHtmlCacheForTests();
  const memory = memoryStore();
  await collectLessonFigures({ versionedId: ID, members }, { download: fake({}).download, store: memory.store });
  assert.equal(memory.papers.size, 0, "a missing HTML page is not stored as a paper without figures");

  clearFigureHtmlCacheForTests();
  const broken = memoryStore({ failing: true });
  const { urls, download } = fake({
    [HTML_URL]: enc(html(fig("F1", "Figure 1", "x1.png"))),
    [`${BASE}x1.png`]: bytes(PNG, 20),
  });
  const result = await collectLessonFigures({ versionedId: ID, members }, { download, store: broken.store });
  assert.equal(urls.length, 2);
  assert.deepEqual(result.images.map(({ figureId }) => figureId), ["F1"]);
});
