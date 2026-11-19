/**
 * HTML↔PDF alignment (T0056; plan §5.6 "HTML builder + aligner"). A pure, deterministic function that locates each
 * element of the LaTeXML structure layer (`html-layer.ts`, `source: "html"`, unlocated) in the stored PDF page text
 * of the PDF layer (`pdf-layer.ts`), and gives it `pdfSpans`, `boxes` and a location status. No I/O, no clock, no
 * randomness: the same pages and elements always give the same result.
 *
 * **Normalization** (both sides, `normForMatchWithMap` from `anchors/normalize.ts`, the T0039/T0040 matching
 * contract): only letters and digits are kept, lowercased; each character is NFKD-decomposed and its combining marks
 * removed. So whitespace and line breaks vanish (the page-text rule's spaces between pdf.js items too), ligatures
 * fold (ﬁ → fi), diacritics fold (ö → o, and the PDF form "H¨ older" → "holder"), math alphanumerics fold (𝑡 → t),
 * quotes, dashes, hyphens and soft hyphens vanish (so a line-end hyphenation "exam-\nple" reads "example"), and
 * U+FFFD (the stored form of U+0000 and lone surrogates) vanishes. **Inline math (F084)** is MathML glyph text in the
 * HTML and glyph text in the PDF; after normalization only its letters and digits remain on both sides
 * (`ρ˙t,χ` → `ρtχ`; spacing accents such as U+02D9 decompose to a combining mark and vanish). Where the two glyph
 * orders still differ (scripts, fractions), the anchor chain bridges the difference and only the characters the
 * bridge actually matches count (below). No contract change and no math-free text is needed. Before normalizing,
 * both sides fold three glyphs PDFs print for letters ({@link ALIGNMENT_FOLDS}: `∆` U+2206 for `Δ`, and the dotless
 * `ı`/`ȷ` of split accents such as "F´ ısica"), one UTF-16 unit for one, so no offset moves. Big-operator glyphs that
 * PDFs map to letters (`∑` printed as "P" or "X") are not folded; the bridge absorbs them.
 *
 * **Text elements** (title, abstract, headings, paragraphs, list items, theorem-like blocks, references, captions,
 * footnotes, author blocks, algorithms): the normalized element text is searched in the normalized PDF stream (all
 * pages concatenated in page order):
 * 1. **Exact substring** from a monotone cursor (the end of the last located flow element): within
 *    {@link CURSOR_WINDOW} characters ahead for texts of {@link LONG_TEXT} characters or more, within
 *    {@link SHORT_WINDOW} (and unique there) for shorter ones. Then, for texts of {@link GLOBAL_MIN} characters or
 *    more, an exact match that is unique in the whole document (out of order).
 * 2. **Rare anchors:** every {@link ANCHOR_LENGTH}-character window of the element text that occurs exactly once in
 *    the PDF stream and once in the element ("rare": unique on both sides) is an anchor `(h, p)`. The anchors are
 *    chained by the longest increasing subsequence of `p` (patience sorting, in `h` order), the chain is cut where the
 *    PDF skips more than {@link MAX_SKIP} characters beyond the HTML (and the cluster with the most anchors is kept),
 *    consecutive anchors become runs. Each gap between runs (and the stretch before the first and after the last) is
 *    searched the same way one level down, with {@link LOCAL_ANCHOR_LENGTH}-character windows unique within that gap
 *    on both sides. Every run is then **extended to its boundaries** character by character while both sides agree,
 *    and taken back where it reaches fewer than {@link MIN_LINE_EXTENSION} characters into another PDF line (a
 *    coincidence such as "kine-⏎MNRAS" matching "kinem…"). Between two runs, gaps of at most {@link BRIDGE_MAX}
 *    characters and similar length on both sides are **bridged**: the longest common subsequence of the two gaps
 *    counts as matched (inline-math glyph order). Flow elements first use only anchors at or after the cursor; if
 *    that scores below 0.6 the whole document is used.
 * 3. **Score** = matched normalized characters / normalized characters of the element. ≥ {@link ALIGNED_MIN} →
 *    `aligned`, ≥ {@link APPROXIMATE_MIN} → `approximate`, lower → `unlocated` (no spans, no boxes). Confidence is the
 *    score, floored to four decimals before the status is chosen, so `aligned` always has confidence ≥ 0.9.
 * 4. **Between aligned neighbours:** a flow element still unlocated (including those shorter than the anchor length,
 *    such as "Methods") is searched exactly in the stream between its nearest located flow neighbours and accepted
 *    when it occurs once there. A heading is also tried without its section number ("2 Methods" → "Methods",
 *    T0039 contract change 6), scored against the text actually searched.
 * Flow elements (title, abstract, headings, paragraphs, list items, theorem-like, references) move the cursor;
 * floats (captions, footnotes, author blocks, `other`, algorithms) are searched in the whole document and never move
 * it. A caption is searched without its LaTeXML tag ("Figure 3:"), since PDFs print "Fig. 3." (T0039); when the
 * global search is not exact, it is also searched inside the doc-v1 caption with the same label (templated captions
 * such as "Evolution of … for μ/T = 0.442 / 0.848" share every long window), and with its tag, exact and unique
 * ("Algorithm 2 CCTM").
 *
 * **Spans** are exact `[start, end)` UTF-16 offsets into the stored page text (`toStoredPageText`): each matched run
 * maps back through the normalization map, which never splits a surrogate pair. Runs on one page join into one span
 * unless a whole PDF line with no matched character lies between them (a footnote, a running head, a float); runs
 * never join across pages. The first span is extended back over opening punctuation and a printed caption tag or
 * section number on its line; the last span is extended over closing punctuation. **Boxes** come from the PDF lines a
 * span covers, clipped to the items inside the span, one box per run of lines that goes down the page (a column
 * change or a page starts a new box).
 *
 * **Equations** get a region between the spans of their located flow neighbours: (a) the doc-v1 equation block whose
 * label `(N)` equals the HTML `label` (the PDF equation-number item), else a right-half line item `(N)`; (b) the
 * equation's glyph text, matched exactly or by anchors inside that region; (c) failing both, the lines of the region
 * when it is on one page, at most {@link EQUATION_REGION_LINES} lines, and holds no other unlocated equation. All are
 * `approximate`; see {@link CONFIDENCE}. **Figures and tables** get a region inferred between their located caption
 * and the nearest text block above or below it (above when the caption follows the body in the HTML, below
 * otherwise), widened to the PDF lines (labels, cells) in that band; a table whose cell text matches the PDF by
 * anchors uses those spans and lines instead. Region methods are always `approximate` (a text-derived region's
 * confidence is its score, capped at 0.89); nothing below `approximate` gets a box.
 *
 * **Bounds.** With N the normalized PDF characters and L an element's normalized length: normalization and the
 * anchor index are O(N) time; the index is three typed arrays of 2^⌈log2 2N⌉ slots (9 bytes a slot, so at most
 * 36 MiB at the PDF layer's 2,000,000-character limit and 0.6–2.3 MiB for the 7–33-page benchmark papers), plus the
 * stream's offset maps (9 bytes a character). Each element costs O(L log L) for anchors and chaining, O(W) for a
 * windowed exact search (W ≤ {@link CURSOR_WINDOW} + L, or N once for a short float), O({@link LOCAL_MAX}) per
 * locally refined gap and O({@link BRIDGE_MAX}²) per bridged gap. Neighbour gaps and equation regions are bounded by
 * {@link GAP_MAX} characters. Inputs above {@link ALIGN_LIMITS} (the PDF layer's and the HTML layer's own limits)
 * throw {@link AlignmentLimitError}. The six benchmark papers align in 4–22 ms each on a development laptop.
 */
