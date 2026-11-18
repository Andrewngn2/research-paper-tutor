/**
 * Chunker v1 (T0047; plan §6.2, §5.4 `chunk`): deterministic, structure-aware parent–child chunks of one document
 * build. Pure: no clock, randomness, locale or I/O, so the same build always gives the same chunk set.
 *
 * **Provenance is exact.** Chunk text is the verbatim element text it came from: a chunk is a list of pieces, each
 * piece a `[elementStart, elementEnd)` slice of one element's `text` (UTF-16 offsets, as everywhere in the build),
 * joined with {@link CHUNK_SEPARATOR}. Each piece also records where it sits in the chunk (`[chunkStart, chunkEnd)`),
 * so `chunk.text.slice(chunkStart, chunkEnd) === element.text.slice(elementStart, elementEnd)`, and because a doc-v1
 * element's text is exactly its span of the stored page text, a chunk offset maps to a page offset by addition.
 * Nothing is rewritten: no dehyphenation, whitespace folding or LaTeX cleanup (the FTS columns dehyphenate in SQL).
 *
 * **Which elements are chunked.** `title` and `heading` text goes into the context header instead; `other` (page
 * furniture, figure axis labels and table-cell fragments in doc-v1) is left out; so is any element with no
 * non-whitespace text. Every other element is covered by child chunks, completely.
 *
 * **Children** (embedded, retrievable, cited), within one leaf section (a run of consecutive elements with the same
 * `sectionPath`; a chunk never crosses a section boundary):
 * - **Equation chunks:** consecutive equation elements (grouped while ≤ `maxTokens`), plus the last sentence of the
 *   text element just before them (the introduction) and the leading sentences of the text element just after them
 *   when it starts like a definition (`where`, `here`, `with`, `in which`, or a lowercase word), up to `maxTokens`.
 *   Claimed text is removed from the surrounding text, so no text appears in two chunks (§6.2). Equation chunks with
 *   nothing left between them (a derivation whose connecting text was all claimed) are packed together like text.
 * - **Caption chunks:** each `figure_caption` (kind `figure_caption`) and `table_caption` (kind `table`) on its own,
 *   with an adjacent `figure`/`table` element when a builder emits one (doc-v1 does not). Never split.
 * - **Reference chunks:** one per `reference_entry`, kind `reference` (excluded from default retrieval, T0049). An
 *   entry that doc-v1 cut at a column or page break (no list marker where the list has them, or a lowercase start)
 *   is rejoined to the entry it continues.
 * - **Text chunks:** the remaining text, packed in reading order to `targetTokens` (`minTokens`..`maxTokens`). Captions
 *   and equations are pulled out of the flow, so text packs across them (doc-v1 splits paragraphs at page and column
 *   breaks, often around a float, F052). A text element over `maxTokens` is split at sentence boundaries into windows
 *   with a one-sentence overlap, the only overlap (§6.2); a sentence over `maxTokens` is split at whitespace. A chunk
 *   left under `minTokens` joins the one before it when the two fit in `maxTokens`.
 * - Equations, captions and tables are never split unless one exceeds `maxIntactTokens` (a parser failure), and then
 *   like a long paragraph (counted in `stats.forcedSplits`).
 *
 * **Parents** (not embedded; for context expansion, T0050): per leaf section, the section's non-reference children,
 * as one parent when the section is ≤ `parentMaxTokens`, otherwise in consecutive groups of about
 * `parentTargetTokens` at child boundaries. A parent's text is the union of its children's pieces in reading order.
 *
 * **Context header:** `"<title> › <heading> › <subheading>"` for embedding and FTS only (§6.2), never part of the
 * cited text. The section path is stored as heading element IDs, like `document_elements.section_path`.
 *
 * **Tokens** are estimated as ⌈characters / 4⌉ (UTF-16 units, separators included), the same estimator as evidence
 * assembly ({@link estimateTokens}). It is deterministic and needs no tokenizer; T0048 can measure the real ratio.
 */
import type { DocumentElement, ElementKind } from "../research/contracts.ts";
import { CHARS_PER_TOKEN, estimateTokens } from "./evidence.ts";

