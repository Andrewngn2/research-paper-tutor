/**
 * The PDF geometry layer (T0046; plan §5.4 `build_pdf`, §5.6, §7.2–7.3, §11.1): server-side pdf.js page text and
 * line boxes. Server-only (it loads the Node legacy build of `pdfjs-dist`).
 *
 * **Page text** is `toStoredPageText(buildPageText(getTextContent().items).text)` from `anchors/page-text.ts`, with the
 * default `getTextContent()` parameters the browser viewer (T0052) also uses, so every stored offset means the same
 * character in the browser text layer (the storage form only replaces U+0000 and unpaired surrogates, one unit for
 * one). **Line boxes** are `[startOffset, endOffset, x0, y0, x1, y1]` in PDF user space (U,
 * `anchors/coords.ts`): offsets into the page text, and the union of the line's glyph boxes in points.
 *
 * **Lines** come from pdf.js items grouped by `hasEOL` and baseline proximity (§5.6): the stream is cut after every
 * item with `hasEOL`, and a fragment that continues the previous one to the right on an overlapping baseline (a
 * superscript, or a run pdf.js ended early) is joined back to it. A line's offsets exclude leading and trailing
 * whitespace; whitespace-only lines get no line box. Coordinates are rounded to 0.01 pt.
 *
 * **Parser controls (§11.1).** `pdfjs-dist` 6.4.299 has no `isEvalSupported` option: it no longer compiles fonts with
 * `eval`/`new Function` (the only `Function(` in its builds is core-js's `globalThis` fallback; see
 * `tests/document-pdf-layer.test.mts`). The controls it does have are set: no font faces, no system fonts, no XFA, no
 * worker-side fetching, and no cMap, standard-font or wasm URL, so the parser loads nothing beyond the bytes given.
 * Limits (§5.4): ≤50 MB, ≤300 pages, ≤2 M characters of page text, 5 s per page, 120 s in total. Over a limit →
 * `LIMIT_EXCEEDED`; bytes pdf.js cannot open (not a PDF, truncated, encrypted with a user password) →
 * `PDF_UNPARSEABLE`; a document with no text at all (scanned; OCR is a non-goal) → `NO_TEXT`.
 */
import { buildPageText, PAGE_TEXT_VERSION, toStoredPageText } from "../anchors/page-text.ts";
import type { Rotation } from "../anchors/coords.ts";
import type { LineBox } from "../research/contracts.ts";

export type PdfLayerLimits = {
  maxBytes: number;
  maxPages: number;
  /** Characters of page text over the whole document. */
  maxPageTextChars: number;
  /** Time to load and extract one page. */
  pageTimeoutMs: number;
  /** Time for the whole extraction, from opening the document to the last page. */
  totalBudgetMs: number;
};

/** §5.4 resource limits for a build. */
export const PDF_LAYER_LIMITS: Readonly<PdfLayerLimits> = Object.freeze({
  maxBytes: 52_428_800,
  maxPages: 300,
  maxPageTextChars: 2_000_000,
  pageTimeoutMs: 5_000,
  totalBudgetMs: 120_000,
});

export type PdfLayerErrorCode = "PDF_UNPARSEABLE" | "LIMIT_EXCEEDED" | "NO_TEXT";

/** A build-stopping problem with the PDF itself. `reason` is a short, log-safe detail (never PDF content). */
/**
 * Thrown when the caller's own deadline (the invocation's remaining time), not the build budget, stops extraction.
 * That is not the PDF's fault, so the step retries it.
 */
export class PdfLayerDeadlineError extends Error {
  constructor() {
    super("The extraction ran out of invocation time.");
    this.name = "PdfLayerDeadlineError";
  }
}

export class PdfLayerError extends Error {
  // Explicit fields rather than parameter properties, so Node's type-stripping test runner can load this file.
  readonly code: PdfLayerErrorCode;
  readonly reason: string;