import { normForMatchWithMap } from "../anchors/normalize.ts";
import type { DocumentElement, ElementKind, LocationStatus, PageSpan } from "../research/contracts.ts";
import type { PdfLayerPage, PdfLine } from "./pdf-layer.ts";

/** The aligner's version, recorded in build stats by the combiner. Bump it whenever the output can change. */
export const ALIGNER_VERSION = "align-v1";

export const ALIGNED_MIN = 0.9;
export const APPROXIMATE_MIN = 0.6;
/** Anchor length in normalized characters (the plan's "8-gram"; see the verification record for the choice). */
export const ANCHOR_LENGTH = 12;
/** Normalized length from which a text is searched by itself (shorter ones only between aligned neighbours). */
export const MIN_SEARCH = 12;
/** Normalized length from which an exact match may be far from the cursor. */
export const LONG_TEXT = 40;
/** Normalized length from which an exact match unique in the whole document is accepted out of order. */
export const GLOBAL_MIN = 24;
export const CURSOR_WINDOW = 60_000;
export const SHORT_WINDOW = 3_000;
/** How far (normalized characters) a flow element's anchors may run ahead of the cursor. */
export const ANCHOR_WINDOW = 120_000;
/** The largest PDF skip beyond the HTML inside one element (running heads, footnotes, a float page). */
export const MAX_SKIP = 6_000;
/** The largest gap on either side between two runs that is bridged by a longest common subsequence. */
export const BRIDGE_MAX = 48;
/** Local anchor length inside a gap between runs, and the largest gap searched for local anchors. */
export const LOCAL_ANCHOR_LENGTH = 6;
export const LOCAL_MAX = 4_000;
/** The largest stream range searched between two neighbours. */
export const GAP_MAX = 20_000;
export const EQUATION_REGION_LINES = 12;

/** Fixed confidences of the region methods (all `approximate`). */
export const CONFIDENCE = Object.freeze({
  equationLabelAndText: 0.85,
  equationLabel: 0.8,
  equationGap: 0.6,
  captionRegion: 0.6,
  /** Text-derived regions (an equation's or a table's own glyph text) use their score, capped below `aligned`. */
  regionTextCap: 0.89,
});

export type AlignLimits = { maxStreamChars: number; maxElements: number };
export const ALIGN_LIMITS: Readonly<AlignLimits> = Object.freeze({ maxStreamChars: 2_000_000, maxElements: 20_000 });

export class AlignmentLimitError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`Alignment limit exceeded: ${reason}.`);
    this.name = "AlignmentLimitError";
    this.reason = reason;
  }
}

export type ElementBox = DocumentElement["boxes"][number];

export type AlignMethod =
  | "exact" | "exact_global" | "anchors" | "anchors_global" | "between_neighbours" | "heading_title" | "caption_label"
  | "equation_label" | "equation_label_text" | "equation_text" | "equation_gap" | "caption_region" | "table_text"
  | "too_short" | "not_found" | "no_text" | "no_region";

export type ElementAlignment = {
  status: LocationStatus;
  confidence: number;
  pdfSpans: PageSpan[];
  boxes: ElementBox[];
  method: AlignMethod;
  /** Normalized characters searched for (text methods) and matched. */
  total: number;
  matched: number;
  /** Found behind the cursor or far ahead of it. */
  outOfOrder: boolean;
};

export type AlignInput = {
  pages: readonly PdfLayerPage[];
  /** The doc-v1 elements of the same PDF layer (`buildPdfStructure`), for equation labels and region bounds. */
  pdfElements: readonly DocumentElement[];
  /** The HTML layer's elements in HTML order (`buildHtmlLayer`). */
  htmlElements: readonly DocumentElement[];
};

export type AlignResult = {
  /** One alignment per HTML element, in the same order. */
  alignments: ElementAlignment[];
  /** The normalized PDF stream the alignment used (the combiner reuses it to measure overlap). */
  stream: PdfStream;
  stats: { streamChars: number; anchorsTried: number };
};

// ---------------------------------------------------------------------------------------------------------------
// The normalized PDF stream
// ---------------------------------------------------------------------------------------------------------------

/** PDF glyphs folded to the letter the HTML writes, before `normForMatch` (each one UTF-16 unit for one). */
export const ALIGNMENT_FOLDS: Readonly<Record<string, string>> = Object.freeze({ "\u2206": "\u0394", "\u0131": "i", "\u0237": "j" });
const FOLDABLE = /[\u2206\u0131\u0237]/g;
const fold = (text: string) => text.replace(FOLDABLE, (character) => ALIGNMENT_FOLDS[character] ?? character);

/** The alignment form of a text: {@link ALIGNMENT_FOLDS}, then `normForMatch` (letters and digits, folded). */
export function normalizeForAlignment(text: string): string {
  return normForMatchWithMap(fold(text)).text;
}

export type PdfStream = {
  /** Normalized letters and digits of every page, in page order. */
  text: string;
  /** `pageStarts[i]` is where page index `i` begins in `text`; the last entry is `text.length`. */
  pageStarts: number[];
  /** Source `[start, end)` in its page text of each normalized character. */
  sourceStarts: Int32Array;
  sourceEnds: Int32Array;
  /** 1 where a PDF line (or a page) starts: the first normalized character of each line. */
  breaks: Uint8Array;
};

export function buildPdfStream(pages: readonly { text: string; lines?: readonly PdfLine[] }[], maxChars = ALIGN_LIMITS.maxStreamChars): PdfStream {
  const parts: string[] = [];
  const starts: number[][] = [];
  const ends: number[][] = [];
  const pageStarts: number[] = [];
  let length = 0;
  for (const page of pages) {
    const normalized = normForMatchWithMap(fold(page.text));
    pageStarts.push(length);
    length += normalized.text.length;
    if (length > maxChars) throw new AlignmentLimitError("stream_chars");
    parts.push(normalized.text);
    starts.push(normalized.sourceStarts);
    ends.push(normalized.sourceEnds);
  }
  pageStarts.push(length);
  const sourceStarts = new Int32Array(length);
  const sourceEnds = new Int32Array(length);
  starts.forEach((values, index) => sourceStarts.set(values, pageStarts[index]));
  ends.forEach((values, index) => sourceEnds.set(values, pageStarts[index]));
  const stream: PdfStream = { text: parts.join(""), pageStarts, sourceStarts, sourceEnds, breaks: new Uint8Array(length) };
  pages.forEach((page, index) => {
    if (pageStarts[index] < pageStarts[index + 1]) stream.breaks[pageStarts[index]] = 1;
    for (const line of page.lines ?? []) {
      const at = streamPositionOf(stream, index, line.start);
      if (at < pageStarts[index + 1]) stream.breaks[at] = 1;
    }
  });
  return stream;
}

/** The page index of a stream position (the last page whose start is ≤ `position`). */
function pageIndexAt(stream: PdfStream, position: number): number {
  let low = 0;
  let high = stream.pageStarts.length - 2;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (stream.pageStarts[mid] <= position) low = mid; else high = mid - 1;
  }
  return low;
}