/** Stored on `chunk_sets.chunker_version`. Bump it whenever the output can change. */
export const CHUNKER_VERSION = "chunk-v1";
/** Joins the pieces of a chunk. */
export const CHUNK_SEPARATOR = "\n\n";
/** `chunks.text` limit in the migration. */
export const MAX_CHUNK_CHARS = 12_000;
export const MAX_CONTEXT_HEADER_CHARS = 1_000;

export type ChunkParameters = {
  targetTokens: number;
  minTokens: number;
  maxTokens: number;
  /** Above this an equation, caption or table is split after all (a parser failure, not a real element). */
  maxIntactTokens: number;
  parentMaxTokens: number;
  parentTargetTokens: number;
};

/** §6.2 starting values (ablation E5 varies them). */
export const CHUNK_PARAMETERS: Readonly<ChunkParameters> = Object.freeze({
  targetTokens: 250, minTokens: 120, maxTokens: 400, maxIntactTokens: 2_000, parentMaxTokens: 1_500, parentTargetTokens: 1_000,
});

const MAX_TITLE_CHARS = 300;
const MAX_HEADING_CHARS = 200;

export type ChunkKind = "text" | "equation" | "table" | "figure_caption" | "reference";
export type ChunkLevel = "child" | "parent";

/** One verbatim slice of one element inside a chunk. */
export type ChunkPiece = { elementId: string; elementStart: number; elementEnd: number; chunkStart: number; chunkEnd: number };

export type Chunk = {
  level: ChunkLevel;
  /** Reading order within the level, from 0. */
  ordinal: number;
  /** The parent's ordinal; null for parents and for reference children. */
  parentOrdinal: number | null;
  kind: ChunkKind;
  /** Heading element IDs, outermost first. */
  sectionPath: string[];
  contextHeader: string;
  text: string;
  tokenEstimate: number;
  pieces: ChunkPiece[];
};

export type ChunkSet = {
  chunkerVersion: string;
  children: Chunk[];
  parents: Chunk[];
  /** Counts for `chunk_sets.stats` and the logs. */
  stats: Record<string, number>;
};

/** What the chunker reads of an element. */
export type ChunkerElement = Pick<DocumentElement, "id" | "ordinal" | "kind" | "sectionPath" | "text">;
export type ChunkerInput = {
  /** The paper title (metadata), for the context header. */
  title: string;
  /** All elements of the build, in reading order. */
  elements: readonly ChunkerElement[];
};