  constructor(code: PdfLayerErrorCode, reason: string) {
    super(`${code}: ${reason}`);
    this.name = "PdfLayerError";
    this.code = code;
    this.reason = reason;
  }
}

/** The fields of a pdf.js `TextItem` this module reads. */
export type PdfLayerTextItem = {
  str: string;
  hasEOL: boolean;
  transform: readonly number[];
  width: number;
  height: number;
  fontName?: string;
};
export type PdfLayerContentItem = PdfLayerTextItem | { type: string; str?: undefined };
export type PdfLayerTextStyle = { ascent: number; descent: number; vertical?: boolean };

/** One item's place in its page text and its U-space box (internal to the layer and the structure builder). */
export type PdfLineItem = { start: number; end: number; x0: number; y0: number; x1: number; y1: number };

/** A text line: offsets into the page text (whitespace-trimmed), its U box, and what the structure builder needs. */
export type PdfLine = {
  start: number;
  end: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** The font size (text-space height) that covers most of the line's characters, rounded to 0.1 pt. */
  fontSize: number;
  /** The largest font size in the line, rounded to 0.1 pt (math rows are often dominated by sub- and superscripts). */
  maxFontSize: number;
  /** The baseline of the line's first visible item. */
  baseline: number;
  /** Whether the text runs vertically or is rotated (not left-to-right horizontal). */
  rotated: boolean;
  /** Items with visible text, in content order. */
  items: PdfLineItem[];
};

export type PdfLayerPage = {
  page: number;
  /** pdf.js `page.view` in U. */
  viewBox: [number, number, number, number];
  /** The page's own `/Rotate`. */
  rotation: Rotation;
  /** The page text stream (§7.3) in its stored form (`toStoredPageText`). */
  text: string;
  lineBoxes: LineBox[];
  lines: PdfLine[];
};

export type PdfLayer = {
  /** `pdfjs-<version>/pt-v1`, stored with the build (§7.3). */
  extractorVersion: string;
  pages: PdfLayerPage[];
  stats: { pageCount: number; items: number; chars: number };
};

const round2 = (value: number) => Math.round(value * 100) / 100 + 0; // `+ 0` turns -0 into 0.
const round1 = (value: number) => Math.round(value * 10) / 10 + 0;
const isBlank = (text: string) => !/\S/.test(text);

function isTextItem(item: PdfLayerContentItem): item is PdfLayerTextItem {
  return typeof item.str === "string";
}

function normalizeRotation(value: number): Rotation {
  const degrees = ((Math.round(value / 90) * 90) % 360 + 360) % 360;
  return degrees === 90 || degrees === 180 || degrees === 270 ? degrees : 0;
}

/** Ascent and descent as fractions of the font size, clamped to plausible values (pdf.js reports 0 when unknown). */
function verticalExtent(style: PdfLayerTextStyle | undefined): { ascent: number; descent: number } {
  const ascent = style && style.ascent > 0 ? Math.min(Math.max(style.ascent, 0.5), 1.2) : 0.8;
  const descent = style && style.descent < 0 ? Math.max(style.descent, -0.5) : -0.2;
  return { ascent, descent };
}

type ItemGeometry = { box: [number, number, number, number]; baseline: number; size: number; rotated: boolean };

/** The U-space box of one item: its advance along the text direction times its ascent/descent across it. */
function itemGeometry(item: PdfLayerTextItem, style: PdfLayerTextStyle | undefined): ItemGeometry | null {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = item.transform;
  if (![a, b, c, d, e, f, item.width, item.height].every(Number.isFinite)) return null;
  const alongLength = Math.hypot(a, b);
  const acrossLength = Math.hypot(c, d);
  if (alongLength === 0 || acrossLength === 0) return null;
  const vertical = style?.vertical === true;
  const along: [number, number] = [a / alongLength, b / alongLength];
  const across: [number, number] = [c / acrossLength, d / acrossLength];
  const size = vertical ? item.width : item.height;
  const advance = vertical ? item.height : item.width;
  const { ascent, descent } = verticalExtent(style);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const t of [0, advance]) {
    for (const s of [descent * size, ascent * size]) {
      xs.push(e + along[0] * t + across[0] * s);
      ys.push(f + along[1] * t + across[1] * s);
    }
  }
  const rotated = vertical || Math.abs(b) > 1e-6 * alongLength || a < 0;
  return { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], baseline: f, size, rotated };
}

