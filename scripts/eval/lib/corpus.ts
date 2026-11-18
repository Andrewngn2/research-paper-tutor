/**
 * The benchmark corpus (plan §12.1; fixtures/research/benchmark/README.md): the six CC BY papers, their PDFs, their
 * doc-v1 builds and their chunk sets.
 *
 * Builds come from one of two sources, both produced by the shipped builders:
 * - `pdf`: the PDF (a local path, the cache, or one gated download from arXiv) through `extractPdfLayer()` and
 *   `buildPdfStructure()`, exactly as the `build_pdf` step stores it (src/lib/ingestion/build-pdf.ts), cached as JSON.
 * - `fixture`: the committed text-free element fixtures (fixtures/research/doc-v1-elements/, written by T0047 from the
 *   same builder) with the committed page text. Same elements, but no line boxes or element boxes, so citations can
 *   only be `element_only`. Offline fallback for harness validation.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { toStoredPageText } from "../../../src/lib/anchors/page-text.ts";
import { extractPdfLayer } from "../../../src/lib/document/pdf-layer.ts";
import { PDF_BUILDER_VERSION, buildPdfStructure } from "../../../src/lib/document/pdf-structure.ts";
import { ARXIV_GATE_PAUSE_MS, createArxivDownloader, type RequestGate } from "../../../src/lib/ingestion/arxiv-fetch.ts";
import { MAX_PDF_BYTES, PDF_REQUEST_TIMEOUT_MS, arxivPdfDownloadUrl } from "../../../src/lib/ingestion/sources.ts";
import {
  BuildQualitySchema, DocumentContentSchema, ElementKindSchema, elementIdFor,
  type BuildQuality, type DocumentElement, type DocumentPage,
} from "../../../src/lib/research/contracts.ts";
import { chunkDocument, type ChunkSet } from "../../../src/lib/retrieval/chunker.ts";
import type { Split } from "./benchmark.ts";
import { BENCHMARK_DIR, CACHE_DIR, ELEMENT_FIXTURE_DIR, readJson, sha256Hex, writeFileAtomic, writeJson } from "./common.ts";

export type CorpusPaper = {
  /** `2609.00505v1`. */
  key: string;
  arxivId: string;
  version: number;
  split: Split;
  title: string;
  authors: string[];
  pages: number;
  pdfSha256: string;
};

/** All six papers are CC BY 4.0 (benchmark README). */
export const CORPUS_LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";

/**
 * The corpus table of the benchmark README (the single source of titles, authors, splits and PDF SHA-256s),
 * cross-checked against each page-text fixture's `pdfSha256`.
 */
export function loadCorpus(): CorpusPaper[] {
  const readme = readFileSync(`${BENCHMARK_DIR}README.md`, "utf8");
  const row = /^\| \[`(\d{4}\.\d{4,5})v(\d+)`\]\([^)]*\) \([^)]*\) \| (dev|test) \| (.+?) \| (.+?) \| (\d+) \| `([a-f0-9]{64})` \|$/gm;
  const papers: CorpusPaper[] = [];
  for (const match of readme.matchAll(row)) {
    const [, arxivId, version, split, title, authors, pages, pdfSha256] = match;
    const paper: CorpusPaper = {
      key: `${arxivId}v${version}`, arxivId, version: Number(version), split: split === "dev" ? "dev" : "test",
      title, authors: authors.split(", ").map((name) => name.trim()), pages: Number(pages), pdfSha256,
    };
    const fixture = loadPageFixture(paper.key);
    if (fixture.pdfSha256 !== paper.pdfSha256 || fixture.pages.length !== paper.pages) throw new Error(`${paper.key}: README and page fixture disagree.`);
    papers.push(paper);
  }
  if (papers.length !== 6) throw new Error(`Expected the six benchmark papers in the README corpus table, found ${papers.length}.`);
  return papers;
}

const PageFixtureSchema = z.object({
  arxivId: z.string(), version: z.int(), extractorVersion: z.string(), pdfSha256: z.string(),
  pages: z.array(z.object({ page: z.int().min(1), view: z.tuple([z.number(), z.number(), z.number(), z.number()]), text: z.string() })),
});
export type PageFixture = z.infer<typeof PageFixtureSchema>;

export function loadPageFixture(key: string): PageFixture {
  return PageFixtureSchema.parse(readJson(`${BENCHMARK_DIR}pages/${key}.json`));
}

