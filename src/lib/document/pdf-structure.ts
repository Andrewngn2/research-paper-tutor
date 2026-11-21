/**
 * The PDF-only structure builder v1 (T0046; plan §5.6 "PDF-only builder v1"). Pure and deterministic: the same PDF
 * layer always gives the same elements, in the same order, with the same IDs.
 *
 * **Input:** the lines of `pdf-layer.ts`, in pdf.js content order. T0039 measured that content order already reads
 * two-column pages column by column (53 of 58 pages, and the other five were figures, tables or correct full-width
 * breaks), so elements keep content order. Columns are detected with T0039's gutter rule and used to measure margins
 * and to count pages where content order disagrees with column order (`quality.stats.columnOrderDisagreements`).
 *
 * **Blocks** are consecutive lines in one column of one page with similar spacing. A block ends at a column change,
 * a jump up the page, a vertical gap of more than 1.2 body font sizes, a change of font size between two lines that
 * carry text, a first-line paragraph indent, a line that starts a caption or a bullet, or after a short line that
 * reads as a heading (a larger font, a section number or a known section name). Each block becomes one
 * element (or several, when an equation label or a reference entry splits it). Elements never cross a page or a
 * column, so each has exactly one span and one box.
 *
 * **Kinds:**
 * - `title`: the largest text near the top of page 1, at least 1.2 × the body size.
 * - `author_block`: short blocks on page 1 after the title and before the first heading or abstract.
 * - `heading`: a short block with a larger font, a section number (`3.2`, `IV.`, `A.`) or a known section name. The
 *   level comes from the number's depth, otherwise from the font-size rank. `sectionPath` lists enclosing headings.
 * - `abstract`: blocks after an "Abstract" heading, or a block that starts with "Abstract".
 * - `figure_caption` / `table_caption`: `^(Figure|Fig.|Table) N[.:]` (and `FIG.`, `TABLE`, roman numbers, `S1`),
 *   with `label` "Figure N" / "Table N".
 * - `equation`: a block holding a right-aligned label item `(N)` with clear space before it (T0039: labels are
 *   items, at the right of their column). `label` is "(N)", `text` is the glyph text, no `latex`.
 * - `reference_entry`: entries after a References/Bibliography heading (or from a `[1]` block when there is no
 *   heading), split at `[N]`/`N.` markers or at hanging indents; `label` is the marker.
 * - `list_item`: a block that starts with a bullet.
 * - `footnote`: a small-font block in the lower part of a page that starts with a footnote marker.
 * - `other`: page furniture (running heads, page numbers, the rotated arXiv stamp) and small-font text outside
 *   captions and footnotes (figure labels, table cells).
 * - `paragraph`: everything else.
 *
 * Every line of a page belongs to exactly one element, so the elements' spans cover all of a page's visible text
 * without overlap. Every element is `exact` (confidence 1, `source: "pdf"`).
 */
import {
  elementIdFor, type DocumentElement, type ElementKind, type ListAttrs, type ReferenceAttrs,
} from "../research/contracts.ts";
import type { PdfLayerPage, PdfLine, PdfLineItem } from "./pdf-layer.ts";

/** The builder version stored on `document_builds.builder_version`. Bump it whenever the output can change. */
export const PDF_BUILDER_VERSION = "doc-v1";
/** §5.4 limit on elements per build. */
export const MAX_ELEMENTS = 20_000;

export type PdfStructure = {
  elements: DocumentElement[];
  warnings: string[];
  stats: Record<string, number>;
};

