/**
 * The build-v2 combiner (T0056; plan §5.6 "HTML builder + aligner" and its quality gate). A pure, deterministic
 * function from one PDF layer, its doc-v1 structure and one LaTeXML HTML layer to one element list, its relations
 * and the build quality. Not wired into ingestion: T0057 stores it and bumps `builder_version` to
 * {@link BUILD_V2_VERSION}.
 *
 * **Quality** (`BuildQuality`):
 * - `textCoverage`: matched normalized characters of located HTML text elements / normalized characters of all HTML
 *   body-text elements ({@link COVERAGE_KINDS}: title, abstract, headings, paragraphs, list items, theorem-like
 *   blocks, captions without their tag, footnotes). References, author blocks, dates and algorithms are measured in
 *   `stats` but excluded, since LaTeXML often rebuilds them (T0039).
 * - `alignedParagraphs`: share of paragraph-like elements (paragraph, abstract, list item, theorem-like) that are
 *   `aligned` (score ≥ 0.9).
 * - `locatedEquations` / `locatedCaptions`: share of equations / captions that are `aligned` or `approximate`.
 * A fraction whose denominator is zero is left out.
 *
 * **Aligned build** (`textCoverage ≥ 0.85`): every HTML element, in reading order, with its alignment (`source:
 * "aligned"` when located, `"html"` and no location when not), plus every doc-v1 element that located HTML spans
 * cover for at most half of its letters and digits (`source: "pdf"`, `exact`), so no page text the HTML lacks
 * (running heads, text LaTeXML dropped) is lost. **Fallback build** (`textCoverage < 0.85`): every doc-v1 element
 * (`exact`), plus the HTML equations, tables and figures as `unlocated` elements with their LaTeX and cells (§5.6
 * "When extraction is imperfect"); a table or figure takes the doc-v1 caption with the same label as its
 * `captionId`.
 *
 * **Reading order.** A located element sorts by its first span (page, offset); a figure or table region with only a
 * box sorts with its caption. An unlocated HTML element follows the nearest preceding located flow element of the
 * HTML (just after that element's last span). A doc-v1 element sorts by its span. Ties keep HTML order, then PDF
 * order. Ordinals and IDs (`el_000123`) are then reassigned in that order, and section paths, `captionId`s and
 * relations are remapped to the new IDs: HTML section paths for HTML elements; for a doc-v1 element, the section path
 * of the element before it (plus that element when it is a heading).
 */
import {
  elementIdFor, type BuildQuality, type DocumentElement, type ElementKind, type ElementRelation, type PageSpan,
} from "../research/contracts.ts";
import { ALIGNER_VERSION, alignHtmlToPdf, isFlowKind, streamPositionOf, type ElementAlignment, type PdfStream } from "./align.ts";
import type { HtmlLayer } from "./html-layer.ts";
import type { PdfLayerPage } from "./pdf-layer.ts";
import { ElementLimitError, MAX_ELEMENTS, type PdfStructure } from "./pdf-structure.ts";

/** The `builder_version` T0057 stores for combined builds. Not used by the pipeline yet. */
export const BUILD_V2_VERSION = "doc-v2";
/** §5.6 quality gate: below this text coverage the build falls back to PDF-only paragraphs. */
export const TEXT_COVERAGE_MIN = 0.85;

export const COVERAGE_KINDS: ReadonlySet<ElementKind> = new Set([
  "title", "abstract", "heading", "paragraph", "list_item", "theorem_like", "figure_caption", "table_caption", "footnote",
]);
const PARAGRAPH_KINDS: ReadonlySet<ElementKind> = new Set(["paragraph", "abstract", "list_item", "theorem_like"]);
const CAPTION_KINDS: ReadonlySet<ElementKind> = new Set(["figure_caption", "table_caption"]);
const FALLBACK_KINDS: ReadonlySet<ElementKind> = new Set(["equation", "table", "figure"]);

export type BuildV2Input = {
  pages: readonly PdfLayerPage[];
  pdf: PdfStructure;
  html: HtmlLayer;
};

export type BuildV2 = {
  mode: "aligned" | "pdf_fallback";
  elements: DocumentElement[];
  relations: ElementRelation[];
  quality: BuildQuality;
  /** Per HTML element, in HTML order (for reports and tests). */
  alignments: ElementAlignment[];
};

type Origin = { source: "html"; index: number } | { source: "pdf"; index: number };
type SortKey = [page: number, offset: number, level: number, sequence: number];
type Item = { origin: Origin; key: SortKey };