// ---------------------------------------------------------------------------------------------------------------
// PDFs
// ---------------------------------------------------------------------------------------------------------------

export const PDF_CACHE_DIR = `${CACHE_DIR}pdfs/`;

/** An in-process arXiv gate: one request at a time, at least 3 s after the previous one finished (§5.1). */
export function localArxivGate(pauseMs = ARXIV_GATE_PAUSE_MS): RequestGate {
  let lastFinished = 0;
  let queue: Promise<unknown> = Promise.resolve();
  return <T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> => {
    const run = queue.then(async () => {
      const wait = lastFinished + pauseMs - Date.now();
      if (wait > 0) await delay(wait, undefined, { signal });
      try {
        return await operation();
      } finally {
        lastFinished = Date.now();
      }
    });
    queue = run.catch(() => undefined);
    return run;
  };
}

export type PdfOrigin = "local" | "cache" | "download";

/**
 * The paper's PDF bytes, verified against the README SHA-256: `<pdfDir>/<key>.pdf` when given, else the cache, else
 * (only with `download`) one gated request to export.arxiv.org, saved to the cache. A mismatch is an error.
 */
export async function obtainPdf(paper: CorpusPaper, options: { pdfDir?: string; download: boolean; gate: RequestGate }): Promise<{ bytes: Uint8Array; origin: PdfOrigin }> {
  const verify = (bytes: Uint8Array, where: string) => {
    const digest = sha256Hex(bytes);
    if (digest !== paper.pdfSha256) throw new Error(`${paper.key}: ${where} has SHA-256 ${digest}, not the benchmark PDF ${paper.pdfSha256}.`);
    return bytes;
  };
  if (options.pdfDir) {
    const path = `${options.pdfDir.replace(/\/?$/, "/")}${paper.key}.pdf`;
    if (existsSync(path)) return { bytes: verify(new Uint8Array(readFileSync(path)), path), origin: "local" };
  }
  const cached = `${PDF_CACHE_DIR}${paper.key}.pdf`;
  if (existsSync(cached)) return { bytes: verify(new Uint8Array(readFileSync(cached)), cached), origin: "cache" };
  if (!options.download) throw new Error(`${paper.key}: no PDF in ${options.pdfDir ?? "(no --pdf-dir)"} or ${PDF_CACHE_DIR}; pass --download to fetch it from arXiv.`);
  const download = createArxivDownloader({ gate: options.gate, requestTimeoutMs: PDF_REQUEST_TIMEOUT_MS });
  const bytes = verify(await download(arxivPdfDownloadUrl(paper.arxivId, paper.version), MAX_PDF_BYTES, AbortSignal.timeout(5 * 60_000)), "the downloaded PDF");
  writeFileAtomic(cached, bytes);
  return { bytes, origin: "download" };
}

// ---------------------------------------------------------------------------------------------------------------
// Builds
// ---------------------------------------------------------------------------------------------------------------

export type BuildSource = "pdf" | "fixture";

export type CorpusBuild = {
  paper: string;
  source: BuildSource;
  builderVersion: string;
  extractorVersion: string;
  pdfSha256: string;
  quality: BuildQuality;
  pages: DocumentPage[];
  elements: DocumentElement[];
};

const CorpusBuildHeaderSchema = z.object({
  paper: z.string(), source: z.enum(["pdf", "fixture"]), builderVersion: z.string().min(1), extractorVersion: z.string().min(1),
  pdfSha256: z.string().regex(/^[a-f0-9]{64}$/), quality: BuildQualitySchema,
});

export const BUILD_CACHE_DIR = `${CACHE_DIR}builds/`;
const buildPath = (key: string) => `${BUILD_CACHE_DIR}${key}.pdf-build.json`;

/** The shipped PDF build of the bytes, in the form the `build_pdf` step stores. */
export async function buildFromPdf(paper: CorpusPaper, bytes: Uint8Array): Promise<CorpusBuild> {
  const layer = await extractPdfLayer(bytes);
  const structure = buildPdfStructure(layer.pages);
  const pages: DocumentPage[] = layer.pages.map((page) => ({ page: page.page, viewBox: page.viewBox, rotation: page.rotation, text: page.text, lineBoxes: page.lineBoxes }));
  return {
    paper: paper.key, source: "pdf", builderVersion: PDF_BUILDER_VERSION, extractorVersion: layer.extractorVersion, pdfSha256: paper.pdfSha256,
    quality: { pageCount: pages.length, warnings: structure.warnings, stats: structure.stats }, pages, elements: structure.elements,
  };
}