/** The first stream position on page index `pageIndex` whose source offset is ≥ `offset` (the page end if none). */
export function streamPositionOf(stream: PdfStream, pageIndex: number, offset: number): number {
  let low = stream.pageStarts[pageIndex];
  let high = stream.pageStarts[pageIndex + 1];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (stream.sourceStarts[mid] < offset) low = mid + 1; else high = mid;
  }
  return low;
}

// ---------------------------------------------------------------------------------------------------------------
// Rare anchors: a K-character index of the stream
// ---------------------------------------------------------------------------------------------------------------

const HASH_BASE = 0x01000193;

export type KmerIndex = { k: number; shift: number; mask: number; keys: Int32Array; firsts: Int32Array; counts: Uint8Array; power: number };

function hashPower(k: number): number {
  let power = 1;
  for (let index = 1; index < k; index += 1) power = Math.imul(power, HASH_BASE);
  return power;
}

/** Calls `visit(position, hash)` for every K-character window of `text`, with a rolling 32-bit polynomial hash. */
function forEachKmer(text: string, k: number, power: number, visit: (position: number, hash: number) => void): void {
  if (text.length < k) return;
  let hash = 0;
  for (let index = 0; index < k; index += 1) hash = (Math.imul(hash, HASH_BASE) + text.charCodeAt(index)) | 0;
  visit(0, hash);
  for (let position = 1; position + k <= text.length; position += 1) {
    hash = (hash - Math.imul(text.charCodeAt(position - 1), power)) | 0;
    hash = (Math.imul(hash, HASH_BASE) + text.charCodeAt(position + k - 1)) | 0;
    visit(position, hash);
  }
}

const slotOf = (hash: number, shift: number) => Math.imul(hash, 0x9e3779b1) >>> shift;

/**
 * Counts every K-window of the stream by hash (saturating at 2) and keeps its first position. Distinct windows with
 * the same 32-bit hash share an entry, which can only make a window look repeated (a lost anchor); a lookup always
 * verifies the characters, so a hash collision never creates an anchor.
 */
export function buildKmerIndex(text: string, k: number): KmerIndex {
  const windows = Math.max(0, text.length - k + 1);
  let bits = 4;
  while (1 << bits < 2 * windows) bits += 1;
  const size = 1 << bits;
  const index: KmerIndex = {
    k, shift: 32 - bits, mask: size - 1, keys: new Int32Array(size), firsts: new Int32Array(size), counts: new Uint8Array(size), power: hashPower(k),
  };
  forEachKmer(text, k, index.power, (position, hash) => {
    let slot = slotOf(hash, index.shift);
    while (index.counts[slot] !== 0 && index.keys[slot] !== hash) slot = (slot + 1) & index.mask;
    if (index.counts[slot] === 0) {
      index.keys[slot] = hash;
      index.firsts[slot] = position;
      index.counts[slot] = 1;
    } else if (index.counts[slot] === 1) {
      index.counts[slot] = 2;
    }
  });
  return index;
}

/** The single stream position of a window with this hash, or -1 when it is absent or repeated. */
function uniquePosition(index: KmerIndex, hash: number): number {
  let slot = slotOf(hash, index.shift);
  while (index.counts[slot] !== 0) {
    if (index.keys[slot] === hash) return index.counts[slot] === 1 ? index.firsts[slot] : -1;
    slot = (slot + 1) & index.mask;
  }
  return -1;
}

type Anchor = { h: number; p: number };

/** Anchors of `needle`: windows unique in the needle and in the stream, verified, with `p` in `[from, to)`. */
export function findAnchors(stream: string, index: KmerIndex, needle: string, from: number, to: number): Anchor[] {
  const { k } = index;
  const local = new Map<number, number>();
  const hashes: number[] = [];
  forEachKmer(needle, k, index.power, (_, hash) => {
    hashes.push(hash);
    local.set(hash, (local.get(hash) ?? 0) + 1);
  });
  const anchors: Anchor[] = [];
  hashes.forEach((hash, h) => {
    if (local.get(hash) !== 1) return;
    const p = uniquePosition(index, hash);
    if (p < from || p + k > to) return;
    if (stream.startsWith(needle.slice(h, h + k), p)) anchors.push({ h, p });
  });
  return anchors;
}

/** The longest chain of anchors with strictly increasing `p`, in `h` order (patience sorting; ties keep the first). */
export function longestIncreasingChain(anchors: readonly Anchor[]): Anchor[] {
  const tails: number[] = [];
  const previous = new Int32Array(anchors.length).fill(-1);
  anchors.forEach((anchor, index) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (anchors[tails[mid]].p < anchor.p) low = mid + 1; else high = mid;
    }
    if (low > 0) previous[index] = tails[low - 1];
    tails[low] = index;
  });
  const chain: Anchor[] = [];
  for (let index = tails.length > 0 ? tails[tails.length - 1] : -1; index >= 0; index = previous[index]) chain.push(anchors[index]);
  return chain.reverse();
}

/** Cuts the chain where the PDF skips more than {@link MAX_SKIP} beyond the HTML; keeps the cluster with most anchors. */
function bestCluster(chain: readonly Anchor[]): Anchor[] {
  let best: Anchor[] = [];
  let current: Anchor[] = [];
  chain.forEach((anchor, index) => {
    const last = chain[index - 1];
    if (last && anchor.p - last.p - (anchor.h - last.h) > MAX_SKIP) {
      if (current.length > best.length) best = current;
      current = [];
    }
    current.push(anchor);
  });
  return current.length > best.length ? current : best;
}

// ---------------------------------------------------------------------------------------------------------------
// Runs and scores
// ---------------------------------------------------------------------------------------------------------------

/** `needle[h, h + length)` equals `stream[p, p + length)`. */
export type Run = { h: number; p: number; length: number };
export type TextMatch = { runs: Run[]; matched: number; total: number; score: number; bridged: boolean[] };

function lcsLength(left: string, right: string): number {
  if (left.length === 0 || right.length === 0) return 0;
  let previous = new Uint8Array(right.length + 1);
  let current = new Uint8Array(right.length + 1);
  for (let i = 1; i <= left.length; i += 1) {
    for (let j = 1; j <= right.length; j += 1) {
      current[j] = left.charCodeAt(i - 1) === right.charCodeAt(j - 1) ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
    }
    [previous, current] = [current, previous];
  }
  return previous[right.length];
}

/** Chain anchors (each `k` long) to non-overlapping runs, joining anchors on one diagonal. */
function chainToRuns(chain: readonly Anchor[], k: number): Run[] {
  const runs: Run[] = [];
  for (const anchor of chain) {
    const last = runs[runs.length - 1];
    if (last && anchor.p - anchor.h === last.p - last.h && anchor.h <= last.h + last.length) {
      last.length = Math.max(last.length, anchor.h + k - last.h);
      continue;
    }
    const shift = last ? Math.max(0, last.h + last.length - anchor.h, last.p + last.length - anchor.p) : 0;
    if (shift >= k) continue;
    runs.push({ h: anchor.h + shift, p: anchor.p + shift, length: k - shift });
  }
  return runs;
}

/** Windows of `text[from, to)` of length `k` that occur exactly once there, by position. */
function uniqueWindows(text: string, from: number, to: number, k: number): Map<string, number> {
  const seen = new Map<string, number>();
  for (let at = from; at + k <= to; at += 1) {
    const window = text.slice(at, at + k);
    seen.set(window, seen.has(window) ? -1 : at);
  }
  return seen;
}

/**
 * Local anchors inside one gap (the same method one level down, patience-diff style): {@link LOCAL_ANCHOR_LENGTH}
 * windows unique in both `needle[hLow, hHigh)` and `stream[pLow, pHigh)`, chained by longest increasing subsequence.
 */