export class ElementLimitError extends Error {
  constructor() {
    super("Element limit exceeded.");
    this.name = "ElementLimitError";
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Text patterns
// ---------------------------------------------------------------------------------------------------------------

/** Plan §5.6 captions, widened for `FIG.`, `TABLE`, `Figs.`, roman table numbers and supplementary `S1`. */
const CAPTION = /^(?:(?:Supplementary|Extended\s+Data)\s+)?(Fig(?:ure)?s?\s*\.?|FIG(?:URE)?S?\s*\.?|Table|TABLE)\s*((?:S\s*)?\d+|[IVXL]+)\s*(?:[.:|]|$)/;
/** An equation label item, spaces removed: `(3)`, `(2.1)`, `(S6b)`, `(A.1)`. */
const EQUATION_LABEL = /^\((?:[A-Z]{1,3}[.-]?)?\d{1,3}(?:\.\d{1,3})*[a-z]?\)$/;
/** Text that makes a following `(N)` a reference to an equation rather than its label. */
const EQUATION_REFERENCE_BEFORE = /(?:Eqs?\.|Equations?|\band|\bor|\bto|–|-)\s*$/i;
/**
 * `3`, `3.2`, `3.2.1.`, `S1.` (arabic), `IV.` (roman with a dot), `A` (an appendix letter), `A.` (revtex
 * subsection) or `A.1`, followed by an uppercase word.
 */
const SECTION_NUMBER = /^(?:(S?\d{1,2}(?:\s*\.\s*\d{1,2}){0,3})\s*\.?|([IVXL]{1,6})\s*\.|([A-Z])(\s*\.(?:\s*\d{1,2}\s*\.?){0,2})?)\s+(?=[A-Z])/;
const BULLET = /^([•◦▪‣●○■□])\s+(?=\S)/;
const NUMBERED_REFERENCE = /^(\[\s*\d{1,4}\s*\]|\d{1,4}\s*\.(?=\s))/;
const FOOTNOTE_MARKER = /^(?:\d{1,2}|[*†‡§¶∗#★⋆])\s*\S/;
const KEYWORDS_START = /^(?:key\s*words|keywords|index\s+terms)\b/i;
const ABSTRACT_START = /^abstract\b/i;

/** Section names (paper-sections.ts aliases plus the end matter this builder needs), compared lowercase. */
const SECTION_NAMES = new Set([
  "abstract", "introduction", "background", "related work", "literature review", "method", "methods", "methodology",
  "materials and methods", "experimental methods", "experiment", "experiments", "results", "findings", "discussion",
  "conclusion", "conclusions", "results and discussion", "summary", "acknowledgments", "acknowledgements",
  "acknowledgment", "acknowledgement", "references", "bibliography", "appendix", "appendices", "supplementary material",
  "supplementary information", "data availability", "author contributions", "funding",
]);
const REFERENCE_SECTION_NAMES = new Set(["references", "bibliography", "reference list", "literature cited", "works cited", "references and notes"]);

function sectionName(text: string): string {
  return text
    .replace(SECTION_NUMBER, "")
    .replace(/[.:]+\s*$/, "")
    .replace(/\s+/g, " ")
    .replace(/\s*&\s*/g, " and ")
    .trim()
    .toLowerCase();
}

// ---------------------------------------------------------------------------------------------------------------
// Page geometry
// ---------------------------------------------------------------------------------------------------------------

type ColumnKey = "left" | "right" | "full";
type Margins = { left: number; right: number };
type PageGeometry = {
  page: PdfLayerPage;
  twoColumn: boolean;
  mid: number;
  slack: number;
  bottom: number;
  top: number;
  height: number;
  margins: Record<ColumnKey, Margins>;
};

const visibleLength = (page: PdfLayerPage, line: PdfLine) => page.text.slice(line.start, line.end).replace(/\s+/g, "").length;

/** The most common value after rounding to whole points; ties go to the smaller value. */
function mode(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const counts = new Map<number, number>();
  for (const value of values) counts.set(Math.round(value), (counts.get(Math.round(value)) ?? 0) + 1);
  let best: number | null = null;
  let bestCount = 0;
  for (const [value, count] of [...counts].sort(([left], [right]) => left - right)) {
    if (count > bestCount) { best = value; bestCount = count; }
  }
  return best;
}

/** The body font size: the size that covers the most characters in the document (rotated text excluded). */
function bodyFontSize(pages: readonly PdfLayerPage[]): number {
  const chars = new Map<number, number>();
  for (const page of pages) {
    for (const line of page.lines) {
      if (line.rotated || line.fontSize <= 0) continue;
      chars.set(line.fontSize, (chars.get(line.fontSize) ?? 0) + visibleLength(page, line));
    }
  }
  let best = 10;
  let bestChars = -1;
  for (const [size, count] of [...chars].sort(([left], [right]) => left - right)) {
    if (count > bestChars) { best = size; bestChars = count; }
  }
  return best;
}

/**
 * T0039's gutter rule: a page is two-column when lines crossing the page middle hold at most 20% of its characters
 * and both halves hold at least 20% each. Single-column pages put every line in `full`.
 */
function pageGeometry(page: PdfLayerPage): PageGeometry {
  const [vx0, vy0, vx1, vy1] = page.viewBox;
  const width = vx1 - vx0;
  const mid = (vx0 + vx1) / 2;
  const slack = 0.01 * width;
  const height = vy1 - vy0;
  let crossing = 0;
  let left = 0;
  let right = 0;
  let total = 0;
  for (const line of page.lines) {
    if (line.rotated) continue;
    const length = visibleLength(page, line);
    total += length;
    if (line.x1 <= mid + slack) left += length;
    else if (line.x0 >= mid - slack) right += length;
    else crossing += length;
  }
  const twoColumn = total > 0 && crossing <= 0.2 * total && left >= 0.2 * total && right >= 0.2 * total;
  const geometry: PageGeometry = {
    page, twoColumn, mid, slack, bottom: vy0, top: vy1, height,
    margins: { left: { left: vx0, right: mid }, right: { left: mid, right: vx1 }, full: { left: vx0, right: vx1 } },
  };
  for (const key of ["left", "right", "full"] as const) {
    const lines = page.lines.filter((line) => !line.rotated && columnOf(geometry, line) === key);
    const substantial = lines.filter((line) => visibleLength(page, line) >= 20);
    const pool = substantial.length > 0 ? substantial : lines;
    const leftEdge = mode(pool.map((line) => line.x0));
    const rightEdge = mode(pool.map((line) => line.x1));
    if (leftEdge !== null && rightEdge !== null && rightEdge > leftEdge) geometry.margins[key] = { left: leftEdge, right: rightEdge };
  }
  return geometry;
}

function columnOf(geometry: Pick<PageGeometry, "twoColumn" | "mid" | "slack">, line: PdfLine): ColumnKey {
  if (!geometry.twoColumn) return "full";
  if (line.x1 <= geometry.mid + geometry.slack) return "left";
  if (line.x0 >= geometry.mid - geometry.slack) return "right";
  return "full";
}

/** Whether content order goes back from the right column to the left one without a full-width line in between. */
function disagreesWithColumnOrder(geometry: PageGeometry): boolean {
  if (!geometry.twoColumn) return false;
  let seenRight = false;
  for (const line of geometry.page.lines) {
    if (line.rotated || visibleLength(geometry.page, line) < 20) continue;
    const column = columnOf(geometry, line);
    if (column === "full") seenRight = false;
    else if (column === "right") seenRight = true;
    else if (seenRight) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------------------------------------------

type Block = { geometry: PageGeometry; column: ColumnKey; lines: PdfLine[] };

const lineText = (page: PdfLayerPage, line: PdfLine) => page.text.slice(line.start, line.end);
const blockTextOf = (page: PdfLayerPage, lines: readonly PdfLine[]) => page.text.slice(lines[0].start, lines.at(-1)?.end);
const blockText = (block: Block) => blockTextOf(block.geometry.page, block.lines);

function sameRow(previous: PdfLine, next: PdfLine): boolean {
  const overlap = Math.min(previous.y1, next.y1) - Math.max(previous.y0, next.y0);
  const smaller = Math.min(previous.y1 - previous.y0, next.y1 - next.y0);
  return next.x0 >= previous.x0 && smaller > 0 && overlap >= 0.3 * smaller;
}

/** A one-row block that reads as a section heading: numbered, or a known section name alone. */
function startsSection(text: string): boolean {
  const name = sectionName(text);
  return SECTION_NUMBER.test(text) || SECTION_NAMES.has(name) || REFERENCE_SECTION_NAMES.has(name);
}

function startsSpecial(text: string): boolean {
  return CAPTION.test(text) || BULLET.test(text);
}

/**
 * Splits a page's lines into blocks. `body` is the document's body font size; thresholds scale with it so that
 * sub- and superscript fragments (smaller fonts) do not change them.
 */
function pageBlocks(geometry: PageGeometry, body: number): Block[] {
  const { page } = geometry;
  const blocks: Block[] = [];
  let current: Block | null = null;
  let rowBottom = 0;
  let rowStart: PdfLine | null = null;
  let blockFont = 0;
  for (const line of page.lines) {
    const column = line.rotated ? "full" : columnOf(geometry, line);
    const text = lineText(page, line);
    const substantial = visibleLength(page, line) >= 8;
    const previous: PdfLine | undefined = current?.lines.at(-1);
    let split = current === null || previous === undefined || line.rotated || previous.rotated || current.column !== column;
    if (!split && current && previous && rowStart) {
      const open: Block = current;
      if (sameRow(previous, line)) {
        split = false;
      } else {
        const margin = geometry.margins[column];
        const indent = line.x0 - margin.left;
        split = line.y0 > previous.y1 + 1.5 * body
          || rowBottom - line.y1 > 1.2 * body
          || (blockFont > 0 && Math.abs(line.maxFontSize - blockFont) >= 0.9
            && (substantial || (visibleLength(page, line) >= 3 && Math.min(line.maxFontSize, blockFont) >= body - 0.5)))
          || startsSpecial(text)
          || (previous.x1 < margin.right - 4 * body && (previous.fontSize >= body + 0.9
            || (open.lines.every((earlier) => sameRow(open.lines[0], earlier)) && startsSection(blockTextOf(page, open.lines)))))
          || (substantial && line.x0 - rowStart.x0 >= 0.5 * body && indent >= 0.5 * body && indent <= 3 * body);
      }
    }
    if (split || !current) {
      current = { geometry, column, lines: [line] };
      blocks.push(current);
      rowBottom = line.y0;
      rowStart = line;
      blockFont = substantial ? line.maxFontSize : 0;
      continue;
    }
    current.lines.push(line);
    if (previous && sameRow(previous, line)) {
      rowBottom = Math.min(rowBottom, line.y0);
    } else {
      rowBottom = line.y0;
      rowStart = line;
    }
    if (blockFont === 0 && substantial) blockFont = line.maxFontSize;
  }
  return blocks;
}

// ---------------------------------------------------------------------------------------------------------------
// Equation labels
// ---------------------------------------------------------------------------------------------------------------

/** The label of `line` when its last one to three items read `(N)` and sit at the right of the column with space before. */
function equationLabel(block: Block, line: PdfLine, body: number): string | null {
  const { page } = block.geometry;
  const margins = block.geometry.margins[block.column];
  const width = margins.right - margins.left;
  for (let count = 1; count <= Math.min(3, line.items.length); count += 1) {
    const first: PdfLineItem = line.items[line.items.length - count];
    const last: PdfLineItem = line.items[line.items.length - 1];
    const label = page.text.slice(first.start, last.end).replace(/\s+/g, "");
    if (!EQUATION_LABEL.test(label)) continue;
    const before: PdfLineItem | undefined = line.items[line.items.length - count - 1];
    const rightAligned = last.x1 >= margins.right - 1.5 * body && first.x0 >= margins.left + 0.5 * width;
    const spaced = before === undefined || first.x0 - before.x1 >= 0.8 * body;
    const referenced = EQUATION_REFERENCE_BEFORE.test(page.text.slice(line.start, first.start));
    if (rightAligned && spaced && !referenced) return label;
  }
  return null;
}

/** A row of running text: mostly letters, starting at most a paragraph indent from the column's left margin. */
function isTextRow(block: Block, line: PdfLine, body: number): boolean {
  const margins = block.geometry.margins[block.column];
  const visible = block.geometry.page.text.slice(line.start, line.end).replace(/\s+/g, "");
  const letters = visible.replace(/[^A-Za-z]/g, "").length;
  return visible.length >= 25 && letters >= 0.6 * visible.length && line.x0 <= margins.left + 1.6 * body;
}

type Piece = { block: Block; lines: PdfLine[]; kind?: ElementKind; label?: string };

/**
 * Splits a block at its equation labels. Each labeled equation runs from the first display row above its label row
 * (rows of running text above it stay a paragraph) to the end of the label row; display rows after the last label
 * (the continuation of a multi-line equation) join the last equation.
 */
function splitEquations(block: Block, body: number): Piece[] {
  const pieces: Piece[] = [];
  let pending: PdfLine[] = [];
  for (const line of block.lines) {
    pending.push(line);
    const label = equationLabel(block, line, body);
    if (!label) continue;
    let firstDisplay = pending.length - 1;
    while (firstDisplay > 0 && !isTextRow(block, pending[firstDisplay - 1], body)) firstDisplay -= 1;
    if (firstDisplay > 0) pieces.push({ block, lines: pending.slice(0, firstDisplay) });
    pieces.push({ block, lines: pending.slice(firstDisplay), kind: "equation", label });
    pending = [];
  }
  const last = pieces.at(-1);
  if (last?.kind === "equation") {
    let continuation = 0;
    while (continuation < pending.length && !isTextRow(block, pending[continuation], body)) continuation += 1;
    last.lines.push(...pending.slice(0, continuation));
    pending = pending.slice(continuation);
  }
  if (pending.length > 0) pieces.push({ block, lines: pending });
  return pieces;
}

// ---------------------------------------------------------------------------------------------------------------
// References
// ---------------------------------------------------------------------------------------------------------------

/**
 * Splits a run of reference blocks (consecutive, one page and column) into entries: at `[N]`/`N.` markers when the
 * list is numbered; otherwise at flush-left lines when continuation lines have a hanging indent; otherwise one
 * entry per block (entries separated by spacing).
 */
function splitReferences(run: readonly Block[], numbered: boolean, body: number): Piece[] {
  const [first] = run;
  const { page } = first.geometry;
  const margins = first.geometry.margins[first.column];
  const lines = run.flatMap((block) => block.lines);
  const flushLeft = (line: PdfLine) => line.x0 <= margins.left + 0.3 * body;
  const hanging = !numbered && lines.filter((line) => line.x0 >= margins.left + 0.5 * body).length >= 0.2 * lines.length;
  if (!numbered && !hanging) return run.map((block) => ({ block, lines: block.lines, kind: "reference_entry" }));
  const pieces: Piece[] = [];
  let current: PdfLine[] = [];
  let previous: PdfLine | null = null;
  for (const line of lines) {
    const startsEntry = numbered ? NUMBERED_REFERENCE.test(lineText(page, line)) : flushLeft(line);
    if (startsEntry && current.length > 0 && previous !== null && !sameRow(previous, line)) {
      pieces.push({ block: first, lines: current, kind: "reference_entry" });
      current = [];
    }
    current.push(line);
    previous = line;
  }
  if (current.length > 0) pieces.push({ block: first, lines: current, kind: "reference_entry" });
  if (numbered) {
    for (const piece of pieces) {
      const marker = lineText(page, piece.lines[0]).match(NUMBERED_REFERENCE)?.[1];
      if (marker) piece.label = marker.replace(/\s+/g, "");
    }
  }
  return pieces;
}

// ---------------------------------------------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------------------------------------------

/** `styled` headings are recognized only by their font (larger, or in capitals); front matter uses them as author blocks. */
type Heading = { level: number; styled: boolean };

function blockFontSize(block: Block): number {
  const chars = new Map<number, number>();
  for (const line of block.lines) chars.set(line.fontSize, (chars.get(line.fontSize) ?? 0) + visibleLength(block.geometry.page, line));
  let best = 0;
  let bestChars = -1;
  for (const [size, count] of [...chars].sort(([left], [right]) => left - right)) {
    if (count > bestChars) { best = size; bestChars = count; }
  }
  return best;
}

/**
 * Running heads, page numbers and stamps: rotated text, or a short block in the top or bottom 7% of the page that is
 * not body text (a smaller font, or not a full line of running text).
 */
function isFurniture(block: Block, body: number): boolean {
  const { bottom, top, height } = block.geometry;
  if (block.lines.some((line) => line.rotated)) return true;
  const y0 = Math.min(...block.lines.map((line) => line.y0));
  const y1 = Math.max(...block.lines.map((line) => line.y1));
  const inMargin = y1 <= bottom + 0.07 * height || y0 >= top - 0.07 * height;
  if (!inMargin || blockText(block).length > 200) return false;
  const margins = block.geometry.margins[block.column];
  const bodyText = blockFontSize(block) > body - 0.5 && block.lines.some((line) => isTextRow(block, line, body) && line.x1 >= margins.right - body);
  return !bodyText;
}

/** The heading level of a block, or null when it is not a heading. `sizeRanks` maps larger-than-body sizes to 1, 2, …. */
function headingOf(block: Block, body: number, sizeRanks: ReadonlyMap<number, number>, inReferences: boolean): Heading | null {
  const text = blockText(block).replace(/\s+/g, " ").trim();
  if (block.lines.length > 3 || text.length < 2 || text.length > 150 || !/^[\p{L}\d]/u.test(text) || KEYWORDS_START.test(text)) return null;
  const size = blockFontSize(block);
  if (size < body - 1.5) return null;
  const margins = block.geometry.margins[block.column];
  const x0 = Math.min(...block.lines.map((line) => line.x0));
  const x1 = Math.max(...block.lines.map((line) => line.x1));
  const centered = x0 >= margins.left + 2 * body && Math.abs((x0 + x1) / 2 - (margins.left + margins.right) / 2) <= 1.5 * body;
  const letters = text.replace(/[^\p{L}]/gu, "");
  if (letters.length < 2 || letters.length < 0.5 * text.replace(/\s+/g, "").length) return null;
  const upper = letters.length >= 4 && letters.replace(/[^\p{Lu}]/gu, "").length >= 0.8 * letters.length;
  const larger = size >= body + 0.9;
  // Smaller than body text (revtex's small caps, for example) counts only when centered or in capitals.
  if (size < body - 0.5 && !centered && !upper) return null;
  const name = sectionName(text);
  const known = SECTION_NAMES.has(name) || REFERENCE_SECTION_NAMES.has(name) || /^appendix\b/.test(name);
  if (inReferences && !larger && !known && !upper) return null;
  const number = text.match(SECTION_NUMBER);
  const lastLine = block.lines[block.lines.length - 1];
  const short = lastLine.x1 < margins.right - 2 * body && !/[?]/.test(text);
  if (number && text.length <= 120 && !/[.;,]\s*$/.test(text.replace(SECTION_NUMBER, "")) && (larger || (block.lines.length <= 2 && short && text.length <= 80))) {
    const [, arabic, roman, letter, letterRest] = number;
    if (arabic) return { level: arabic.split(".").length, styled: false };
    if (roman) return { level: 1, styled: false };
    if (letter) {
      const depth = letterRest ? letterRest.split(".").filter((part) => /\d/.test(part)).length : 0;
      return { level: letterRest === undefined ? 1 : 1 + Math.max(depth, 1), styled: false };
    }
  }
  if (known && text.length <= 60) return { level: 1, styled: false };
  if ((larger || upper) && block.lines.length <= 2 && text.length <= 120 && !/[.:;,]\s*$/.test(text)) {
    return { level: sizeRanks.get(size) ?? 1, styled: true };
  }
  return null;
}

function captionLabel(text: string): { kind: ElementKind; label: string } | null {
  const match = text.match(CAPTION);
  if (!match) return null;
  const table = /^t/i.test(match[1]);
  return { kind: table ? "table_caption" : "figure_caption", label: `${table ? "Table" : "Figure"} ${match[2].replace(/\s+/g, "")}` };
}

function boxOf(piece: Piece) {
  return {
    page: piece.block.geometry.page.page,
    x0: Math.min(...piece.lines.map((line) => line.x0)),
    y0: Math.min(...piece.lines.map((line) => line.y0)),
    x1: Math.max(...piece.lines.map((line) => line.x1)),
    y1: Math.max(...piece.lines.map((line) => line.y1)),
  };
}

/**
 * Builds the PDF-only elements of a document from its layer. Throws {@link ElementLimitError} above
 * {@link MAX_ELEMENTS}.
 */
export function buildPdfStructure(pages: readonly PdfLayerPage[], limits: { maxElements?: number } = {}): PdfStructure {
  const maxElements = limits.maxElements ?? MAX_ELEMENTS;
  const body = bodyFontSize(pages);
  const geometries = pages.map(pageGeometry);
  const blocks = geometries.flatMap((geometry) => pageBlocks(geometry, body));

  const largerSizes = [...new Set(blocks.map(blockFontSize).filter((size) => size >= body + 0.9))].sort((left, right) => right - left);
  const sizeRanks = new Map(largerSizes.map((size, index) => [size, index + 1]));
  const firstPage = geometries[0];
  const isTitleCandidate = (block: Block) => block.geometry === firstPage && !isFurniture(block, body)
    && Math.min(...block.lines.map((line) => line.y0)) >= firstPage.bottom + 0.5 * firstPage.height;
  const titleSize = Math.max(0, ...blocks.filter(isTitleCandidate).map(blockFontSize));
  const hasReferenceHeading = blocks.some((block) => REFERENCE_SECTION_NAMES.has(sectionName(blockText(block))));

  type Draft = Piece & { attrs?: ListAttrs | ReferenceAttrs; parents: Draft[] };
  const drafts: Draft[] = [];
  const stack: Array<{ level: number; draft: Draft }> = [];
  let titleSeen = false;
  let headingOrAbstractSeen = false;
  let inAbstract = false;
  let inReferences = false;
  let referencesNumbered = false;
  let referenceRun: Block[] = [];

  const add = (piece: Piece, attrs?: ListAttrs | ReferenceAttrs): Draft => {
    const draft: Draft = { ...piece, attrs, parents: stack.map((entry) => entry.draft) };
    drafts.push(draft);
    if (draft.kind === "heading" || draft.kind === "abstract") headingOrAbstractSeen = true;
    return draft;
  };
  const flushReferences = () => {
    if (referenceRun.length === 0) return;
    for (const piece of splitReferences(referenceRun, referencesNumbered, body)) add(piece, { type: "reference", schemaVersion: 1 });
    referenceRun = [];
  };
  const push = (piece: Piece, attrs?: ListAttrs | ReferenceAttrs): Draft => {
    flushReferences();
    return add(piece, attrs);
  };

  blocks.forEach((block, blockIndex) => {
    const text = blockText(block).trim();
    const size = blockFontSize(block);
    const { page } = block.geometry;

    if (isFurniture(block, body)) { push({ block, lines: block.lines, kind: "other" }); return; }

    if (!titleSeen && isTitleCandidate(block) && size === titleSize && size >= 1.2 * body) {
      titleSeen = true;
      push({ block, lines: block.lines, kind: "title" });
      return;
    }

    const caption = captionLabel(text);
    if (caption) { push({ block, lines: block.lines, ...caption }); return; }

    const heading = headingOf(block, body, sizeRanks, inReferences);
    const inFrontMatter = titleSeen && block.geometry === firstPage && !headingOrAbstractSeen;
    if (inFrontMatter && (heading === null || heading.styled) && text.length <= 400 && block.lines.length <= 6 && !ABSTRACT_START.test(text)) {
      push({ block, lines: block.lines, kind: "author_block" });
      return;
    }
    if (heading) {
      const name = sectionName(text);
      flushReferences();
      while (stack.length > 0 && (stack.at(-1)?.level ?? 0) >= heading.level) stack.pop();
      stack.push({ level: heading.level, draft: push({ block, lines: block.lines, kind: "heading" }) });
      inAbstract = name === "abstract";
      inReferences = REFERENCE_SECTION_NAMES.has(name);
      if (inReferences) {
        const sample = blocks.slice(blockIndex + 1).flatMap((next) => next.lines.map((line) => lineText(next.geometry.page, line))).slice(0, 40);
        referencesNumbered = sample.filter((line) => NUMBERED_REFERENCE.test(line)).length >= Math.max(1, 0.15 * sample.length);
      }
      return;
    }

    if (!inReferences && !hasReferenceHeading && /^\[\s*1\s*\]/.test(text) && page.page > 1) {
      inReferences = true;
      referencesNumbered = true;
    }
    if (inReferences) {
      const last = referenceRun.at(-1);
      if (last && (last.geometry !== block.geometry || last.column !== block.column)) flushReferences();
      referenceRun.push(block);
      return;
    }

    const bullet = text.match(BULLET);
    if (bullet) {
      const margins = block.geometry.margins[block.column];
      const depth = Math.min(9, Math.max(0, Math.round((block.lines[0].x0 - margins.left) / (2 * body))));
      push({ block, lines: block.lines, kind: "list_item" }, { type: "list", schemaVersion: 1, depth, ordered: false, marker: bullet[1] });
      return;
    }

    const lowerPart = Math.max(...block.lines.map((line) => line.y1)) <= block.geometry.bottom + 0.35 * block.geometry.height;
    if (size <= body - 1 && lowerPart && FOOTNOTE_MARKER.test(text)) { push({ block, lines: block.lines, kind: "footnote" }); return; }

    for (const piece of splitEquations(block, body)) {
      if (piece.kind === "equation") { push(piece); continue; }
      const pieceText = blockTextOf(page, piece.lines).trim();
      const kind: ElementKind = inAbstract || ABSTRACT_START.test(pieceText) ? "abstract" : size <= body - 1.5 ? "other" : "paragraph";
      push({ ...piece, kind });
    }
  });
  flushReferences();

  if (drafts.length > maxElements) throw new ElementLimitError();
  // Reading order is content order: page, then offset in the page text.
  const ordered = [...drafts].sort((left, right) => left.block.geometry.page.page - right.block.geometry.page.page || left.lines[0].start - right.lines[0].start);
  const ordinals = new Map(ordered.map((draft, ordinal) => [draft, ordinal]));
  const elements: DocumentElement[] = ordered.map((draft, ordinal) => {
    const { page } = draft.block.geometry;
    const start = draft.lines[0].start;
    const end = draft.lines.at(-1)?.end ?? start;
    const element: DocumentElement = {
      id: elementIdFor(ordinal),
      ordinal,
      kind: draft.kind ?? "paragraph",
      sectionPath: draft.parents.map((parent) => elementIdFor(ordinals.get(parent) ?? 0)),
      text: page.text.slice(start, end),
      pdfSpans: [{ page: page.page, start, end }],
      boxes: [boxOf(draft)],
      location: { status: "exact", confidence: 1 },
      source: "pdf",
    };
    if (draft.label) element.label = draft.label;
    if (draft.attrs) element.attrs = draft.attrs;
    return element;
  });

  const count = (kind: ElementKind) => elements.filter((element) => element.kind === kind).length;
  const disagreements = geometries.filter(disagreesWithColumnOrder).map((geometry) => geometry.page.page);
  const emptyPages = pages.filter((page) => page.lines.length === 0).map((page) => page.page);
  const warnings: string[] = [];
  if (count("heading") === 0) warnings.push("no_headings_detected");
  if (count("reference_entry") === 0) warnings.push("no_references_detected");
  if (emptyPages.length > 0) warnings.push(`pages_without_text:${emptyPages.join(",")}`);
  if (disagreements.length > 0) warnings.push(`column_order_disagrees:${disagreements.join(",")}`);
  const stats: Record<string, number> = {
    elements: elements.length,
    headings: count("heading"),
    paragraphs: count("paragraph"),
    equations: count("equation"),
    captions: count("figure_caption") + count("table_caption"),
    references: count("reference_entry"),
    footnotes: count("footnote"),
    other: count("other"),
    twoColumnPages: geometries.filter((geometry) => geometry.twoColumn).length,
    columnOrderDisagreements: disagreements.length,
    lines: pages.reduce((total, page) => total + page.lines.length, 0),
  };
  return { elements, warnings, stats };
}
