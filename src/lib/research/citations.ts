/**
 * The citation pipeline (Milestone 16, T0050; plan §8.5). Pure and deterministic.
 *
 * Each generated citation `{ evidenceId, quote }` goes through, in order:
 * 1. Shape: {@link CitationShapeSchema} (a known ID form, a 12–400 character quote), else `rejected:malformed`.
 * 2. Identity: the ID is in the pack and is not a user note, else `rejected:unknown_id`. Notes are referred to only by
 *    `user_note_ref` blocks, so a `U` ID is rejected in every citation, not only in `paper_claim` (decision recorded
 *    in `docs/history/verification/T0050.md`).
 * 3. Authorized: the item's paper version is in the authorized set, else `rejected:unauthorized` plus a security
 *    event for the caller to log.
 * 4. Verbatim: `normForMatch(quote)` is a non-empty substring of `normForMatch(item.text)` at an occurrence that starts
 *    and ends on whole words of the source text, else `rejected:quote_not_found`. A line-break hyphen ("resam-
 *    pling") joins one word, and so does a hyphen at the end of the previous text element when the item's element
 *    starts with a lowercase letter (a word split across a column or page break, F104).
 * 5. Locate: the quote is found in the page text of the item's elements (`pdfSpans`) and every page segment gets
 *    quads from the line boxes it overlaps → `verified` with a `PdfTextAnchor`; else the elements whose text holds
 *    the quote (or, failing that, every located element of the item) → `element_only`; else `unlocated`.
 *
 * Then, per block: a `paper_claim` with no accepted citation is downgraded to an `interpretation` marked
 * `downgraded` (its rejected citations are kept for diagnostics). A block with accepted citations is flagged
 * `supportUnverified` when a number or LaTeX fragment in its text is not in the cited evidence (§8.5 step 6).
 * `user_note_ref` keeps only `U` IDs present in the pack; with none left it becomes an uncited `interpretation`.
 */
import { findNormalized, normForMatch, normForMatchWithMap, type TextRange } from "../anchors/normalize.ts";
import { latexGlyphText } from "../latex-glyphs.ts";
import { segmentMath } from "../math-segments.ts";
import {
  ANCHOR_CONTEXT_CHARS, AnswerMessageSchema, CitationShapeSchema,
  type AnswerMessage, type CanonicalDocument, type CitationResult, type DocumentElement, type DocumentPage, type EvidenceItem,
  type EvidencePack, type GeneratedCitation, type PdfTextAnchor, type ResearchAnswer, type TextSegment, type VerifiedAnswerBlock,
} from "./contracts.ts";

export type CitationRejectionReason = NonNullable<CitationResult["reason"]>;

export type CitationContext = {
  pack: EvidencePack;
  authorizedPaperVersionIds: readonly string[];
  /** Builds for locating quotes on the page (step 5). An item whose build is absent is `unlocated`. */
  documents?: readonly CanonicalDocument[];
};

export type CitationRejection = { blockIndex: number; evidenceId: string; reason: CitationRejectionReason };
export type SecurityEvent = { type: "unauthorized_evidence"; evidenceId: string; paperVersionId: string };

export type AnswerVerification = {
  message: AnswerMessage;
  /** `paper_claim` blocks as generated. */
  paperClaims: number;
  /** Of those, how many were downgraded because no citation survived. */
  downgradedClaims: number;
  rejections: CitationRejection[];
  securityEvents: SecurityEvent[];
  /** More than half of the paper claims were downgraded: §8.5 allows one repair call. */
  needsRepair: boolean;
};

/** The pack, authorized set and builds indexed for {@link checkCitation}. */
export type CitationLookup = {
  items: Map<string, EvidenceItem>;
  authorized: Set<string>;
  documents: Map<string, CanonicalDocument>;
};

type CheckedCitation = { result: CitationResult; item?: EvidenceItem; securityEvent?: SecurityEvent };

function rejected(citation: GeneratedCitation, reason: CitationRejectionReason): CitationResult {
  return { evidenceId: citation.evidenceId, quote: citation.quote, status: "rejected", reason, elementIds: [] };
}

// ---------------------------------------------------------------------------------------------------------------
// Step 5: locating a verified quote
// ---------------------------------------------------------------------------------------------------------------