function localRuns(stream: string, needle: string, hLow: number, hHigh: number, pLow: number, pHigh: number): Run[] {
  const k = LOCAL_ANCHOR_LENGTH;
  if (hHigh - hLow < k || pHigh - pLow < k || pHigh - pLow > LOCAL_MAX || hHigh - hLow > LOCAL_MAX) return [];
  const inStream = uniqueWindows(stream, pLow, pHigh, k);
  const inNeedle = uniqueWindows(needle, hLow, hHigh, k);
  const anchors: Anchor[] = [];
  for (const [window, h] of inNeedle) {
    const p = inStream.get(window);
    if (h >= 0 && p !== undefined && p >= 0) anchors.push({ h, p });
  }
  anchors.sort((left, right) => left.h - right.h);
  return chainToRuns(longestIncreasingChain(anchors), k);
}

/** Fills each gap between runs, and the stretches before the first and after the last, with local runs. */
function refine(stream: string, needle: string, runs: readonly Run[], bounds: Bounds): Run[] {
  if (runs.length === 0) return [];
  const out: Run[] = [];
  const first = runs[0];
  const lead = first.h;
  out.push(...localRuns(stream, needle, 0, first.h, Math.max(bounds.from, first.p - Math.ceil(1.25 * lead) - 16), first.p));
  runs.forEach((run, index) => {
    out.push(run);
    const next = runs[index + 1];
    if (next) out.push(...localRuns(stream, needle, run.h + run.length, next.h, run.p + run.length, next.p));
  });
  const last = runs[runs.length - 1];
  const tail = needle.length - (last.h + last.length);
  const tailFrom = last.p + last.length;
  out.push(...localRuns(stream, needle, last.h + last.length, needle.length, tailFrom, Math.min(bounds.to, stream.length, tailFrom + Math.ceil(1.25 * tail) + 16)));
  return out;
}

/** Whether two gaps are close enough in length and small enough to compare character by character. */
function bridgeable(hGap: number, pGap: number): boolean {
  return hGap <= BRIDGE_MAX && pGap <= BRIDGE_MAX && Math.abs(hGap - pGap) <= Math.max(8, Math.max(hGap, pGap) / 2);
}

/**
 * Turns a chain into runs, fills the gaps with local anchors, extends every run to its boundaries, and scores the
 * result (run characters plus the longest common subsequence of each bridgeable gap).
 */
export function runsFromChain(stream: string, needle: string, chain: readonly Anchor[], k: number, bounds: Bounds): TextMatch {
  return scoreRuns(stream, needle, chainToRuns(chain, k), bounds);
}

/** A match of `needle` inside `stream[from, to)` from local anchors only (a labelled caption region), or null. */
export function localMatch(stream: string, needle: string, bounds: Bounds): TextMatch | null {
  const runs = localRuns(stream, needle, 0, needle.length, bounds.from, bounds.to);
  return runs.length > 0 ? scoreRuns(stream, needle, runs, bounds) : null;
}

/**
 * The search range, and the stream's line starts: a run that reaches fewer than {@link MIN_LINE_EXTENSION}
 * characters into another line at either end is a coincidence ("galaxy kine-⏎MNRAS" matches "kinem" of
 * "kinematics" with the "M" of the footer), so those characters are taken back.
 */
export type Bounds = { from: number; to: number; breaks?: Uint8Array };
export const MIN_LINE_EXTENSION = 3;

function trimAtLineEdges(run: Run, breaks: Uint8Array): void {
  for (let at = Math.min(run.p + run.length - 1, run.p + MIN_LINE_EXTENSION - 1); at > run.p; at -= 1) {
    if (breaks[at] !== 1) continue;
    run.h += at - run.p;
    run.length -= at - run.p;
    run.p = at;
    break;
  }
  const end = run.p + run.length;
  for (let at = Math.max(run.p + 1, end - MIN_LINE_EXTENSION + 1); at < end; at += 1) {
    if (breaks[at] !== 1) continue;
    run.length = at - run.p;
    break;
  }
}

function scoreRuns(stream: string, needle: string, seeds: readonly Run[], bounds: Bounds): TextMatch {
  const runs = refine(stream, needle, seeds, bounds);
  runs.forEach((run, index) => {
    const before = runs[index - 1];
    const hLow = before ? before.h + before.length : 0;
    const pLow = before ? before.p + before.length : bounds.from;
    while (run.h > hLow && run.p > pLow && needle.charCodeAt(run.h - 1) === stream.charCodeAt(run.p - 1)) {
      run.h -= 1;
      run.p -= 1;
      run.length += 1;
    }
  });
  runs.forEach((run, index) => {
    const after = runs[index + 1];
    const hHigh = after ? after.h : needle.length;
    const pHigh = after ? after.p : bounds.to;
    while (run.h + run.length < hHigh && run.p + run.length < pHigh && needle.charCodeAt(run.h + run.length) === stream.charCodeAt(run.p + run.length)) {
      run.length += 1;
    }
  });
  const { breaks } = bounds;
  if (breaks) runs.forEach((run) => trimAtLineEdges(run, breaks));
  const merged: Run[] = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && last.h + last.length === run.h && last.p + last.length === run.p) last.length += run.length;
    else merged.push({ ...run });
  }
  let matched = merged.reduce((sum, run) => sum + run.length, 0);
  const bridged: boolean[] = [];
  for (let index = 0; index + 1 < merged.length; index += 1) {
    const left = merged[index];
    const right = merged[index + 1];
    const hGap = right.h - (left.h + left.length);
    const pGap = right.p - (left.p + left.length);
    const bridge = bridgeable(hGap, pGap);
    bridged.push(bridge);
    if (bridge) matched += lcsLength(needle.slice(left.h + left.length, right.h), stream.slice(left.p + left.length, right.p));
  }
  const total = needle.length;
  return { runs: merged, matched, total, score: total > 0 ? matched / total : 0, bridged };
}

const exactMatch = (needle: string, p: number): TextMatch => ({ runs: [{ h: 0, p, length: needle.length }], matched: needle.length, total: needle.length, score: 1, bridged: [] });

/** The only occurrence of `needle` in `stream[from, to)`, or -1 when there is none or more than one. */
function uniqueIn(stream: string, needle: string, from: number, to: number): number {
  const first = stream.indexOf(needle, from);
  if (first < 0 || first + needle.length > to) return -1;
  const second = stream.indexOf(needle, first + 1);
  return second >= 0 && second + needle.length <= to ? -1 : first;
}

/** The first occurrence of `needle` in `stream[from, to)`, or -1. */
function firstIn(stream: string, needle: string, from: number, to: number): number {
  const window = stream.slice(Math.max(0, from), Math.min(stream.length, to));
  const at = window.indexOf(needle);
  return at < 0 ? -1 : at + Math.max(0, from);
}

/** A unique whole-document exact match via the index (O(L)): the needle's first window is unique and matches. */
function uniqueGlobal(stream: string, index: KmerIndex, needle: string): number {
  if (needle.length < index.k) return -1;
  for (const offset of [0, needle.length - index.k]) {
    let hash = 0;
    for (let at = offset; at < offset + index.k; at += 1) hash = (Math.imul(hash, HASH_BASE) + needle.charCodeAt(at)) | 0;
    const p = uniquePosition(index, hash);
    if (p >= 0 && p - offset >= 0 && stream.startsWith(needle, p - offset)) return p - offset;
  }
  return -1;
}