const isLocated = (alignment: ElementAlignment) => alignment.status !== "unlocated";
const round4 = (value: number) => Math.round(value * 10_000) / 10_000;
const compareKeys = (left: SortKey, right: SortKey) => left[0] - right[0] || left[1] - right[1] || left[2] - right[2] || left[3] - right[3];
const PDF_SEQUENCE = 1_000_000;

function fraction(numerator: number, denominator: number): number | undefined {
  return denominator > 0 ? round4(numerator / denominator) : undefined;
}

/** Measures the §5.6 quality fractions and the counts behind them. */
export function measureQuality(html: readonly DocumentElement[], alignments: readonly ElementAlignment[]): {
  textCoverage: number | undefined; alignedParagraphs: number | undefined; locatedEquations: number | undefined; locatedCaptions: number | undefined;
  stats: Record<string, number>;
} {
  let bodyChars = 0;
  let bodyMatched = 0;
  const count = { paragraphs: 0, paragraphsAligned: 0, paragraphsApproximate: 0, equations: 0, equationsLocated: 0, captions: 0, captionsLocated: 0, references: 0, referencesLocated: 0, tables: 0, tablesLocated: 0, figures: 0, figuresLocated: 0 };
  html.forEach((element, index) => {
    const alignment = alignments[index];
    const located = isLocated(alignment);
    if (COVERAGE_KINDS.has(element.kind) && alignment.total > 0) {
      bodyChars += alignment.total;
      if (located) bodyMatched += Math.min(alignment.matched, alignment.total);
    }
    if (PARAGRAPH_KINDS.has(element.kind) && alignment.total > 0) {
      count.paragraphs += 1;
      if (alignment.status === "aligned") count.paragraphsAligned += 1;
      if (alignment.status === "approximate") count.paragraphsApproximate += 1;
    }
    if (CAPTION_KINDS.has(element.kind) && alignment.total > 0) {
      count.captions += 1;
      if (located) count.captionsLocated += 1;
    }
    if (element.kind === "equation") { count.equations += 1; if (located) count.equationsLocated += 1; }
    if (element.kind === "reference_entry") { count.references += 1; if (located) count.referencesLocated += 1; }
    if (element.kind === "table") { count.tables += 1; if (located) count.tablesLocated += 1; }
    if (element.kind === "figure") { count.figures += 1; if (located) count.figuresLocated += 1; }
  });
  return {
    textCoverage: fraction(bodyMatched, bodyChars),
    alignedParagraphs: fraction(count.paragraphsAligned, count.paragraphs),
    locatedEquations: fraction(count.equationsLocated, count.equations),
    locatedCaptions: fraction(count.captionsLocated, count.captions),
    stats: { bodyChars, bodyMatchedChars: bodyMatched, ...count },
  };
}

/** Stream positions covered by located HTML spans, as a mask. */
function coverMask(stream: PdfStream, pages: readonly PdfLayerPage[], spans: readonly PageSpan[]): Uint8Array {
  const mask = new Uint8Array(stream.text.length);
  const pageIndex = new Map(pages.map((page, index) => [page.page, index]));
  for (const span of spans) {
    const index = pageIndex.get(span.page);
    if (index === undefined) continue;
    mask.fill(1, streamPositionOf(stream, index, span.start), streamPositionOf(stream, index, span.end));
  }
  return mask;
}

function pdfElementCovered(stream: PdfStream, pages: readonly PdfLayerPage[], mask: Uint8Array, element: DocumentElement): boolean {
  let total = 0;
  let covered = 0;
  for (const span of element.pdfSpans) {
    const index = pages.findIndex((page) => page.page === span.page);
    if (index < 0) continue;
    const start = streamPositionOf(stream, index, span.start);
    const end = streamPositionOf(stream, index, span.end);
    total += end - start;
    for (let at = start; at < end; at += 1) covered += mask[at];
  }
  return total > 0 && 2 * covered > total;
}

function lastSpanKey(spans: readonly PageSpan[]): [number, number] | null {
  const last = spans[spans.length - 1];
  return last ? [last.page, last.end] : null;
}

/**
 * Combines one PDF structure and one HTML layer (see the module comment). Throws `AlignmentLimitError` above the
 * aligner's limits and `ElementLimitError` when the combined build has more than `MAX_ELEMENTS` elements.
 */