/** The chunker broke one of its own invariants: a bug, so the `chunk` step records it as dead (§5.4). */
export class ChunkerInvariantError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Chunk set invariants failed: ${problems.slice(0, 5).join("; ")}`);
    this.name = "ChunkerInvariantError";
    this.problems = problems;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Element classes
// ---------------------------------------------------------------------------------------------------------------

type Role = "excluded" | "text" | "equation" | "caption" | "body" | "reference";

const ROLES: Record<ElementKind, Role> = {
  title: "excluded", heading: "excluded", other: "excluded",
  author_block: "text", abstract: "text", paragraph: "text", list_item: "text", footnote: "text", theorem_like: "text", algorithm: "text",
  equation: "equation",
  figure_caption: "caption", table_caption: "caption",
  figure: "body", table: "body",
  reference_entry: "reference",
};

const FAMILY: Partial<Record<ElementKind, ChunkKind>> = {
  figure_caption: "figure_caption", figure: "figure_caption", table_caption: "table", table: "table",
};

/** A paragraph that continues the equation's sentence or defines its symbols (§6.2 "where …"). */
const DEFINITION_START = /^(?:where|here|with|in\s+which)\b/i;
const LOWERCASE_START = /^\p{Ll}/u;
const definitionLike = (text: string) => DEFINITION_START.test(text) || LOWERCASE_START.test(text);
/** The marker of a numbered reference list: `[12]` or `12.`. */
const REFERENCE_MARKER = /^(?:\[\s*\d{1,4}\s*\]|\d{1,4}\s*\.\s)/;

// ---------------------------------------------------------------------------------------------------------------
// Ranges and sentences
// ---------------------------------------------------------------------------------------------------------------

type Range = { start: number; end: number };
type Piece = { element: ChunkerElement; start: number; end: number };

const tokensForChars = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN);
const isSpace = (character: string | undefined) => character !== undefined && /\s/.test(character);
const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

/** `[start, end)` without leading or trailing whitespace; empty when it holds none. */
function trimRange(text: string, start: number, end: number): Range {
  let from = start;
  let to = end;
  while (from < to && isSpace(text[from])) from += 1;
  while (to > from && isSpace(text[to - 1])) to -= 1;
  return { start: from, end: to };
}

/** Moves a cut point off the middle of a surrogate pair. */
function safeCut(text: string, at: number): number {
  return at > 0 && at < text.length && isHighSurrogate(text.charCodeAt(at - 1)) ? at - 1 : at;
}

/** Lowercase words that end in a period without ending a sentence. */
const ABBREVIATIONS = new Set([
  "al", "e.g", "i.e", "eg", "ie", "cf", "vs", "viz", "approx", "resp", "fig", "figs", "eq", "eqs", "ref", "refs", "sec",
  "secs", "tab", "tabs", "no", "nos", "vol", "pp", "ch", "app", "thm", "lem", "def", "prop", "cor", "dr", "mr", "ms", "prof", "st",
]);
const SENTENCE_END = /[.!?]["'”’)\]]*(?=\s)/g;
const SENTENCE_START = /^[\p{Lu}(["“‘'[]/u;

/**
 * Sentence ranges of `text[start, end)`, trimmed, in order, covering every non-whitespace character. A boundary is a
 * `.`, `!` or `?` (with closing quotes or brackets) right after a non-space character, followed by whitespace and an
 * uppercase letter, an opening bracket or a quote; not after a known abbreviation or a single-letter initial. A space
 * before the period (pdf.js "8 . 70") is never a boundary, and neither is a digit after it.
 */
export function sentenceRanges(text: string, start: number, end: number): Range[] {
  const slice = text.slice(start, end);
  const ranges: Range[] = [];
  let from = 0;
  for (const match of slice.matchAll(SENTENCE_END)) {
    const at = match.index;
    if (at === 0 || isSpace(slice[at - 1])) continue;
    const boundary = at + match[0].length;
    let next = boundary;
    while (next < slice.length && isSpace(slice[next])) next += 1;
    if (next >= slice.length || !SENTENCE_START.test(slice.slice(next, next + 2))) continue;
    if (slice[at] === ".") {
      const wordStart = Math.max(slice.lastIndexOf(" ", at - 1), slice.lastIndexOf("\n", at - 1)) + 1;
      const word = slice.slice(wordStart, at).replace(/^[(["“‘']+/, "").toLowerCase();
      if (ABBREVIATIONS.has(word) || /^\p{L}$/u.test(word)) continue;
    }
    const range = trimRange(text, start + from, start + boundary);
    if (range.start < range.end) ranges.push(range);
    from = next;
  }
  const last = trimRange(text, start + from, end);
  if (last.start < last.end) ranges.push(last);
  return ranges;
}

/** Splits a range at whitespace into pieces of at most `maxChars` (a hard cut when there is no whitespace). */
function splitAtWhitespace(text: string, range: Range, maxChars: number): Range[] {
  const pieces: Range[] = [];
  let from = range.start;
  while (from < range.end) {
    if (range.end - from <= maxChars) { pieces.push({ start: from, end: range.end }); break; }
    const limit = from + maxChars;
    let cut = limit;
    while (cut > from && !isSpace(text[cut])) cut -= 1;
    if (cut === from) cut = safeCut(text, limit);
    const piece = trimRange(text, from, cut);
    if (piece.start < piece.end) pieces.push(piece);
    from = trimRange(text, cut, range.end).start;
  }
  return pieces;
}

/**
 * Windows over a long range (§6.2): sentences packed to the target, the next window starting at the previous
 * window's last sentence (one-sentence overlap) unless that sentence cannot share a window with the next one.
 */
function sentenceWindows(text: string, range: Range, parameters: ChunkParameters): Range[] {
  const maxChars = parameters.maxTokens * CHARS_PER_TOKEN;
  const units = sentenceRanges(text, range.start, range.end)
    .flatMap((sentence) => sentence.end - sentence.start > maxChars ? splitAtWhitespace(text, sentence, parameters.targetTokens * CHARS_PER_TOKEN) : [sentence]);
  const tokens = (first: number, last: number) => tokensForChars(units[last].end - units[first].start);
  const windows: Range[] = [];
  let first = 0;
  while (first < units.length) {
    let last = first;
    while (last + 1 < units.length) {
      const grown = tokens(first, last + 1);
      if (grown <= parameters.targetTokens || (tokens(first, last) < parameters.minTokens && grown <= parameters.maxTokens)) last += 1;
      else break;
    }
    windows.push({ start: units[first].start, end: units[last].end });
    if (last === units.length - 1) break;
    first = last > first && tokens(last, last + 1) <= parameters.maxTokens ? last : last + 1;
  }
  return windows;
}

// ---------------------------------------------------------------------------------------------------------------
// Assembling chunks
// ---------------------------------------------------------------------------------------------------------------

const pieceChars = (pieces: readonly Piece[]) => pieces.reduce((total, piece) => total + piece.end - piece.start, 0) + CHUNK_SEPARATOR.length * Math.max(0, pieces.length - 1);
const pieceTokens = (pieces: readonly Piece[]) => tokensForChars(pieceChars(pieces));
const byPosition = (left: Piece, right: Piece) => left.element.ordinal - right.element.ordinal || left.start - right.start;

/** Joins pieces into chunk text with exact provenance. */
function assemble(pieces: readonly Piece[]): { text: string; pieces: ChunkPiece[] } {
  let text = "";
  const provenance: ChunkPiece[] = [];
  pieces.forEach((piece, index) => {
    if (index > 0) text += CHUNK_SEPARATOR;
    const chunkStart = text.length;
    text += piece.element.text.slice(piece.start, piece.end);
    provenance.push({ elementId: piece.element.id, elementStart: piece.start, elementEnd: piece.end, chunkStart, chunkEnd: text.length });
  });
  return { text, pieces: provenance };
}

/** Pieces in reading order, with overlapping or touching slices of one element merged (a parent's text). */
function unionPieces(pieces: readonly Piece[]): Piece[] {
  const merged: Piece[] = [];
  for (const piece of [...pieces].sort(byPosition)) {
    const last = merged.at(-1);
    const touches = last !== undefined && last.element === piece.element
      && (piece.start <= last.end || trimRange(piece.element.text, last.end, piece.start).start === piece.start);
    if (last && touches) {
      last.end = Math.max(last.end, piece.end);
    } else {
      merged.push({ ...piece });
    }
  }
  return merged;
}

type Draft = { kind: ChunkKind; pieces: Piece[] };

/** Greedy packing (§6.2): add while ≤ target, or while the chunk is under the minimum and stays ≤ max. */
function fits(current: readonly Piece[], next: readonly Piece[], parameters: ChunkParameters): boolean {
  const grown = pieceTokens([...current, ...next]);
  return grown <= parameters.targetTokens || (pieceTokens(current) < parameters.minTokens && grown <= parameters.maxTokens);
}

/** Splits an over-long draft (a long paragraph, or an intact element past `maxIntactTokens`) into windows. */
function splitDraft(draft: Draft, parameters: ChunkParameters): Draft[] {
  return draft.pieces.flatMap((piece) => {
    if (pieceTokens([piece]) <= parameters.maxTokens) return [{ kind: draft.kind, pieces: [piece] }];
    return sentenceWindows(piece.element.text, piece, parameters).map((window) => ({ kind: draft.kind, pieces: [{ element: piece.element, ...window }] }));
  });
}

type FlowItem = { type: "text"; piece: Piece } | { type: "equation"; draft: Draft };

type SectionResult = { children: Draft[]; forcedSplits: number; introductions: number; definitions: number };

/** The child drafts of one leaf section, in reading order. */
function chunkSection(elements: readonly ChunkerElement[], parameters: ChunkParameters): SectionResult {
  const flow: FlowItem[] = [];
  const standalone: Draft[] = [];
  const position = new Map(elements.map((element, index) => [element, index]));
  let lastStandaloneElement: ChunkerElement | null = null;

  elements.forEach((element, index) => {
    const range = trimRange(element.text, 0, element.text.length);
    const piece: Piece = { element, ...range };
    const role = ROLES[element.kind];
    if (role === "text") { flow.push({ type: "text", piece }); return; }
    if (role === "equation") {
      const last = flow.at(-1);
      const adjacent = last?.type === "equation" && position.get(last.draft.pieces.at(-1)?.element ?? element) === index - 1;
      if (last?.type === "equation" && adjacent && pieceTokens([...last.draft.pieces, piece]) <= parameters.maxTokens) last.draft.pieces.push(piece);
      else flow.push({ type: "equation", draft: { kind: "equation", pieces: [piece] } });
      return;
    }
    if (role === "reference") {
      // doc-v1 cuts an entry at a page or column break (F052): the rest has no marker of a numbered list, or starts
      // in lowercase. It joins the entry it continues.
      const previous = standalone.at(-1);
      const text = element.text.slice(range.start);
      const continues = previous?.kind === "reference" && lastStandaloneElement === elements[index - 1]
        && ((REFERENCE_MARKER.test(previous.pieces[0].element.text.slice(previous.pieces[0].start)) && !REFERENCE_MARKER.test(text)) || LOWERCASE_START.test(text));
      if (previous && continues) previous.pieces.push(piece);
      else standalone.push({ kind: "reference", pieces: [piece] });
      lastStandaloneElement = element;
      return;
    }
    // A caption and its figure/table body (adjacent, either order) form one chunk.
    const family = FAMILY[element.kind] ?? "figure_caption";
    const previous = standalone.at(-1);
    const previousRole = previous && previous.pieces.length === 1 ? ROLES[previous.pieces[0].element.kind] : null;
    if (previous && previous.kind === family && lastStandaloneElement === elements[index - 1] && previousRole !== null && previousRole !== role) {
      previous.pieces.push(piece);
    } else {
      standalone.push({ kind: family, pieces: [piece] });
    }
    lastStandaloneElement = element;
  });

  // Equation context: claim the introducing sentence and the definition paragraph.
  let introductions = 0;
  let definitions = 0;
  flow.forEach((item, index) => {
    if (item.type !== "equation" || pieceTokens(item.draft.pieces) > parameters.maxTokens) return;
    const firstEquation = item.draft.pieces[0].element;
    const lastEquation = item.draft.pieces.at(-1)?.element ?? firstEquation;
    const before = flow[index - 1];
    if (before?.type === "text" && before.piece.start < before.piece.end && position.get(before.piece.element) === (position.get(firstEquation) ?? 0) - 1) {
      const sentence = sentenceRanges(before.piece.element.text, before.piece.start, before.piece.end).at(-1);
      if (sentence) {
        const intro: Piece = { element: before.piece.element, ...sentence };
        if (pieceTokens([intro, ...item.draft.pieces]) <= parameters.maxTokens) {
          item.draft.pieces.unshift(intro);
          before.piece.end = trimRange(before.piece.element.text, before.piece.start, sentence.start).end;
          introductions += 1;
        }
      }
    }
    const after = flow[index + 1];
    if (after?.type === "text" && after.piece.start < after.piece.end && position.get(after.piece.element) === (position.get(lastEquation) ?? 0) + 1
      && definitionLike(after.piece.element.text.slice(after.piece.start))) {
      const sentences = sentenceRanges(after.piece.element.text, after.piece.start, after.piece.end);
      let taken = 0;
      while (taken < sentences.length && pieceTokens([...item.draft.pieces, { element: after.piece.element, start: after.piece.start, end: sentences[taken].end }]) <= parameters.maxTokens) taken += 1;
      if (taken > 0) {
        item.draft.pieces.push({ element: after.piece.element, start: after.piece.start, end: sentences[taken - 1].end });
        after.piece.start = taken < sentences.length ? sentences[taken].start : after.piece.end;
        definitions += 1;
      }
    }
  });

  // A derivation: equation chunks with nothing left between them (their connecting text was claimed) are packed
  // together like text, so each step keeps its introduction and definitions and no element is split.
  const equations: Draft[] = [];
  let bridged = false;
  for (const item of flow) {
    if (item.type === "text") {
      if (item.piece.start < item.piece.end) bridged = false;
      continue;
    }
    const current = equations.at(-1);
    if (current && bridged && pieceTokens(item.draft.pieces) <= parameters.maxTokens && fits(current.pieces, item.draft.pieces, parameters)) current.pieces.push(...item.draft.pieces);
    else equations.push({ kind: "equation", pieces: [...item.draft.pieces] });
    bridged = pieceTokens(item.draft.pieces) <= parameters.maxTokens;
  }

  // Text: what is left of the flow, long elements split into windows, packed in reading order.
  const textUnits: Draft[] = flow
    .flatMap((item) => item.type === "text" && item.piece.start < item.piece.end ? [{ kind: "text" as const, pieces: [item.piece] }] : [])
    .flatMap((unit) => splitDraft(unit, parameters));
  const textChunks: Draft[] = [];
  for (const unit of textUnits) {
    const current = textChunks.at(-1);
    const sameElement = current?.pieces.at(-1)?.element === unit.pieces[0].element;
    if (current && !sameElement && fits(current.pieces, unit.pieces, parameters)) current.pieces.push(...unit.pieces);
    else textChunks.push({ kind: "text", pieces: [...unit.pieces] });
  }
  // A chunk left under the minimum (the greedy pass closed the one before it at the target) joins that one when the
  // two stay within the maximum.
  for (let index = textChunks.length - 1; index > 0; index -= 1) {
    const small = textChunks[index];
    const previous = textChunks[index - 1];
    const sameElement = previous.pieces.at(-1)?.element === small.pieces[0].element;
    if (pieceTokens(small.pieces) < parameters.minTokens && !sameElement && pieceTokens([...previous.pieces, ...small.pieces]) <= parameters.maxTokens) {
      previous.pieces.push(...small.pieces);
      textChunks.splice(index, 1);
    }
  }

  let forcedSplits = 0;
  const intact = [...equations, ...standalone].flatMap((draft) => {
    const limit = draft.kind === "reference" ? parameters.maxTokens : parameters.maxIntactTokens;
    if (pieceTokens(draft.pieces) <= limit) return [draft];
    if (draft.kind !== "reference") forcedSplits += 1;
    return splitDraft(draft, parameters);
  });
  const children = [...textChunks, ...intact].sort((left, right) => byPosition(left.pieces[0], right.pieces[0]));
  return { children, forcedSplits, introductions, definitions };
}

// ---------------------------------------------------------------------------------------------------------------
// The chunk set
// ---------------------------------------------------------------------------------------------------------------

function clip(text: string, maxChars: number): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, safeCut(collapsed, maxChars - 1)).trimEnd()}…`;
}