type Fragment = {
  start: number;
  end: number;
  items: Array<PdfLineItem & { size: number; chars: number; baseline: number; rotated: boolean }>;
};

function fragmentBox(fragment: Fragment): [number, number, number, number] | null {
  if (fragment.items.length === 0) return null;
  return [
    Math.min(...fragment.items.map((item) => item.x0)),
    Math.min(...fragment.items.map((item) => item.y0)),
    Math.max(...fragment.items.map((item) => item.x1)),
    Math.max(...fragment.items.map((item) => item.y1)),
  ];
}

function dominantSize(fragment: Fragment): number {
  const bySize = new Map<number, number>();
  for (const item of fragment.items) bySize.set(round1(item.size), (bySize.get(round1(item.size)) ?? 0) + item.chars);
  let best = 0;
  let bestChars = -1;
  for (const [size, chars] of [...bySize].sort(([left], [right]) => left - right)) {
    if (chars > bestChars) { best = size; bestChars = chars; }
  }
  return best;
}

/**
 * Whether an item that pdf.js put on the same line as `last` (no `hasEOL` between them) really is on it: the same
 * orientation, not starting left of `last`, and vertically overlapping it by at least half of the smaller height.
 * Horizontal gaps of any size are kept (justified text, table rows), since pdf.js chose not to end the line.
 */
function sharesLine(last: Fragment["items"][number], next: ItemGeometry): boolean {
  if (last.rotated !== next.rotated) return false;
  if (last.rotated) return true;
  const [x0, y0, , y1] = next.box;
  if (x0 < last.x0 - 0.5 * Math.max(last.size, next.size, 1)) return false;
  const overlap = Math.min(last.y1, y1) - Math.max(last.y0, y0);
  const smaller = Math.min(last.y1 - last.y0, y1 - y0);
  return smaller <= 0 || overlap >= 0.5 * smaller;
}

/**
 * Whether `next` continues `previous` on the same visual line: horizontal text, starting at most 1.5 font sizes
 * right of where `previous` ends (or slightly overlapping it), with vertical extents that overlap by at least half of
 * the smaller one. This rejoins superscripts, subscripts and runs that pdf.js ended early, but never a column jump.
 */
function continuesLine(previous: Fragment, next: Fragment): boolean {
  const before = fragmentBox(previous);
  const after = fragmentBox(next);
  if (!before || !after) return false;
  if (previous.items.some((item) => item.rotated) || next.items.some((item) => item.rotated)) return false;
  const size = Math.max(dominantSize(previous), dominantSize(next), 1);
  const gap = after[0] - before[2];
  if (gap > 1.5 * size || gap < -0.5 * size) return false;
  const overlap = Math.min(before[3], after[3]) - Math.max(before[1], after[1]);
  const smaller = Math.min(before[3] - before[1], after[3] - after[1]);
  return smaller > 0 && overlap >= 0.5 * smaller;
}