/** One normalized character of an item's page text, with where it came from. */
type PagePosition = { page: number; start: number; end: number; elementId: string };

function pageStream(elements: DocumentElement[], pages: DocumentPage[]): { text: string; positions: PagePosition[] } {
  let text = "";
  const positions: PagePosition[] = [];
  for (const element of elements) {
    for (const span of element.pdfSpans) {
      const pageText = pages[span.page - 1]?.text;
      if (pageText === undefined) continue;
      const normalized = normForMatchWithMap(pageText.slice(span.start, span.end));
      text += normalized.text;
      for (let index = 0; index < normalized.text.length; index += 1) {
        positions.push({ page: span.page, start: span.start + normalized.sourceStarts[index], end: span.start + normalized.sourceEnds[index], elementId: element.id });
      }
    }
  }
  return { text, positions };
}

function lastContext(text: string): string {
  const normalized = normForMatch(text);
  let context = normalized.slice(Math.max(0, normalized.length - ANCHOR_CONTEXT_CHARS));
  if (/^[\uDC00-\uDFFF]/.test(context)) context = context.slice(1);
  return context;
}

function firstContext(text: string): string {
  let context = normForMatch(text).slice(0, ANCHOR_CONTEXT_CHARS);
  if (/[\uD800-\uDBFF]$/.test(context)) context = context.slice(0, -1);
  return context;
}

function segmentsFor(positions: PagePosition[], pages: DocumentPage[]): TextSegment[] | null {
  const ranges = new Map<number, { start: number; end: number }>();
  for (const position of positions) {
    const range = ranges.get(position.page);
    ranges.set(position.page, range ? { start: Math.min(range.start, position.start), end: Math.max(range.end, position.end) } : { start: position.start, end: position.end });
  }
  const segments: TextSegment[] = [];
  for (const [page, { start, end }] of [...ranges].sort(([a], [b]) => a - b)) {
    const quads = (pages[page - 1]?.lineBoxes ?? [])
      .filter(([lineStart, lineEnd]) => lineStart < end && start < lineEnd)
      .map(([, , x0, y0, x1, y1]): [number, number, number, number] => [x0, y0, x1, y1]);
    if (quads.length === 0) return null;
    segments.push({ page, start, end, quads });
  }
  return segments;
}

function anchorFor(item: EvidenceItem, document: CanonicalDocument, segments: TextSegment[]): PdfTextAnchor {
  const pages = document.pages;
  const first = segments[0];
  const last = segments[segments.length - 1];
  return {
    type: "pdf_text",
    schemaVersion: 1,
    paperVersionId: item.paperVersionId,
    pdfSha256: document.build.pdfSha256,
    extractorVersion: document.build.extractorVersion,
    segments,
    exact: segments.map((segment) => pages[segment.page - 1].text.slice(segment.start, segment.end)).join(""),
    prefix: lastContext(pages[first.page - 1].text.slice(0, first.start)),
    suffix: firstContext(pages[last.page - 1].text.slice(last.end)),
  };
}

function isLocated(element: DocumentElement): boolean {
  return element.location.status !== "unlocated" && (element.pdfSpans.length > 0 || element.boxes.length > 0);
}

/** Step 5 for a citation that passed steps 1–4. */
export function locateCitation(quote: string, item: EvidenceItem, document: CanonicalDocument | undefined): CitationResult {
  const base = { evidenceId: item.id, quote, paperVersionId: item.paperVersionId, ...(item.buildId ? { buildId: item.buildId } : {}) };
  if (!document || document.build.id !== item.buildId || document.build.paperVersionId !== item.paperVersionId) {
    return { ...base, status: "unlocated", elementIds: [...item.elementIds] };
  }
  const byId = new Map(document.elements.map((element) => [element.id, element]));
  const elements = item.elementIds.flatMap((id) => byId.get(id) ?? []).sort((a, b) => a.ordinal - b.ordinal);
  const needle = normForMatch(quote);

  const stream = pageStream(elements, document.pages);
  const at = stream.text.indexOf(needle);
  if (needle && at !== -1) {
    const positions = stream.positions.slice(at, at + needle.length);
    const segments = segmentsFor(positions, document.pages);
    if (segments) {
      const anchor = anchorFor(item, document, segments);
      const matched = new Set(positions.map((position) => position.elementId));
      return { ...base, status: "verified", elementIds: elements.filter((element) => matched.has(element.id)).map((element) => element.id), page: anchor.segments[0].page, anchor };
    }
  }

  const located = elements.filter(isLocated);
  const holding = located.filter((element) => findNormalized(element.text, quote).length > 0);
  const elementIds = (holding.length > 0 ? holding : located).map((element) => element.id);
  if (elementIds.length > 0) return { ...base, status: "element_only", elementIds };
  return { ...base, status: "unlocated", elementIds: [...item.elementIds] };
}