function contextHeaderFor(title: string, sectionPath: readonly string[], byId: ReadonlyMap<string, ChunkerElement>): string {
  const parts = [clip(title, MAX_TITLE_CHARS) || "Untitled"];
  for (const id of sectionPath) {
    const heading = byId.get(id);
    const text = heading ? clip(heading.text, MAX_HEADING_CHARS) : "";
    if (text) parts.push(text);
  }
  return clip(parts.join(" › "), MAX_CONTEXT_HEADER_CHARS);
}

const sectionKey = (element: ChunkerElement) => element.sectionPath.join("/");

/** Leaf sections: runs of consecutive chunkable elements with the same section path, broken at every heading (excluded elements in between do not break a run). */
function leafSections(elements: readonly ChunkerElement[]): ChunkerElement[][] {
  const sections: ChunkerElement[][] = [];
  let current: ChunkerElement[] = [];
  const flush = () => {
    if (current.length > 0) sections.push(current);
    current = [];
  };
  for (const element of elements) {
    if (element.kind === "heading") { flush(); continue; }
    if (ROLES[element.kind] === "excluded" || element.text.trim() === "") continue;
    if (current.length > 0 && sectionKey(current[0]) !== sectionKey(element)) flush();
    current.push(element);
  }
  if (current.length > 0) sections.push(current);
  return sections;
}