export function saveBuild(build: CorpusBuild): string {
  if (build.source !== "pdf") throw new Error("Only PDF builds are cached; fixture builds are rebuilt from the repository.");
  const path = buildPath(build.paper);
  writeJson(path, build);
  return path;
}

const ElementRowSchema = z.tuple([ElementKindSchema, z.int().min(1), z.int().min(0), z.int().min(0), z.array(z.int().min(0))]).rest(z.string());
const ElementFixtureSchema = z.object({
  arxivId: z.string(), version: z.int(), builderVersion: z.string(), extractorVersion: z.string(), pdfSha256: z.string(),
  elements: z.array(ElementRowSchema),
});

/** The doc-v1 build reconstructed from the committed element fixture and page text (no boxes, no line boxes). */
export function buildFromElementFixture(paper: CorpusPaper): CorpusBuild {
  const fixture = ElementFixtureSchema.parse(readJson(`${ELEMENT_FIXTURE_DIR}${paper.key}.json`));
  const pageFixture = loadPageFixture(paper.key);
  if (fixture.pdfSha256 !== paper.pdfSha256) throw new Error(`${paper.key}: the element fixture is of another PDF.`);
  const pages: DocumentPage[] = pageFixture.pages.map((page) => ({ page: page.page, viewBox: page.view, rotation: 0, text: toStoredPageText(page.text), lineBoxes: [] }));
  const elements: DocumentElement[] = fixture.elements.map(([kind, page, start, end, path, label], ordinal) => ({
    id: elementIdFor(ordinal), ordinal, kind, sectionPath: path.map(elementIdFor), text: pages[page - 1].text.slice(start, end),
    ...(label === undefined ? {} : { label }),
    pdfSpans: [{ page, start, end }], boxes: [], location: { status: "exact", confidence: 1 }, source: "pdf",
  }));
  return {
    paper: paper.key, source: "fixture", builderVersion: fixture.builderVersion, extractorVersion: fixture.extractorVersion, pdfSha256: paper.pdfSha256,
    quality: { pageCount: pages.length, warnings: [] }, pages, elements,
  };
}

/** Elements whose (kind, span, section path, label) differ between two builds of one paper; 0 means the same structure. */
export function structureDifferences(a: CorpusBuild, b: CorpusBuild): number {
  const signature = (element: DocumentElement) => JSON.stringify([element.kind, element.pdfSpans, element.sectionPath, element.label ?? null, element.text]);
  const left = a.elements.map(signature);
  const right = b.elements.map(signature);
  let differences = Math.abs(left.length - right.length);
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) if (left[index] !== right[index]) differences += 1;
  return differences;
}

/**
 * The build to evaluate: the cached PDF build when it exists (`auto` or `pdf`), else the element-fixture build
 * (`auto` or `fixture`). `pdf` without a cached build is an error: run build-fixtures.mts first.
 */
export function loadBuild(paper: CorpusPaper, preference: "auto" | BuildSource): CorpusBuild {
  const path = buildPath(paper.key);
  if (preference !== "fixture" && existsSync(path)) {
    const raw = readJson(path);
    const header = CorpusBuildHeaderSchema.parse(raw);
    const content = DocumentContentSchema.parse({ pages: (raw as { pages: unknown }).pages, elements: (raw as { elements: unknown }).elements, relations: [] });
    if (header.paper !== paper.key || header.pdfSha256 !== paper.pdfSha256 || header.builderVersion !== PDF_BUILDER_VERSION) {
      throw new Error(`${path} is stale (paper, PDF or builder version changed); run build-fixtures.mts again.`);
    }
    return { ...header, pages: content.pages, elements: content.elements };
  }
  if (preference === "pdf") throw new Error(`${paper.key}: no cached PDF build at ${path}; run scripts/eval/build-fixtures.mts first.`);
  return buildFromElementFixture(paper);
}

export function cachedPdfBuilds(): string[] {
  if (!existsSync(BUILD_CACHE_DIR)) return [];
  return readdirSync(BUILD_CACHE_DIR).filter((name) => name.endsWith(".pdf-build.json")).map((name) => name.replace(/\.pdf-build\.json$/, "")).sort();
}

/** The shipped chunker over the build, with the paper title as the `chunk` step passes it. */
export function chunkBuild(paper: CorpusPaper, build: CorpusBuild): ChunkSet {
  return chunkDocument({ title: paper.title, elements: build.elements });
}