export function buildV2(input: BuildV2Input): BuildV2 {
  const { pages, pdf, html } = input;
  const { alignments, stream, stats: alignStats } = alignHtmlToPdf({ pages, pdfElements: pdf.elements, htmlElements: html.elements });
  const measured = measureQuality(html.elements, alignments);
  const fallback = measured.textCoverage === undefined || measured.textCoverage < TEXT_COVERAGE_MIN;

  // Where an unlocated HTML element goes: after the last span of the nearest preceding located flow element.
  const attachKeys: Array<[number, number] | null> = [];
  let lastFlow: [number, number] | null = null;
  html.elements.forEach((element, index) => {
    attachKeys.push(lastFlow);
    const alignment = alignments[index];
    if (isFlowKind(element.kind) && isLocated(alignment)) lastFlow = lastSpanKey(alignment.pdfSpans) ?? lastFlow;
  });
  const attachedKey = (index: number): SortKey => {
    const anchor = attachKeys[index];
    return anchor ? [anchor[0], anchor[1], -1, index] : [0, 0, -1, index];
  };
  const htmlIndexById = new Map(html.elements.map((element, index) => [element.id, index]));

  const items: Item[] = [];
  if (!fallback) {
    html.elements.forEach((element, index) => {
      const alignment = alignments[index];
      const first = alignment.pdfSpans[0];
      if (isLocated(alignment) && first) { items.push({ origin: { source: "html", index }, key: [first.page, first.start, 0, index] }); return; }
      const captionId = element.attrs?.type === "table" || element.attrs?.type === "figure" ? element.attrs.captionId : undefined;
      const captionIndex = captionId !== undefined ? htmlIndexById.get(captionId) : undefined;
      const captionSpan = captionIndex !== undefined && isLocated(alignments[captionIndex]) ? alignments[captionIndex].pdfSpans[0] : undefined;
      if (isLocated(alignment) && captionSpan) { items.push({ origin: { source: "html", index }, key: [captionSpan.page, captionSpan.start, 0, index] }); return; }
      items.push({ origin: { source: "html", index }, key: attachedKey(index) });
    });
    const mask = coverMask(stream, pages, alignments.filter(isLocated).flatMap((alignment) => alignment.pdfSpans));
    pdf.elements.forEach((element, index) => {
      const [span] = element.pdfSpans;
      if (!span || pdfElementCovered(stream, pages, mask, element)) return;
      items.push({ origin: { source: "pdf", index }, key: [span.page, span.start, 0, PDF_SEQUENCE + index] });
    });
  } else {
    pdf.elements.forEach((element, index) => {
      const [span] = element.pdfSpans;
      const key: SortKey = span ? [span.page, span.start, 0, PDF_SEQUENCE + index] : [0, 0, 0, PDF_SEQUENCE + index];
      items.push({ origin: { source: "pdf", index }, key });
    });
    html.elements.forEach((element, index) => {
      if (FALLBACK_KINDS.has(element.kind)) items.push({ origin: { source: "html", index }, key: attachedKey(index) });
    });
  }
  items.sort((left, right) => compareKeys(left.key, right.key));
  if (items.length > MAX_ELEMENTS) throw new ElementLimitError();

  const htmlIds = new Map<number, string>();
  const pdfIds = new Map<number, string>();
  items.forEach((item, ordinal) => (item.origin.source === "html" ? htmlIds : pdfIds).set(item.origin.index, elementIdFor(ordinal)));
  const htmlIdOf = (oldId: string) => {
    const index = htmlIndexById.get(oldId);
    return index === undefined ? undefined : htmlIds.get(index);
  };
  const pdfIndexById = new Map(pdf.elements.map((element, index) => [element.id, index]));
  const pdfIdOf = (oldId: string) => {
    const index = pdfIndexById.get(oldId);
    return index === undefined ? undefined : pdfIds.get(index);
  };
  const pdfCaptionByLabel = new Map<string, string>();
  pdf.elements.forEach((element, index) => {
    const id = pdfIds.get(index);
    if (id && CAPTION_KINDS.has(element.kind) && element.label && !pdfCaptionByLabel.has(element.label)) pdfCaptionByLabel.set(element.label, id);
  });

  /** An HTML caption ID in the new build: the same caption (aligned build) or the doc-v1 caption with its label. */
  const remapCaptionId = (captionId: string | undefined): string | undefined => {
    if (captionId === undefined) return undefined;
    if (!fallback) return htmlIdOf(captionId);
    const index = htmlIndexById.get(captionId);
    const label = index === undefined ? undefined : html.elements[index].label;
    return label === undefined ? undefined : pdfCaptionByLabel.get(label);
  };

  const elements: DocumentElement[] = [];
  const extraRelations: ElementRelation[] = [];
  let pathAfter: string[] = [];
  items.forEach((item, ordinal) => {
    const id = elementIdFor(ordinal);
    let element: DocumentElement;
    if (item.origin.source === "pdf") {
      const source = pdf.elements[item.origin.index];
      const sectionPath = fallback ? source.sectionPath.map(pdfIdOf).filter((value): value is string => value !== undefined) : pathAfter;
      element = { ...source, id, ordinal, sectionPath: [...sectionPath] };
      if (fallback) pathAfter = element.kind === "heading" ? [...element.sectionPath, id] : element.sectionPath;
    } else {
      const source = html.elements[item.origin.index];
      const alignment = alignments[item.origin.index];
      const located = !fallback && isLocated(alignment);
      const sectionPath = fallback ? pathAfter : source.sectionPath.map(htmlIdOf).filter((value): value is string => value !== undefined);
      element = {
        ...source, id, ordinal, sectionPath: [...sectionPath],
        pdfSpans: located ? alignment.pdfSpans : [], boxes: located ? alignment.boxes : [],
        location: located ? { status: alignment.status, confidence: alignment.confidence } : { status: "unlocated", confidence: 0 },
        source: located ? "aligned" : "html",
      };
      if (source.attrs?.type === "table" || source.attrs?.type === "figure") {
        const attrs = { ...source.attrs };
        delete attrs.captionId;
        const captionId = remapCaptionId(source.attrs.captionId);
        if (captionId) {
          attrs.captionId = captionId;
          if (fallback) extraRelations.push({ from: captionId, to: id, kind: "caption_of" });
        }
        element.attrs = attrs;
      }
      if (!fallback) pathAfter = element.kind === "heading" ? [...element.sectionPath, id] : element.sectionPath;
    }
    elements.push(element);
  });

  const seen = new Set<string>();
  const relations: ElementRelation[] = [];
  for (const relation of html.relations) {
    const from = htmlIdOf(relation.from);
    const to = htmlIdOf(relation.to);
    if (from && to && from !== to) relations.push({ from, to, kind: relation.kind });
  }
  relations.push(...extraRelations);
  const unique = relations
    .sort((left, right) => (left.from < right.from ? -1 : left.from > right.from ? 1 : left.kind < right.kind ? -1 : left.kind > right.kind ? 1 : left.to < right.to ? -1 : left.to > right.to ? 1 : 0))
    .filter((relation) => {
      const key = `${relation.from}|${relation.kind}|${relation.to}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

  const counts = { aligned: 0, approximate: 0, unlocated: 0, outOfOrder: 0, equationsByLabel: 0, equationsByText: 0, equationsByGap: 0 };
  for (const alignment of alignments) {
    if (alignment.status === "aligned") counts.aligned += 1;
    else if (alignment.status === "approximate") counts.approximate += 1;
    else counts.unlocated += 1;
    if (alignment.outOfOrder && isLocated(alignment)) counts.outOfOrder += 1;
    if (alignment.method === "equation_label" || alignment.method === "equation_label_text") counts.equationsByLabel += 1;
    if (alignment.method === "equation_text") counts.equationsByText += 1;
    if (alignment.method === "equation_gap") counts.equationsByGap += 1;
  }
  const warnings = [
    ...pdf.warnings.map((warning) => `pdf:${warning}`),
    ...html.warnings.map((warning) => `html:${warning}`),
    ...(fallback ? ["low_text_coverage"] : []),
  ];
  const quality: BuildQuality = {
    pageCount: pages.length,
    warnings,
    stats: {
      elements: elements.length,
      htmlElements: html.elements.length,
      pdfElements: pdf.elements.length,
      pdfOnlyElements: items.filter((item) => item.origin.source === "pdf").length,
      fallback: fallback ? 1 : 0,
      ...counts,
      ...measured.stats,
      streamChars: alignStats.streamChars,
    },
  };
  if (measured.textCoverage !== undefined) quality.textCoverage = measured.textCoverage;
  if (measured.alignedParagraphs !== undefined) quality.alignedParagraphs = measured.alignedParagraphs;
  if (measured.locatedEquations !== undefined) quality.locatedEquations = measured.locatedEquations;
  if (measured.locatedCaptions !== undefined) quality.locatedCaptions = measured.locatedCaptions;
  return { mode: fallback ? "pdf_fallback" : "aligned", elements, relations: unique, quality, alignments };
}

/** The aligner version a v2 build was made with (for T0057 to record next to `builder_version`). */
export const BUILD_V2_ALIGNER_VERSION = ALIGNER_VERSION;