/** Groups a section's children into parents (§6.2). */
function parentGroups(children: readonly Draft[], parameters: ChunkParameters): Draft[][] {
  const groups: Draft[][] = [];
  const tokensOf = (group: readonly Draft[]) => pieceTokens(unionPieces(group.flatMap((draft) => draft.pieces)));
  if (children.length === 0) return groups;
  if (tokensOf(children) <= parameters.parentMaxTokens) return [[...children]];
  for (const child of children) {
    const current = groups.at(-1);
    if (current && tokensOf([...current, child]) <= parameters.parentTargetTokens) current.push(child);
    else groups.push([child]);
  }
  return groups;
}

/**
 * Chunks a document build (see the module comment). Throws {@link ChunkerInvariantError} if the result breaks an
 * invariant of {@link checkChunkSet}, which would be a bug.
 */
export function chunkDocument(input: ChunkerInput, parameters: ChunkParameters = CHUNK_PARAMETERS): ChunkSet {
  const ordered = [...input.elements].sort((left, right) => left.ordinal - right.ordinal);
  const byId = new Map(ordered.map((element) => [element.id, element]));
  type Placed = { draft: Draft; sectionPath: string[]; header: string };
  const childDrafts: Placed[] = [];
  const parentDrafts: Placed[] = [];
  const parentOf = new Map<Draft, Draft>();
  let forcedSplits = 0;
  let introductions = 0;
  let definitions = 0;

  for (const section of leafSections(ordered)) {
    const sectionPath = [...section[0].sectionPath];
    const header = contextHeaderFor(input.title, sectionPath, byId);
    const result = chunkSection(section, parameters);
    forcedSplits += result.forcedSplits;
    introductions += result.introductions;
    definitions += result.definitions;
    for (const draft of result.children) childDrafts.push({ draft, sectionPath, header });
    for (const group of parentGroups(result.children.filter((draft) => draft.kind !== "reference"), parameters)) {
      const parent: Draft = { kind: "text", pieces: unionPieces(group.flatMap((draft) => draft.pieces)) };
      parentDrafts.push({ draft: parent, sectionPath, header });
      for (const child of group) parentOf.set(child, parent);
    }
  }

  const byFirstPiece = (left: Placed, right: Placed) => byPosition(left.draft.pieces[0], right.draft.pieces[0]);
  parentDrafts.sort(byFirstPiece);
  childDrafts.sort(byFirstPiece);
  const parentOrdinal = new Map(parentDrafts.map((placed, ordinal) => [placed.draft, ordinal]));
  const toChunk = (placed: Placed, level: ChunkLevel, ordinal: number): Chunk => {
    const { text, pieces } = assemble(placed.draft.pieces);
    const parent = level === "child" ? parentOf.get(placed.draft) : undefined;
    return {
      level, ordinal, parentOrdinal: parent ? parentOrdinal.get(parent) ?? null : null, kind: placed.draft.kind,
      sectionPath: [...placed.sectionPath], contextHeader: placed.header, text, tokenEstimate: estimateTokens(text), pieces,
    };
  };
  const children = childDrafts.map((placed, ordinal) => toChunk(placed, "child", ordinal));
  const parents = parentDrafts.map((placed, ordinal) => toChunk(placed, "parent", ordinal));

  const kindCount = (kind: ChunkKind) => children.filter((chunk) => chunk.kind === kind).length;
  const retrievable = children.filter((chunk) => chunk.kind !== "reference");
  const chunked = new Set(children.flatMap((chunk) => chunk.pieces.map((piece) => piece.elementId)));
  const elementChunks = new Map<string, number>();
  for (const chunk of children) for (const id of new Set(chunk.pieces.map((piece) => piece.elementId))) elementChunks.set(id, (elementChunks.get(id) ?? 0) + 1);
  const stats: Record<string, number> = {
    children: children.length,
    parents: parents.length,
    retrievableChildren: retrievable.length,
    text: kindCount("text"),
    equation: kindCount("equation"),
    table: kindCount("table"),
    figureCaption: kindCount("figure_caption"),
    reference: kindCount("reference"),
    chunkedElements: chunked.size,
    excludedElements: ordered.length - chunked.size,
    splitElements: [...elementChunks.values()].filter((count) => count > 1).length,
    equationIntroductions: introductions,
    equationDefinitions: definitions,
    forcedSplits,
    childTokens: children.reduce((total, chunk) => total + chunk.tokenEstimate, 0),
    maxChildTokens: Math.max(0, ...children.map((chunk) => chunk.tokenEstimate)),
    smallRetrievableChildren: retrievable.filter((chunk) => chunk.tokenEstimate < parameters.minTokens).length,
  };
  const set: ChunkSet = { chunkerVersion: CHUNKER_VERSION, children, parents, stats };
  const problems = checkChunkSet(set, ordered);
  if (problems.length > 0) throw new ChunkerInvariantError(problems);
  return set;
}