function anchorMatch(stream: string, index: KmerIndex, needle: string, bounds: Bounds, counter: { anchors: number }): TextMatch | null {
  const { from, to } = bounds;
  if (needle.length < index.k) return null;
  const anchors = findAnchors(stream, index, needle, from, to);
  counter.anchors += anchors.length;
  if (anchors.length === 0) return null;
  const chain = bestCluster(longestIncreasingChain(anchors));
  return runsFromChain(stream, needle, chain, index.k, bounds);
}

// ---------------------------------------------------------------------------------------------------------------
// Spans and boxes
// ---------------------------------------------------------------------------------------------------------------

/** The index of the first line whose start is ≥ `offset`. */
function firstLineFrom(lines: readonly PdfLine[], offset: number): number {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (lines[mid].start < offset) low = mid + 1; else high = mid;
  }
  return low;
}

/** Whether a whole line lies inside `[from, to)` of a page. */
function wholeLineBetween(lines: readonly PdfLine[], from: number, to: number): boolean {
  const index = firstLineFrom(lines, from);
  return index < lines.length && lines[index].end <= to;
}

/** The line containing `offset`, or null. */
function lineAt(lines: readonly PdfLine[], offset: number): PdfLine | null {
  const index = firstLineFrom(lines, offset + 1) - 1;
  const line = lines[index];
  return line && line.start <= offset && offset < line.end ? line : null;
}