// ---------------------------------------------------------------------------------------------------------------
// Steps 1–4
// ---------------------------------------------------------------------------------------------------------------

/** Steps 1–5 for one generated citation. */
export function checkCitation(citation: GeneratedCitation, lookup: CitationLookup): CheckedCitation {
  if (!CitationShapeSchema.safeParse(citation).success) return { result: rejected(citation, "malformed") };
  const item = lookup.items.get(citation.evidenceId);
  if (!item || item.origin === "user") return { result: rejected(citation, "unknown_id") };
  if (!lookup.authorized.has(item.paperVersionId)) {
    return { result: rejected(citation, "unauthorized"), securityEvent: { type: "unauthorized_evidence", evidenceId: item.id, paperVersionId: item.paperVersionId } };
  }
  const document = item.buildId ? lookup.documents.get(item.buildId) : undefined;
  if (findNormalized(item.text, citation.quote).some((range) => onWholeWords(item, range, document))) {
    return { result: locateCitation(citation.quote, item, document), item };
  }
  // F107: the model may write a quote's math as LaTeX. Read it as the symbols PDF text prints and, on a whole-word
  // match, use the paper's exact text at that place, so a shown quote is always a copy of the paper.
  const glyphQuote = glyphReading(citation.quote);
  const range = glyphQuote === null ? undefined : findNormalized(item.text, glyphQuote).find((candidate) => onWholeWords(item, candidate, document));
  if (!range) return { result: rejected(citation, "quote_not_found") };
  return { result: locateCitation(item.text.slice(range.start, range.end), item, document), item };
}

/** The quote with each delimited formula read by {@link latexGlyphText}, or `null` when it has no formula. */
function glyphReading(quote: string): string | null {
  const segments = segmentMath(quote);
  if (!segments.some((segment) => segment.kind === "math")) return null;
  return segments.map((segment) => (segment.kind === "math" ? ` ${latexGlyphText(segment.latex)} ` : segment.text)).join("");
}

const WORD_CHARACTER = /[\p{L}\p{N}]/u;
/** Text just before a quote that ends in a line-break hyphen: "resam- " before "pling". */
const HYPHEN_BREAK_BEFORE = /\p{L}-\s+$/u;
/** Text just after a quote that continues the word across a hyphen: "- pling", or a hyphen that ends the item. */
const HYPHEN_BREAK_AFTER = /^-(?:\s+\p{L}|\s*$)/u;
const ENDS_WITH_HYPHENATED_WORD = /\p{L}-\s*$/u;
const STARTS_LOWERCASE = /^\s*\p{Ll}/u;
/** Kinds the reading flow passes over between two halves of a paragraph (a figure or table placed at a column break). */
const FLOW_INTERRUPTIONS: ReadonlySet<DocumentElement["kind"]> = new Set(["figure", "figure_caption", "table", "table_caption", "footnote", "other"]);

/** Whether the quote occurrence at `range` of `item.text` begins and ends on word boundaries (§8.5 step 4, F104). */
function onWholeWords(item: EvidenceItem, range: TextRange, document: CanonicalDocument | undefined): boolean {
  const before = item.text.slice(0, range.start);
  const after = item.text.slice(range.end);
  if (WORD_CHARACTER.test(before.slice(-1)) || HYPHEN_BREAK_BEFORE.test(before)) return false;
  if (WORD_CHARACTER.test(after.charAt(0)) || HYPHEN_BREAK_AFTER.test(after)) return false;
  return before.trim() !== "" || !startsWithWordTail(item, document);
}

/**
 * Whether the item begins with the tail of a word hyphenated at the end of the previous text element in reading
 * order, skipping figures, tables, captions and footnotes placed between the two halves of the paragraph.
 */