// ---------------------------------------------------------------------------------------------------------------
// Invariants
// ---------------------------------------------------------------------------------------------------------------

function checkChunk(chunk: Chunk, byId: ReadonlyMap<string, ChunkerElement>, problems: string[]): void {
  const at = `${chunk.level} ${chunk.ordinal}`;
  if (chunk.pieces.length === 0) { problems.push(`${at}: no provenance`); return; }
  if (chunk.text.length === 0 || chunk.text.length > MAX_CHUNK_CHARS) problems.push(`${at}: text length ${chunk.text.length}`);
  if (chunk.tokenEstimate !== estimateTokens(chunk.text)) problems.push(`${at}: token estimate`);
  if (chunk.contextHeader.length === 0 || chunk.contextHeader.length > MAX_CONTEXT_HEADER_CHARS) problems.push(`${at}: context header length`);
  let expectedStart = 0;
  chunk.pieces.forEach((piece, index) => {
    const element = byId.get(piece.elementId);
    if (!element) { problems.push(`${at}: unknown element ${piece.elementId}`); return; }
    if (index > 0 && chunk.text.slice(expectedStart - CHUNK_SEPARATOR.length, expectedStart) !== CHUNK_SEPARATOR) problems.push(`${at}: separator before piece ${index}`);
    if (piece.chunkStart !== expectedStart) problems.push(`${at}: piece ${index} starts at ${piece.chunkStart}, expected ${expectedStart}`);
    const valid = piece.elementStart >= 0 && piece.elementStart < piece.elementEnd && piece.elementEnd <= element.text.length
      && safeCut(element.text, piece.elementStart) === piece.elementStart && safeCut(element.text, piece.elementEnd) === piece.elementEnd;
    if (!valid) problems.push(`${at}: piece ${index} range [${piece.elementStart}, ${piece.elementEnd}) in ${piece.elementId}`);
    if (chunk.text.slice(piece.chunkStart, piece.chunkEnd) !== element.text.slice(piece.elementStart, piece.elementEnd)) problems.push(`${at}: piece ${index} text differs from ${piece.elementId}`);
    if (ROLES[element.kind] === "excluded") problems.push(`${at}: excluded element ${piece.elementId}`);
    expectedStart = piece.chunkEnd + CHUNK_SEPARATOR.length;
  });
  if (chunk.pieces.at(-1)?.chunkEnd !== chunk.text.length) problems.push(`${at}: pieces do not cover the text`);
}