function toLine(fragment: Fragment, text: string): PdfLine | null {
  let start = fragment.start;
  let end = fragment.end;
  while (start < end && isBlank(text[start])) start += 1;
  while (end > start && isBlank(text[end - 1])) end -= 1;
  const box = fragmentBox(fragment);
  if (start >= end || !box) return null;
  const first = fragment.items[0];
  return {
    start, end,
    x0: round2(box[0]), y0: round2(box[1]), x1: round2(box[2]), y1: round2(box[3]),
    fontSize: dominantSize(fragment),
    maxFontSize: Math.max(...fragment.items.map((item) => round1(item.size))),
    baseline: round2(first.baseline),
    rotated: fragment.items.some((item) => item.rotated),
    items: fragment.items.map((item) => ({ start: item.start, end: item.end, x0: round2(item.x0), y0: round2(item.y0), x1: round2(item.x1), y1: round2(item.y1) })),
  };
}

export type PageLayerInput = {
  page: number;
  view: readonly number[];
  rotate: number;
  items: readonly PdfLayerContentItem[];
  styles?: Readonly<Record<string, PdfLayerTextStyle>>;
};

/** Builds one page's text, lines and line boxes from its `getTextContent()` result. Pure and deterministic. */
export function buildPageLayer(input: PageLayerInput): PdfLayerPage {
  const stream = buildPageText(input.items);
  const text = toStoredPageText(stream.text);
  const { itemStarts } = stream;
  const fragments: Fragment[] = [];
  let current: Fragment | null = null;
  let index = 0;
  for (const item of input.items) {
    if (!isTextItem(item)) continue;
    const start = itemStarts[index];
    index += 1;
    const end = start + item.str.length;
    const geometry = isBlank(item.str) ? null : itemGeometry(item, item.fontName ? input.styles?.[item.fontName] : undefined);
    const last = current?.items.at(-1);
    if (current && last && geometry && !sharesLine(last, geometry)) {
      // pdf.js did not flag the line end, but the item is elsewhere on the page: start a new line before it.
      fragments.push(current);
      current = null;
    }
    current ??= { start, end, items: [] };
    current.end = end;
    if (geometry) {
      const [x0, y0, x1, y1] = geometry.box;
      current.items.push({ start, end, x0, y0, x1, y1, size: geometry.size, chars: item.str.trim().length, baseline: geometry.baseline, rotated: geometry.rotated });
    }
    if (item.hasEOL) {
      fragments.push(current);
      current = null;
    }
  }
  if (current) fragments.push(current);

  const merged: Fragment[] = [];
  for (const fragment of fragments) {
    const previous = merged.at(-1);
    if (previous && continuesLine(previous, fragment)) {
      previous.end = fragment.end;
      previous.items.push(...fragment.items);
    } else {
      merged.push({ ...fragment, items: [...fragment.items] });
    }
  }

  const lines = merged.map((fragment) => toLine(fragment, text)).filter((line): line is PdfLine => line !== null);
  const [vx0 = 0, vy0 = 0, vx1 = 0, vy1 = 0] = input.view;
  return {
    page: input.page,
    viewBox: [vx0, vy0, vx1, vy1],
    rotation: normalizeRotation(input.rotate),
    text,
    lineBoxes: lines.map((line): LineBox => [line.start, line.end, line.x0, line.y0, line.x1, line.y1]),
    lines,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// pdf.js
// ---------------------------------------------------------------------------------------------------------------

type PdfjsModule = typeof import("pdfjs-dist");

let pdfjsModule: Promise<PdfjsModule> | null = null;

/**
 * The Node legacy build. It runs pdf.js's worker code on the main thread (a "fake worker"), importing
 * `pdf.worker.mjs` next to `pdf.mjs`; `next.config.ts` traces that file into the routes that run ingestion steps.
 */
function loadPdfjs(): Promise<PdfjsModule> {
  pdfjsModule ??= import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdfjsModule;
}

/** `pdfjs-<version>/pt-v1` for the loaded pdf.js. */
export async function pdfExtractorVersion(): Promise<string> {
  const pdfjs = await loadPdfjs();
  return `pdfjs-${pdfjs.version}/${PAGE_TEXT_VERSION}`;
}

class StageTimeout extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new StageTimeout()), Math.max(ms, 0));
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "unknown";
}