function startsWithWordTail(item: EvidenceItem, document: CanonicalDocument | undefined): boolean {
  if (!document || !STARTS_LOWERCASE.test(item.text)) return false;
  const first = document.elements.find((element) => element.id === item.elementIds[0]);
  if (!first || !normForMatch(item.text).startsWith(normForMatch(first.text).slice(0, 16))) return false;
  const previous = document.elements
    .filter((element) => element.ordinal < first.ordinal && !FLOW_INTERRUPTIONS.has(element.kind))
    .reduce<DocumentElement | undefined>((best, element) => (best && best.ordinal > element.ordinal ? best : element), undefined);
  return previous !== undefined && ENDS_WITH_HYPHENATED_WORD.test(previous.text);
}

// ---------------------------------------------------------------------------------------------------------------
// Step 6: deterministic support checks
// ---------------------------------------------------------------------------------------------------------------

/** `$$…$$`, `$…$`, `\(…\)`, `\[…\]`, and backtick spans that look like LaTeX. */
const LATEX_FRAGMENT = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|`([^`\n]*[\\^_{}][^`\n]*)`/g;
/** A number in claim text: not part of an identifier (`E3`, `F1`, `x_2`), not an ordinal (`2nd`). */
const CLAIM_NUMBER = /(?<![\p{L}\p{N}_])\d+(?:[.,]\d+)*(?!\d|(?:st|nd|rd|th)\b)/gu;
/** Numbers in evidence, also in the spaced PDF form `0 . 10`. */
const EVIDENCE_NUMBER = /\d+(?:[.,]\d+)*/g;
const SPACED_EVIDENCE_NUMBER = /\d+(?:\s*[.,]\s*\d+)*/g;
const LATEX_SPACING = /\\[,;:!]|\\q?quad\b|~|\s+/g;

/** Canonical form of a number: thousands separators removed and numerically equal decimals unified (`0.10` = `0.1`). */
export function numberKey(raw: string): string {
  const compact = raw.replace(/\s+/g, "");
  const plain = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(compact) ? compact.replace(/,/g, "") : compact;
  const value = Number(plain);
  return Number.isFinite(value) && /^\d+(?:\.\d+)?$/.test(plain) ? String(value) : plain;
}

export function normalizeLatex(latex: string): string {
  return latex.replace(/‹/g, "<").replace(/›/g, ">").replace(LATEX_SPACING, "");
}

export function latexFragments(text: string): string[] {
  return [...text.matchAll(LATEX_FRAGMENT)].map((match) => match.slice(1).find((group) => group !== undefined) ?? "").filter((fragment) => fragment.trim());
}

function evidenceNumbers(text: string): Set<string> {
  const keys = new Set<string>();
  for (const match of text.matchAll(EVIDENCE_NUMBER)) keys.add(numberKey(match[0]));
  for (const match of text.matchAll(SPACED_EVIDENCE_NUMBER)) keys.add(numberKey(match[0]));
  return keys;
}

type SupportEvidence = { quote: string; item: EvidenceItem };

/** The letters and digits PDF text would show for a LaTeX fragment (F107). */
function glyphLetters(fragment: string): string {
  return normForMatch(latexGlyphText(fragment));
}

function latexSupported(fragment: string, evidence: SupportEvidence[]): boolean {
  const normalized = normalizeLatex(fragment);
  if (evidence.some(({ item }) => item.latex !== undefined && normalizeLatex(item.latex).includes(normalized))) return true;
  // A fragment without commands (`$N$`, `$w_t$`) may also match the PDF text, whose math letters normForMatch folds.
  // With commands, it may match only items without LaTeX (PDF glyph text), read as the symbols that text prints.
  const hasCommands = /\\[a-zA-Z]/.test(fragment);
  const letters = hasCommands ? glyphLetters(fragment) : normForMatch(fragment);
  return letters.length > 0 && evidence.some(({ quote, item }) => (!hasCommands || item.latex === undefined) && normForMatch(`${quote} ${item.text}`).includes(letters));
}

/**
 * §8.5 step 6: every number in the block text appears in a cited quote or the cited item (its text, label, section
 * path or LaTeX), and every LaTeX fragment matches cited LaTeX after whitespace normalization.
 */
export function supportVerified(text: string, evidence: SupportEvidence[]): boolean {
  const fragments = latexFragments(text);
  if (!fragments.every((fragment) => latexSupported(fragment, evidence))) return false;
  const prose = text.replace(LATEX_FRAGMENT, " ");
  const available = evidenceNumbers(evidence.map(({ quote, item }) => [quote, item.text, item.label ?? "", item.sectionPath.join(" "), item.latex ?? ""].join("\n")).join("\n"));
  return [...prose.matchAll(CLAIM_NUMBER)].every((match) => available.has(numberKey(match[0])));
}

// ---------------------------------------------------------------------------------------------------------------
// Blocks and the delivered answer
// ---------------------------------------------------------------------------------------------------------------

type BlockOutcome = { block: VerifiedAnswerBlock; checked: CheckedCitation[]; downgraded: boolean };

function citedBlock(type: "paper_claim" | "interpretation", text: string, citations: GeneratedCitation[], lookup: CitationLookup): BlockOutcome {
  const checked = citations.map((citation) => checkCitation(citation, lookup));
  const results = checked.map(({ result }) => result);
  const accepted = checked.flatMap(({ result, item }) => (result.status !== "rejected" && item ? [{ quote: result.quote, item }] : []));
  if (accepted.length === 0) {
    if (type === "paper_claim") return { block: { type: "interpretation", text, citations: results, downgraded: true }, checked, downgraded: true };
    return { block: { type, text, citations: results }, checked, downgraded: false };
  }
  const flag = supportVerified(text, accepted) ? {} : { supportUnverified: true };
  return { block: { type, text, citations: results, ...flag }, checked, downgraded: false };
}

function verifyBlock(block: ResearchAnswer["blocks"][number], lookup: CitationLookup): BlockOutcome {
  switch (block.type) {
    case "paper_claim":
    case "interpretation":
      return citedBlock(block.type, block.text, block.citations, lookup);
    case "user_note_ref": {
      const noteIds = [...new Set(block.noteIds)].filter((id) => {
        const item = lookup.items.get(id);
        return /^U[1-9]\d*$/.test(id) && item?.origin === "user" && lookup.authorized.has(item.paperVersionId);
      });
      const verified: VerifiedAnswerBlock = noteIds.length > 0 ? { type: "user_note_ref", text: block.text, noteIds } : { type: "interpretation", text: block.text, citations: [] };
      return { block: verified, checked: [], downgraded: false };
    }
    case "background":
    case "uncertainty":
      return { block: { type: block.type, text: block.text }, checked: [], downgraded: false };
  }
}

function lookupFor(context: CitationContext): CitationLookup {
  return {
    items: new Map(context.pack.items.map((item) => [item.id, item])),
    authorized: new Set(context.authorizedPaperVersionIds),
    documents: new Map((context.documents ?? []).map((document) => [document.build.id, document])),
  };
}

/** Runs the §8.5 pipeline over a validated model answer and builds the delivered {@link AnswerMessage}. */
export function verifyResearchAnswer(answer: ResearchAnswer, context: CitationContext & { messageId: string }): AnswerVerification {
  const lookup = lookupFor(context);
  const outcomes = answer.blocks.map((block) => verifyBlock(block, lookup));
  const paperClaims = answer.blocks.filter((block) => block.type === "paper_claim").length;
  const downgradedClaims = outcomes.filter((outcome) => outcome.downgraded).length;
  const rejections = outcomes.flatMap((outcome, blockIndex) =>
    outcome.checked.flatMap(({ result }) => (result.reason ? [{ blockIndex, evidenceId: result.evidenceId, reason: result.reason }] : [])));
  const securityEvents = outcomes.flatMap((outcome) => outcome.checked.flatMap(({ securityEvent }) => (securityEvent ? [securityEvent] : [])));
  const message = AnswerMessageSchema.parse({
    id: context.messageId,
    outcome: answer.outcome,
    blocks: outcomes.map((outcome) => outcome.block),
    ...(answer.notAddressed ? { notAddressed: answer.notAddressed } : {}),
  });
  return { message, paperClaims, downgradedClaims, rejections, securityEvents, needsRepair: paperClaims > 0 && downgradedClaims * 2 > paperClaims };
}