/**
 * The chunk set's invariants, as a list of problems (empty when it is valid):
 * - every chunk has at least one piece; its pieces are its whole text, in order, joined by the separator, and each is
 *   the verbatim slice of a chunkable element of the build at the recorded range (never inside a surrogate pair);
 * - text is non-empty and at most {@link MAX_CHUNK_CHARS}; the token estimate is the estimator's; the header is set;
 * - ordinals are 0..n-1 per level; every non-reference child names an existing parent and every reference child
 *   none; parents have no parent;
 * - child pieces cover every chunkable element's non-whitespace text completely.
 */
export function checkChunkSet(set: ChunkSet, elements: readonly ChunkerElement[]): string[] {
  const problems: string[] = [];
  const byId = new Map(elements.map((element) => [element.id, element]));
  for (const [level, chunks] of [["child", set.children], ["parent", set.parents]] as const) {
    chunks.forEach((chunk, index) => {
      if (chunk.level !== level || chunk.ordinal !== index) problems.push(`${level} ${index}: level or ordinal`);
      checkChunk(chunk, byId, problems);
    });
  }
  for (const chunk of set.children) {
    const needsParent = chunk.kind !== "reference";
    if (needsParent !== (chunk.parentOrdinal !== null && chunk.parentOrdinal < set.parents.length)) problems.push(`child ${chunk.ordinal}: parent`);
  }
  for (const chunk of set.parents) if (chunk.parentOrdinal !== null || chunk.kind !== "text") problems.push(`parent ${chunk.ordinal}: parent or kind`);

  const covered = new Map<string, Range[]>();
  for (const chunk of set.children) for (const piece of chunk.pieces) covered.set(piece.elementId, [...(covered.get(piece.elementId) ?? []), { start: piece.elementStart, end: piece.elementEnd }]);
  for (const element of elements) {
    if (ROLES[element.kind] === "excluded" || element.text.trim() === "") continue;
    const ranges = (covered.get(element.id) ?? []).sort((left, right) => left.start - right.start);
    const whole = trimRange(element.text, 0, element.text.length);
    let reached = whole.start;
    for (const range of ranges) {
      if (trimRange(element.text, reached, range.start).start < range.start) problems.push(`${element.id}: text [${reached}, ${range.start}) is in no chunk`);
      reached = Math.max(reached, range.end);
    }
    if (reached < whole.end) problems.push(`${element.id}: text from ${reached} is in no chunk`);
  }
  return problems;
}