export type ExtractPdfLayerOptions = {
  limits?: Partial<PdfLayerLimits>;
  now?: () => number;
  /** Epoch ms after which extraction stops with {@link PdfLayerDeadlineError} (the step's own deadline). */
  deadline?: number;
};

/**
 * Opens the PDF with pdf.js and builds every page's layer. Throws {@link PdfLayerError} for a PDF that cannot be
 * built; any other error is unexpected (a bug or the runtime) and is rethrown as is. The input bytes are copied, so
 * the caller's buffer is never detached.
 */
export async function extractPdfLayer(bytes: Uint8Array, options: ExtractPdfLayerOptions = {}): Promise<PdfLayer> {
  const limits: PdfLayerLimits = { ...PDF_LAYER_LIMITS, ...options.limits };
  const now = options.now ?? Date.now;
  const budgetEnd = now() + limits.totalBudgetMs;
  const callerEnd = options.deadline ?? Number.POSITIVE_INFINITY;
  const deadline = Math.min(budgetEnd, callerEnd);
  /** The error for running out of time: the build budget is the PDF's limit; the caller's deadline is not. */
  const outOfTime = (): Error => (callerEnd < budgetEnd ? new PdfLayerDeadlineError() : new PdfLayerError("LIMIT_EXCEEDED", "build_timeout"));
  if (bytes.byteLength > limits.maxBytes) throw new PdfLayerError("LIMIT_EXCEEDED", "pdf_bytes");
  if (bytes.byteLength === 0) throw new PdfLayerError("PDF_UNPARSEABLE", "empty");

  const pdfjs = await loadPdfjs();
  const extractorVersion = `pdfjs-${pdfjs.version}/${PAGE_TEXT_VERSION}`;
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    verbosity: 0,
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    useWorkerFetch: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
  });
  try {
    let document: Awaited<typeof task.promise>;
    try {
      document = await withTimeout(task.promise, Math.min(limits.pageTimeoutMs, deadline - now()));
    } catch (error: unknown) {
      if (error instanceof StageTimeout) throw deadline - now() <= 0 ? outOfTime() : new PdfLayerError("LIMIT_EXCEEDED", "open_timeout");
      throw new PdfLayerError("PDF_UNPARSEABLE", errorName(error));
    }
    if (document.numPages < 1) throw new PdfLayerError("PDF_UNPARSEABLE", "no_pages");
    if (document.numPages > limits.maxPages) throw new PdfLayerError("LIMIT_EXCEEDED", "pages");

    const pages: PdfLayerPage[] = [];
    let chars = 0;
    let items = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const remaining = deadline - now();
      if (remaining <= 0) throw outOfTime();
      let layer: PdfLayerPage;
      try {
        layer = await withTimeout((async () => {
          const page = await document.getPage(pageNumber);
          const content = await page.getTextContent();
          const built = buildPageLayer({ page: pageNumber, view: page.view, rotate: page.rotate, items: content.items, styles: content.styles });
          items += content.items.length;
          page.cleanup();
          return built;
        })(), Math.min(limits.pageTimeoutMs, remaining));
      } catch (error: unknown) {
        if (error instanceof StageTimeout) throw remaining < limits.pageTimeoutMs ? outOfTime() : new PdfLayerError("LIMIT_EXCEEDED", "page_timeout");
        throw new PdfLayerError("PDF_UNPARSEABLE", `page_${errorName(error)}`);
      }
      chars += layer.text.length;
      if (chars > limits.maxPageTextChars) throw new PdfLayerError("LIMIT_EXCEEDED", "page_text_chars");
      pages.push(layer);
    }
    if (pages.every((page) => isBlank(page.text))) throw new PdfLayerError("NO_TEXT", "no_text");
    return { extractorVersion, pages, stats: { pageCount: pages.length, items, chars } };
  } finally {
    await task.destroy().catch(() => undefined);
  }
}