const OPENING = /[([{“‘"'«]/u;
const CLOSING = /[.,;:!?)\]}”’"'»%]/u;
/** A printed caption tag or section number left of a match on its line. */
const LEADING_TAG = /^(?:(?:Supplementary\s+)?(?:Fig(?:ure)?s?|FIG(?:URE)?S?|Table|TABLE|Algorithm|ALGORITHM)\s*\.?\s*(?:S\s*)?[\dIVXL]+[a-z]?\s*[.:|]?|(?:\d{1,2}(?:\s*\.\s*\d{1,2}){0,3}|[IVXL]{1,6}|[A-Z])\s*\.?)\s*$/;

type Piece = { pageIndex: number; start: number; end: number };

function extendStart(page: PdfLayerPage, start: number, allowTag: boolean): number {
  const line = lineAt(page.lines, start);
  if (allowTag && line && start > line.start && LEADING_TAG.test(page.text.slice(line.start, start))) return line.start;
  let at = start;
  while (at > 0 && start - at < 2 && OPENING.test(page.text[at - 1])) at -= 1;
  return at;
}

function extendEnd(page: PdfLayerPage, end: number): number {
  let at = end;
  while (at < page.text.length && at - end < 3 && CLOSING.test(page.text[at])) at += 1;
  return at;
}

/**
 * Maps runs to page spans: each run splits at page boundaries; neighbouring pieces on a page join unless a whole line
 * lies between them (bridged runs always join).
 */
export function spansFromRuns(stream: PdfStream, pages: readonly PdfLayerPage[], runs: readonly Run[], bridged: readonly boolean[], allowTag: boolean): PageSpan[] {
  const pieces: Array<Piece & { bridgeBefore: boolean }> = [];
  runs.forEach((run, runIndex) => {
    let at = run.p;
    const end = run.p + run.length;
    let first = true;
    while (at < end) {
      const pageIndex = pageIndexAt(stream, at);
      const stop = Math.min(end, stream.pageStarts[pageIndex + 1]);
      pieces.push({ pageIndex, start: stream.sourceStarts[at], end: stream.sourceEnds[stop - 1], bridgeBefore: first && runIndex > 0 && bridged[runIndex - 1] === true });
      first = false;
      at = stop;
    }
  });
  const joined: Piece[] = [];
  for (const piece of pieces) {
    const last = joined[joined.length - 1];
    if (last && last.pageIndex === piece.pageIndex && (piece.bridgeBefore || piece.start <= last.end || !wholeLineBetween(pages[piece.pageIndex].lines, last.end, piece.start))) {
      last.end = Math.max(last.end, piece.end);
    } else {
      joined.push({ pageIndex: piece.pageIndex, start: piece.start, end: piece.end });
    }
  }
  if (joined.length > 0) {
    const first = joined[0];
    first.start = extendStart(pages[first.pageIndex], first.start, allowTag);
    const last = joined[joined.length - 1];
    last.end = extendEnd(pages[last.pageIndex], last.end);
  }
  return joined.map((piece) => ({ page: pages[piece.pageIndex].page, start: piece.start, end: piece.end }));
}

/**
 * Boxes of a span: its lines clipped to the items inside it, one box per run of lines going down the page, or one
 * box for the whole span (`union`, for display math, whose lines go up and down).
 */
export function boxesForSpan(page: PdfLayerPage, span: PageSpan, union = false): ElementBox[] {
  const boxes: ElementBox[] = [];
  let current: ElementBox | null = null;
  let last: ElementBox | null = null;
  for (let index = Math.max(0, firstLineFrom(page.lines, span.start) - 1); index < page.lines.length; index += 1) {
    const line = page.lines[index];
    if (line.start >= span.end) break;
    if (line.end <= span.start) continue;
    const items = line.items.filter((item) => item.end > span.start && item.start < span.end);
    if (items.length === 0) continue;
    const x0 = Math.min(...items.map((item) => item.x0));
    const y0 = Math.min(...items.map((item) => item.y0));
    const x1 = Math.max(...items.map((item) => item.x1));
    const y1 = Math.max(...items.map((item) => item.y1));
    // A new box when the line is not on the previous line's row (math fragments are) and lies wholly above the box
    // or beside it: a column change.
    const sameRow = last !== null && Math.min(y1, last.y1) - Math.max(y0, last.y0) >= 0.5 * Math.min(y1 - y0, last.y1 - last.y0);
    const newColumn = !union && current !== null && !sameRow && (y0 >= current.y1 - 1 || x0 > current.x1 + 1 || x1 < current.x0 - 1);
    if (current === null || newColumn) {
      current = { page: page.page, x0, y0, x1, y1 };
      boxes.push(current);
    } else {
      current.x0 = Math.min(current.x0, x0);
      current.y0 = Math.min(current.y0, y0);
      current.x1 = Math.max(current.x1, x1);
      current.y1 = Math.max(current.y1, y1);
    }
    last = { page: page.page, x0, y0, x1, y1 };
  }
  return boxes;
}

function boxesForSpans(pages: readonly PdfLayerPage[], spans: readonly PageSpan[], union = false): ElementBox[] {
  const byNumber = new Map(pages.map((page) => [page.page, page]));
  return spans.flatMap((span) => {
    const page = byNumber.get(span.page);
    return page ? boxesForSpan(page, span, union) : [];
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Element roles and alignment texts
// ---------------------------------------------------------------------------------------------------------------

const FLOW_KINDS: ReadonlySet<ElementKind> = new Set(["title", "abstract", "heading", "paragraph", "list_item", "theorem_like", "reference_entry"]);
const FLOAT_TEXT_KINDS: ReadonlySet<ElementKind> = new Set(["figure_caption", "table_caption", "footnote", "author_block", "other", "algorithm"]);

export const isFlowKind = (kind: ElementKind) => FLOW_KINDS.has(kind);
export const isTextKind = (kind: ElementKind) => FLOW_KINDS.has(kind) || FLOAT_TEXT_KINDS.has(kind);

/** The text a caption is searched by: without its LaTeXML tag ("Figure 3: …" → "…"). */
export function alignmentText(element: Pick<DocumentElement, "kind" | "text" | "label">): string {
  const { text, label } = element;
  if ((element.kind === "figure_caption" || element.kind === "table_caption") && label && text.startsWith(label)) {
    return text.slice(label.length).replace(/^[\s:.|]+/u, "");
  }
  return text;
}

/** A heading without its section number ("2.1 Data" → "Data"), or null when it has none. */
export function headingTitle(text: string): string | null {
  const match = text.match(/^(?:Appendix\s+)?(?:[A-Z]{0,2}\d{1,2}(?:\.\d{1,2}){0,3}|[IVXL]{1,6}|[A-Z])\.?\s+(?=\S)/);
  return match ? text.slice(match[0].length) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// The aligner
// ---------------------------------------------------------------------------------------------------------------

const floor4 = (value: number) => Math.floor(value * 10_000) / 10_000;

function statusFor(score: number): { status: LocationStatus; confidence: number } {
  const confidence = floor4(Math.min(1, Math.max(0, score)));
  return { status: confidence >= ALIGNED_MIN ? "aligned" : confidence >= APPROXIMATE_MIN ? "approximate" : "unlocated", confidence };
}

const unlocated = (method: AlignMethod, total = 0, matched = 0): ElementAlignment => ({
  status: "unlocated", confidence: 0, pdfSpans: [], boxes: [], method, total, matched, outOfOrder: false,
});

type Located = { start: number; end: number };
type Found = { match: TextMatch; method: AlignMethod; outOfOrder: boolean };

class Aligner {
  readonly pages: readonly PdfLayerPage[];
  readonly stream: PdfStream;
  readonly index: KmerIndex;
  readonly counter = { anchors: 0 };

  constructor(pages: readonly PdfLayerPage[]) {
    this.pages = pages;
    this.stream = buildPdfStream(pages);
    this.index = buildKmerIndex(this.stream.text, ANCHOR_LENGTH);
  }

  bounds(from: number, to: number): Bounds {
    return { from, to, breaks: this.stream.breaks };
  }

  /** The stream range of a set of spans (first start, last end). */
  rangeOf(spans: readonly PageSpan[]): Located | null {
    if (spans.length === 0) return null;
    const pageIndex = (page: number) => this.pages.findIndex((candidate) => candidate.page === page);
    const first = spans[0];
    const last = spans[spans.length - 1];
    const firstIndex = pageIndex(first.page);
    const lastIndex = pageIndex(last.page);
    if (firstIndex < 0 || lastIndex < 0) return null;
    return { start: streamPositionOf(this.stream, firstIndex, first.start), end: streamPositionOf(this.stream, lastIndex, last.end) };
  }

  located(match: TextMatch, method: AlignMethod, allowTag: boolean, outOfOrder: boolean, region = false): ElementAlignment {
    // A region method (an equation's or a table's own glyph text) stays `approximate` (§5.6), whatever its score.
    const { status, confidence } = statusFor(region ? Math.min(match.score, CONFIDENCE.regionTextCap) : match.score);
    if (status === "unlocated") return unlocated(method, match.total, match.matched);
    const pdfSpans = spansFromRuns(this.stream, this.pages, match.runs, match.bridged, allowTag);
    return { status, confidence, pdfSpans, boxes: boxesForSpans(this.pages, pdfSpans, region), method, total: match.total, matched: match.matched, outOfOrder };
  }

  /** A span clipped to the stream range `[from, to)` (a doc-v1 block can hold a neighbour's lines). */
  clip(span: PageSpan, from: number, to: number): PageSpan {
    const pageIndex = this.pages.findIndex((page) => page.page === span.page);
    if (pageIndex < 0) return span;
    const start = streamPositionOf(this.stream, pageIndex, span.start);
    const end = streamPositionOf(this.stream, pageIndex, span.end);
    const low = Math.max(start, from);
    const high = Math.min(end, to);
    if (high <= low) return span;
    const clipped = { ...span };
    if (low > start) clipped.start = this.stream.sourceStarts[low];
    if (high < end) clipped.end = extendEnd(this.pages[pageIndex], this.stream.sourceEnds[high - 1]);
    return clipped;
  }

  /** Steps 1–2 for one text: exact from the cursor, exact unique anywhere, then anchors. */
  searchText(needle: string, cursor: number | null): Found | null {
    const { text } = this.stream;
    if (cursor !== null) {
      const long = needle.length >= LONG_TEXT;
      const to = cursor + (long ? CURSOR_WINDOW : SHORT_WINDOW) + needle.length;
      const at = long ? firstIn(text, needle, cursor, to) : uniqueIn(text, needle, cursor, to);
      if (at >= 0) return { match: exactMatch(needle, at), method: "exact", outOfOrder: false };
    }
    if (needle.length >= GLOBAL_MIN) {
      const at = uniqueGlobal(text, this.index, needle);
      if (at >= 0) return { match: exactMatch(needle, at), method: "exact_global", outOfOrder: cursor !== null };
    } else if (cursor === null) {
      // A short float (a one-line caption or footnote): exact and unique in the whole document, O(N).
      const at = uniqueIn(text, needle, 0, text.length);
      if (at >= 0) return { match: exactMatch(needle, at), method: "exact_global", outOfOrder: false };
    }
    let best: Found | null = null;
    if (cursor !== null) {
      const match = anchorMatch(text, this.index, needle, this.bounds(cursor, cursor + ANCHOR_WINDOW + needle.length), this.counter);
      if (match) best = { match, method: "anchors", outOfOrder: false };
      if (best && best.match.score >= APPROXIMATE_MIN) return best;
    }
    const global = anchorMatch(text, this.index, needle, this.bounds(0, text.length), this.counter);
    if (global && (!best || global.score > best.match.score)) best = { match: global, method: cursor === null ? "anchors" : "anchors_global", outOfOrder: cursor !== null };
    return best;
  }

  /**
   * A caption's best match: the global search, the region of the doc-v1 caption with the same label (exact, then
   * local anchors), or the caption's whole text with its tag, exact and unique ("Algorithm 2 CCTM").
   */
  searchCaption(element: DocumentElement, needle: string, pdfCaptions: ReadonlyMap<string, Located | null>, found: Found | null): Found | null {
    let best = found;
    const better = (candidate: Found | null) => {
      if (candidate && (!best || candidate.match.score > best.match.score)) best = candidate;
    };
    const { text } = this.stream;
    const region = element.label ? pdfCaptions.get(element.label) : undefined;
    if (region && (!best || best.match.score < 1) && needle.length >= 3) {
      const from = region.start;
      const to = Math.min(text.length, region.end + needle.length);
      const at = firstIn(text, needle, from, to);
      better(at >= 0 ? { match: exactMatch(needle, at), method: "caption_label", outOfOrder: false }
        : (() => { const match = localMatch(text, needle, this.bounds(from, to)); return match ? { match, method: "caption_label", outOfOrder: false } : null; })());
    }
    if (!best || best.match.score < APPROXIMATE_MIN) {
      const whole = normalizeForAlignment(element.text);
      const at = whole.length >= MIN_SEARCH ? uniqueIn(text, whole, 0, text.length) : -1;
      if (at >= 0) better({ match: exactMatch(whole, at), method: "exact_global", outOfOrder: false });
    }
    return best;
  }

  matchEnd(match: TextMatch): Located {
    const first = match.runs[0];
    const last = match.runs[match.runs.length - 1];
    return { start: first.p, end: last.p + last.length };
  }
}

/** Neighbour stream ranges: for each HTML index, the nearest located flow element before and after it. */
function neighbours(ranges: ReadonlyArray<Located | null>, flow: readonly boolean[]): { before: Array<Located | null>; after: Array<Located | null> } {
  const before: Array<Located | null> = [];
  const after: Array<Located | null> = new Array(ranges.length).fill(null);
  let last: Located | null = null;
  ranges.forEach((range, index) => {
    before.push(last);
    if (flow[index] && range) last = range;
  });
  let next: Located | null = null;
  for (let index = ranges.length - 1; index >= 0; index -= 1) {
    after[index] = next;
    const range = ranges[index];
    if (flow[index] && range) next = range;
  }
  return { before, after };
}

/** Normalized label without spaces: "( 3 )" → "(3)". */
const compactLabel = (label: string) => label.replace(/\s+/g, "");

/**
 * Aligns every HTML element onto the PDF (see the module comment). Throws {@link AlignmentLimitError} above
 * {@link ALIGN_LIMITS}.
 */
export function alignHtmlToPdf(input: AlignInput, limits: Partial<AlignLimits> = {}): AlignResult {
  const { maxElements } = { ...ALIGN_LIMITS, ...limits };
  if (input.htmlElements.length > maxElements) throw new AlignmentLimitError("elements");
  const aligner = new Aligner(input.pages);
  const { stream } = aligner;
  const html = input.htmlElements;
  const alignments: ElementAlignment[] = html.map(() => unlocated("not_found"));
  const ranges: Array<Located | null> = html.map(() => null);
  const flow = html.map((element) => isFlowKind(element.kind));
  const needles = html.map((element) => normalizeForAlignment(alignmentText(element)));

  const record = (index: number, alignment: ElementAlignment) => {
    alignments[index] = alignment;
    ranges[index] = alignment.status === "unlocated" ? null : aligner.rangeOf(alignment.pdfSpans);
  };

  // doc-v1 captions by label, used only when the label is unique among them.
  const pdfCaptions = new Map<string, Located | null>();
  for (const element of input.pdfElements) {
    if ((element.kind !== "figure_caption" && element.kind !== "table_caption") || !element.label) continue;
    pdfCaptions.set(element.label, pdfCaptions.has(element.label) ? null : aligner.rangeOf(element.pdfSpans));
  }

  // Pass 1: flow text from the monotone cursor; floats anywhere.
  let cursor = 0;
  html.forEach((element, index) => {
    if (!isTextKind(element.kind)) return;
    const needle = needles[index];
    const isCaption = element.kind === "figure_caption" || element.kind === "table_caption";
    if (needle.length === 0) { alignments[index] = unlocated("no_text"); return; }
    let found = needle.length >= MIN_SEARCH ? aligner.searchText(needle, flow[index] ? cursor : null) : null;
    if (isCaption) found = aligner.searchCaption(element, needle, pdfCaptions, found);
    if (!found) { alignments[index] = unlocated(needle.length < MIN_SEARCH ? "too_short" : "not_found", needle.length); return; }
    const alignment = aligner.located(found.match, found.method, isCaption || element.kind === "heading", found.outOfOrder);
    record(index, alignment);
    if (flow[index] && alignment.status !== "unlocated") {
      const range = aligner.matchEnd(found.match);
      if (range.end > cursor && range.start - cursor <= CURSOR_WINDOW) cursor = range.end;
    }
  });

  // Pass 2: unlocated flow text (short headings among them) between located flow neighbours.
  {
    const { before, after } = neighbours(ranges, flow);
    html.forEach((element, index) => {
      // Unlocated flow text, and headings whose section number reads differently in the PDF ("Appendix A" / "A").
      const retry = alignments[index].status === "unlocated" || (element.kind === "heading" && alignments[index].status === "approximate");
      if (!flow[index] || !retry) return;
      const from = before[index]?.end ?? 0;
      const to = after[index]?.start ?? stream.text.length;
      if (to <= from || to - from > GAP_MAX) return;
      const attempts: Array<{ needle: string; method: AlignMethod }> = [{ needle: needles[index], method: "between_neighbours" }];
      const title = element.kind === "heading" ? headingTitle(element.text) : null;
      if (title) attempts.push({ needle: normalizeForAlignment(title), method: "heading_title" });
      for (const attempt of attempts) {
        if (attempt.needle.length < 3) continue;
        const at = uniqueIn(stream.text, attempt.needle, from, to);
        if (at < 0) continue;
        const match = exactMatch(attempt.needle, at);
        record(index, aligner.located(match, attempt.method, true, false));
        ranges[index] = { start: at, end: at + attempt.needle.length };
        break;
      }
    });
  }

  // Pass 3: equations between their located flow neighbours.
  const { before, after } = neighbours(ranges, flow);
  const pdfEquations = input.pdfElements.filter((element) => element.kind === "equation" && element.label && element.pdfSpans.length > 0)
    .map((element) => ({ element, range: aligner.rangeOf(element.pdfSpans) }));
  const claimed = new Set<DocumentElement>();
  const gapEquations = new Map<string, number[]>();
  html.forEach((element, index) => {
    if (element.kind !== "equation") return;
    const from = before[index]?.end ?? 0;
    const to = Math.min(after[index]?.start ?? stream.text.length, from + GAP_MAX);
    if (to <= from) { alignments[index] = unlocated("no_region"); return; }
    let label: { spans: PageSpan[]; boxes: ElementBox[] } | null = null;
    if (element.label) {
      const wanted = compactLabel(element.label);
      const block = pdfEquations.find((candidate) => !claimed.has(candidate.element) && candidate.range !== null
        && candidate.range.start < to && from < candidate.range.end && compactLabel(candidate.element.label ?? "") === wanted);
      if (block) {
        claimed.add(block.element);
        const spans = block.element.pdfSpans.map((span) => aligner.clip(span, from, to));
        label = { spans, boxes: spans.flatMap((span) => boxesForSpan(input.pages[input.pages.findIndex((page) => page.page === span.page)], span, true)) };
      } else {
        label = labelLine(aligner, wanted, from, to);
      }
    }
    const needle = normalizeForAlignment(element.text);
    let text: ElementAlignment | null = null;
    if (needle.length >= 6) {
      const at = firstIn(stream.text, needle, from, to);
      const match = at >= 0 ? exactMatch(needle, at) : anchorMatch(stream.text, aligner.index, needle, aligner.bounds(from, to), aligner.counter);
      if (match && match.score >= APPROXIMATE_MIN) text = aligner.located(match, "equation_text", false, false, true);
    }
    if (label) {
      const both = text !== null && text.pdfSpans.some((span) => label.spans.some((other) => other.page === span.page && other.start < span.end && span.start < other.end));
      record(index, {
        status: "approximate", confidence: both ? CONFIDENCE.equationLabelAndText : CONFIDENCE.equationLabel, pdfSpans: label.spans, boxes: label.boxes,
        method: both ? "equation_label_text" : "equation_label", total: needle.length, matched: text?.matched ?? 0, outOfOrder: false,
      });
      return;
    }
    if (text && text.status !== "unlocated") { record(index, { ...text, status: "approximate" }); return; }
    const key = `${from}:${to}`;
    gapEquations.set(key, [...(gapEquations.get(key) ?? []), index]);
    alignments[index] = unlocated("no_region", needle.length);
  });
  for (const [key, indexes] of gapEquations) {
    if (indexes.length !== 1) continue;
    const [from, to] = key.split(":").map(Number);
    const region = gapRegion(aligner, from, to, ranges);
    if (region) record(indexes[0], { status: "approximate", confidence: CONFIDENCE.equationGap, ...region, method: "equation_gap", total: alignments[indexes[0]].total, matched: 0, outOfOrder: false });
  }

  // Pass 4: tables (own cell text first) and figures, from their located caption. Regions are bounded by located
  // HTML text (paragraphs, headings, captions, equations), never by PDF-only text such as axis labels.
  const htmlIndex = new Map(html.map((element, index) => [element.id, index]));
  const textBoxes = html.flatMap((element, index) => (isTextKind(element.kind) || element.kind === "equation") && alignments[index].status !== "unlocated" ? alignments[index].boxes : []);
  html.forEach((element, index) => {
    if (element.kind !== "table" && element.kind !== "figure") return;
    const needle = normalizeForAlignment(element.text);
    if (needle.length >= LONG_TEXT) {
      const match = anchorMatch(stream.text, aligner.index, needle, aligner.bounds(0, stream.text.length), aligner.counter);
      if (match && match.score >= APPROXIMATE_MIN) {
        const located = aligner.located(match, "table_text", false, false, true);
        if (located.status !== "unlocated") { record(index, { ...located, status: "approximate" }); return; }
      }
    }
    const captionId = element.attrs?.type === "table" || element.attrs?.type === "figure" ? element.attrs.captionId : undefined;
    const captionIndex = captionId ? htmlIndex.get(captionId) : undefined;
    const caption = captionIndex !== undefined ? alignments[captionIndex] : undefined;
    if (captionIndex === undefined || !caption || caption.status === "unlocated" || caption.boxes.length === 0) {
      alignments[index] = unlocated("no_region", needle.length);
      return;
    }
    const box = captionRegion(input.pages, textBoxes, caption.boxes, captionIndex > index);
    if (!box) { alignments[index] = unlocated("no_region", needle.length); return; }
    record(index, { status: "approximate", confidence: CONFIDENCE.captionRegion, pdfSpans: [], boxes: [box], method: "caption_region", total: needle.length, matched: 0, outOfOrder: false });
  });

  return { alignments, stream, stats: { streamChars: stream.text.length, anchorsTried: aligner.counter.anchors } };
}

/** A right-half line item that reads `(N)` inside `[from, to)` of the stream: the equation-number line. */
function labelLine(aligner: Aligner, wanted: string, from: number, to: number): { spans: PageSpan[]; boxes: ElementBox[] } | null {
  const { stream, pages } = aligner;
  const firstPage = pageIndexAt(stream, from);
  const lastPage = pageIndexAt(stream, Math.max(from, to - 1));
  for (let pageIndex = firstPage; pageIndex <= lastPage; pageIndex += 1) {
    const page = pages[pageIndex];
    const low = pageIndex === firstPage ? stream.sourceStarts[from] : 0;
    const high = pageIndex === lastPage ? stream.sourceEnds[to - 1] : page.text.length;
    for (const line of page.lines) {
      if (line.end <= low || line.start >= high) continue;
      const middle = (line.x0 + line.x1) / 2;
      const item = line.items.find((candidate) => candidate.x0 >= middle && compactLabel(page.text.slice(candidate.start, candidate.end)) === wanted);
      if (!item) continue;
      const span: PageSpan = { page: page.page, start: line.start, end: line.end };
      return { spans: [span], boxes: [{ page: page.page, x0: line.x0, y0: line.y0, x1: line.x1, y1: line.y1 }] };
    }
  }
  return null;
}

/** The lines of `[from, to)` on one page that no located element covers, as one region (≤ the line limit). */
function gapRegion(aligner: Aligner, from: number, to: number, ranges: ReadonlyArray<Located | null>): { pdfSpans: PageSpan[]; boxes: ElementBox[] } | null {
  const { stream, pages } = aligner;
  if (to <= from) return null;
  const pageIndex = pageIndexAt(stream, from);
  if (pageIndexAt(stream, to - 1) !== pageIndex) return null;
  const page = pages[pageIndex];
  const low = stream.sourceStarts[from];
  const high = stream.sourceEnds[to - 1];
  const taken = ranges.filter((range): range is Located => range !== null && range.start < to && from < range.end);
  const margin = 0.07 * (page.viewBox[3] - page.viewBox[1]);
  const inBody = (line: PdfLine) => line.y1 > page.viewBox[1] + margin && line.y0 < page.viewBox[3] - margin;
  const lines = page.lines.filter((line) => line.start >= low && line.end <= high && inBody(line)).filter((line) => {
    const start = streamPositionOf(stream, pageIndex, line.start);
    const end = streamPositionOf(stream, pageIndex, line.end);
    return end > start && !taken.some((range) => range.start < end && start < range.end);
  });
  if (lines.length === 0 || lines.length > EQUATION_REGION_LINES) return null;
  const span: PageSpan = { page: page.page, start: lines[0].start, end: lines[lines.length - 1].end };
  return { pdfSpans: [span], boxes: boxesForSpan(page, span, true) };
}

/**
 * A figure or table region next to its caption: the band between the caption and the nearest located HTML text box
 * on the same page that overlaps it horizontally (above the caption when the caption follows the body, else below),
 * or the page's body margin (7%) when there is none, widened to the PDF lines (labels, cells) inside the band. Null
 * when the band is under 8 pt high.
 */
function captionRegion(pages: readonly PdfLayerPage[], textBoxes: readonly ElementBox[], captionBoxes: readonly ElementBox[], above: boolean): ElementBox | null {
  const edge = above ? captionBoxes[0] : captionBoxes[captionBoxes.length - 1];
  const page = pages.find((candidate) => candidate.page === edge.page);
  if (!page) return null;
  const caption = captionBoxes.filter((box) => box.page === edge.page).reduce((union, box) => ({
    page: union.page, x0: Math.min(union.x0, box.x0), y0: Math.min(union.y0, box.y0), x1: Math.max(union.x1, box.x1), y1: Math.max(union.y1, box.y1),
  }));
  const [vx0, vy0, vx1, vy1] = page.viewBox;
  const margin = 0.07 * (vy1 - vy0);
  const blocks = textBoxes.filter((box) => box.page === caption.page && box.x0 < caption.x1 && caption.x0 < box.x1 && !captionBoxes.includes(box));
  let low: number;
  let high: number;
  if (above) {
    const tops = blocks.filter((box) => box.y0 >= caption.y1 - 1).map((box) => box.y0);
    low = caption.y1;
    high = tops.length > 0 ? Math.min(...tops) : vy1 - margin;
  } else {
    const bottoms = blocks.filter((box) => box.y1 <= caption.y0 + 1).map((box) => box.y1);
    low = bottoms.length > 0 ? Math.max(...bottoms) : vy0 + margin;
    high = caption.y0;
  }
  if (high - low < 8) return null;
  let x0 = caption.x0;
  let x1 = caption.x1;
  for (const line of page.lines) {
    if (line.y0 >= low - 1 && line.y1 <= high + 1 && line.x0 < caption.x1 && caption.x0 < line.x1) {
      x0 = Math.min(x0, line.x0);
      x1 = Math.max(x1, line.x1);
    }
  }
  return { page: caption.page, x0: Math.max(vx0, x0), y0: low, x1: Math.min(vx1, x1), y1: high };
}
