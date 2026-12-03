/**
 * Shared research-workspace contracts (Milestone 16, T0040; plan §5.6, §7.2–7.6, §8.2–8.7, §10.1, §12.2).
 *
 * Every shape that crosses a boundary (builder → database, server → browser, model → validator, fixture → harness)
 * is defined here once, as a Zod schema with its inferred type. Later tickets import these types and define no
 * duplicates. Schemas validate invariants that a single value can prove; checks that need the database, the page
 * text or the authorized paper set (for example citation verification) belong to the code that has that data.
 *
 * Objects are strict (unknown keys are rejected) except the model output {@link ResearchAnswerSchema}, which strips
 * unknown keys so a harmless extra field from the model does not fail the whole answer.
 */
import { z } from "zod";
import { normForMatch } from "../anchors/normalize.ts";

// ---------------------------------------------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------------------------------------------

type Ctx = z.RefinementCtx;

function fail(ctx: Ctx, path: PropertyKey[], message: string): void {
  ctx.addIssue({ code: "custom", path, message });
}

export const UuidSchema = z.uuid();
export const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/, "Expected a lowercase hex SHA-256.");
/** An arXiv identifier without its version: new style `2401.12345` or old style `hep-th/9901001`. */
export const ArxivIdSchema = z.string().regex(/^(?:\d{4}\.\d{4,5}|[a-z][a-z.-]*(?:\.[A-Z]{2})?\/\d{7})$/, "Expected an arXiv ID without a version.");
export const ArxivVersionSchema = z.int().min(1);
/** 1-based PDF page number. */
export const PageNumberSchema = z.int().min(1);
/** A UTF-16 offset into a page text stream (§7.3). */
export const OffsetSchema = z.int().min(0);
/** Unit interval, for confidences and coverage fractions. */
export const UnitSchema = z.number().min(0).max(1);
/** `pdfjs-<version>/pt-v<N>`, stored with every build and text anchor (§7.3). */
export const ExtractorVersionSchema = z.string().regex(/^pdfjs-\d+\.\d+\.\d+\/pt-v[1-9]\d*$/, "Expected pdfjs-<version>/pt-v<N>.");
/** Element ID: `el_` plus the element's 6-digit reading-order ordinal within one build (§5.6). */
export const ElementIdSchema = z.string().regex(/^el_\d{6}$/, "Expected el_ plus six digits.");

/** The element ID for a reading-order ordinal. Throws a `RangeError` outside 0–999,999. */
export function elementIdFor(ordinal: number): string {
  if (!Number.isInteger(ordinal) || ordinal < 0 || ordinal > 999_999) throw new RangeError(`Invalid element ordinal ${ordinal}.`);
  return `el_${String(ordinal).padStart(6, "0")}`;
}

/** `[x0, y0, x1, y1]` in PDF user space (U, §7.2) with `x0 <= x1` and `y0 <= y1`. Never pixels. */
export const URectSchema = z
  .tuple([z.number(), z.number(), z.number(), z.number()])
  .refine(([x0, y0, x1, y1]) => x0 <= x1 && y0 <= y1, "Expected x0 <= x1 and y0 <= y1.");
export type URect = z.infer<typeof URectSchema>;

/** A U-space rect with positive width and height (view boxes and region anchors). */
export const NonEmptyURectSchema = z
  .tuple([z.number(), z.number(), z.number(), z.number()])
  .refine(([x0, y0, x1, y1]) => x0 < x1 && y0 < y1, "Expected x0 < x1 and y0 < y1.");

export const RotationSchema = z.literal([0, 90, 180, 270]);

/** A half-open `[start, end)` range of page text on one page; never empty. */
const pageSpanShape = { page: PageNumberSchema, start: OffsetSchema, end: OffsetSchema };
export const PageSpanSchema = z.strictObject(pageSpanShape).refine((span) => span.start < span.end, "Expected start < end.");
export type PageSpan = z.infer<typeof PageSpanSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Papers (§5.2, §10.1)
// ---------------------------------------------------------------------------------------------------------------

/** A parsed arXiv reference. `version` is absent when the user asked for the latest version (§5.2). */
export const ArxivRefSchema = z.strictObject({ arxivId: ArxivIdSchema, version: ArxivVersionSchema.optional() });
export type ArxivRef = z.infer<typeof ArxivRefSchema>;

/** An exact arXiv version, used where a database ID would not be stable (benchmark fixtures). */
export const VersionedArxivRefSchema = z.strictObject({ arxivId: ArxivIdSchema, version: ArxivVersionSchema });
export type VersionedArxivRef = z.infer<typeof VersionedArxivRefSchema>;

export const PaperVersionStatusSchema = z.enum(["pending", "ready", "failed", "unavailable"]);

/**
 * A paper version as routes return it (§10.1). Invariant: `askable` implies `readable` (§10.2: readable = PDF
 * stored; askable = an active index version is set).
 */
export const PaperVersionSummarySchema = z
  .strictObject({
    id: UuidSchema,
    arxivId: ArxivIdSchema,
    version: ArxivVersionSchema,
    title: z.string().min(1),
    status: PaperVersionStatusSchema,
    readable: z.boolean(),
    askable: z.boolean(),
  })
  .refine((paper) => paper.readable || !paper.askable, { message: "askable requires readable.", path: ["askable"] });
export type PaperVersionSummary = z.infer<typeof PaperVersionSummarySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Canonical document (§5.6, §9.1)
// ---------------------------------------------------------------------------------------------------------------

export const ElementKindSchema = z.enum([
  "title", "author_block", "abstract", "heading", "paragraph", "list_item", "equation", "figure", "figure_caption",
  "table", "table_caption", "footnote", "reference_entry", "theorem_like", "algorithm", "other",
]);
export type ElementKind = z.infer<typeof ElementKindSchema>;

export const LocationStatusSchema = z.enum(["exact", "aligned", "approximate", "unlocated"]);
export type LocationStatus = z.infer<typeof LocationStatusSchema>;

export const ElementRelationKindSchema = z.enum(["child_of", "refers_to", "caption_of", "defines_symbol", "cites"]);

/**
 * Build quality (§5.6 quality gate). Every fraction is in [0, 1]. The alignment fractions are absent for a
 * PDF-only build (Phase 1), which has nothing to align. `textCoverage < 0.85` makes the build fall back to PDF
 * paragraphs.
 */
export const BuildQualitySchema = z.strictObject({
  pageCount: z.int().min(1),
  textCoverage: UnitSchema.optional(),
  alignedParagraphs: UnitSchema.optional(),
  locatedEquations: UnitSchema.optional(),
  locatedCaptions: UnitSchema.optional(),
  warnings: z.array(z.string().min(1)),
  /** Builder counts, for example `{ elements, headings, equations, twoColumnPages }` (T0046). */
  stats: z.record(z.string().regex(/^[a-zA-Z]+$/), z.int().min(0)).optional(),
});
export type BuildQuality = z.infer<typeof BuildQualitySchema>;

/**
 * `attrs` variants. Each carries `type` (the discriminator) and `schemaVersion`, so a later version can add fields
 * without breaking stored rows (T0040 card risk). Each `type` belongs to exactly one element kind; see
 * {@link ATTRS_KIND}.
 */
export const TableCellSchema = z.strictObject({
  text: z.string(),
  latex: z.string().min(1).optional(),
  header: z.boolean(),
  rowSpan: z.int().min(1),
  colSpan: z.int().min(1),
});
export const TableAttrsSchema = z.strictObject({
  type: z.literal("table"),
  schemaVersion: z.literal(1),
  rows: z.array(z.array(TableCellSchema).min(1)).min(1),
  captionId: ElementIdSchema.optional(),
});
export const FigureAttrsSchema = z.strictObject({
  type: z.literal("figure"),
  schemaVersion: z.literal(1),
  captionId: ElementIdSchema.optional(),
});
export const ReferenceAttrsSchema = z.strictObject({
  type: z.literal("reference"),
  schemaVersion: z.literal(1),
  /** The citation key or LaTeXML bibitem id, used only for links (T0039 contract change 5). */
  bibKey: z.string().min(1).optional(),
});
export const ListAttrsSchema = z.strictObject({
  type: z.literal("list"),
  schemaVersion: z.literal(1),
  depth: z.int().min(0).max(9),
  ordered: z.boolean(),
  marker: z.string().min(1).max(12).optional(),
});
export const ElementAttrsSchema = z.discriminatedUnion("type", [TableAttrsSchema, FigureAttrsSchema, ReferenceAttrsSchema, ListAttrsSchema]);
export type TableAttrs = z.infer<typeof TableAttrsSchema>;
export type FigureAttrs = z.infer<typeof FigureAttrsSchema>;
export type ReferenceAttrs = z.infer<typeof ReferenceAttrsSchema>;
export type ListAttrs = z.infer<typeof ListAttrsSchema>;
export type ElementAttrs = z.infer<typeof ElementAttrsSchema>;

/** The element kind each `attrs.type` is allowed on. */
export const ATTRS_KIND: Record<ElementAttrs["type"], ElementKind> = {
  table: "table",
  figure: "figure",
  reference: "reference_entry",
  list: "list_item",
};

/** `[startOffset, endOffset, x0, y0, x1, y1]`: one text line's offsets and its U-space box (§7.3). */
export const LineBoxSchema = z
  .tuple([OffsetSchema, OffsetSchema, z.number(), z.number(), z.number(), z.number()])
  .refine(([start, end, x0, y0, x1, y1]) => start < end && x0 <= x1 && y0 <= y1, "Expected start < end, x0 <= x1 and y0 <= y1.");
export type LineBox = z.infer<typeof LineBoxSchema>;

export const DocumentPageSchema = z.strictObject({
  page: PageNumberSchema,
  /** pdf.js `page.view` in U. */
  viewBox: NonEmptyURectSchema,
  /** The page's own `/Rotate`; the viewer adds its rotation to this (see `anchors/coords.ts`). */
  rotation: RotationSchema,
  /** The page text stream (§7.3); every offset in this document indexes into it. */
  text: z.string(),
  lineBoxes: z.array(LineBoxSchema),
});
export type DocumentPage = z.infer<typeof DocumentPageSchema>;

export const ElementBoxSchema = z
  .strictObject({ page: PageNumberSchema, x0: z.number(), y0: z.number(), x1: z.number(), y1: z.number() })
  .refine((box) => box.x0 <= box.x1 && box.y0 <= box.y1, "Expected x0 <= x1 and y0 <= y1.");

export const DocumentElementSchema = z.strictObject({
  id: ElementIdSchema,
  ordinal: z.int().min(0).max(999_999),
  kind: ElementKindSchema,
  /** IDs of the enclosing heading elements, outermost first (§9.1 `section_path`). */
  sectionPath: z.array(ElementIdSchema),
  text: z.string(),
  latex: z.string().min(1).optional(),
  /** `(3)`, `Table 2`, `Figure 1`, `Theorem 1`. */
  label: z.string().min(1).optional(),
  /** LaTeXML id, for example `S3.E2`. */
  htmlRef: z.string().min(1).optional(),
  /** Offsets into page text: the parser-independent identity across builds. */
  pdfSpans: z.array(PageSpanSchema),
  boxes: z.array(ElementBoxSchema),
  location: z.strictObject({ status: LocationStatusSchema, confidence: UnitSchema }),
  source: z.enum(["pdf", "html", "aligned"]),
  attrs: ElementAttrsSchema.optional(),
});
export type DocumentElement = z.infer<typeof DocumentElementSchema>;

export const ElementRelationSchema = z.strictObject({ from: ElementIdSchema, to: ElementIdSchema, kind: ElementRelationKindSchema });
export type ElementRelation = z.infer<typeof ElementRelationSchema>;

const CanonicalDocumentObject = z.strictObject({
  build: z.strictObject({
    id: UuidSchema,
    paperVersionId: UuidSchema,
    /** For example `doc-v1`. */
    builderVersion: z.string().min(1),
    extractorVersion: ExtractorVersionSchema,
    pdfSha256: Sha256Schema,
    htmlSha256: Sha256Schema.optional(),
    quality: BuildQualitySchema,
  }),
  metadata: z.strictObject({
    arxivId: ArxivIdSchema,
    version: ArxivVersionSchema,
    title: z.string().min(1),
    authors: z.array(z.string().min(1)),
    licenseUrl: z.url().optional(),
  }),
  pages: z.array(DocumentPageSchema).min(1),
  elements: z.array(DocumentElementSchema),
  relations: z.array(ElementRelationSchema),
});

function checkPages(pages: DocumentPage[], ctx: Ctx): void {
  pages.forEach((page, index) => {
    if (page.page !== index + 1) fail(ctx, ["pages", index, "page"], `Expected page ${index + 1}; pages are numbered 1..n in order.`);
    page.lineBoxes.forEach(([, end], lineIndex) => {
      if (end > page.text.length) fail(ctx, ["pages", index, "lineBoxes", lineIndex], "Line box ends past the page text.");
    });
  });
}

function checkElementLocation(element: DocumentElement, index: number, pages: DocumentPage[], ctx: Ctx): void {
  element.pdfSpans.forEach((span, spanIndex) => {
    const page = pages[span.page - 1];
    if (!page || span.end > page.text.length) fail(ctx, ["elements", index, "pdfSpans", spanIndex], "Span is outside its page text.");
  });
  element.boxes.forEach((box, boxIndex) => {
    if (!pages[box.page - 1]) fail(ctx, ["elements", index, "boxes", boxIndex, "page"], "Box is on a page that does not exist.");
  });
  const located = element.pdfSpans.length > 0 || element.boxes.length > 0;
  if (element.location.status === "unlocated" && located) fail(ctx, ["elements", index, "location"], "An unlocated element has no spans or boxes.");
  if (element.location.status !== "unlocated" && !located) fail(ctx, ["elements", index, "location"], "A located element needs a span or a box.");
}

function checkElementReferences(element: DocumentElement, index: number, byId: Map<string, DocumentElement>, ctx: Ctx): void {
  element.sectionPath.forEach((id, pathIndex) => {
    if (byId.get(id)?.kind !== "heading") fail(ctx, ["elements", index, "sectionPath", pathIndex], "sectionPath must list heading element IDs.");
  });
  if (element.attrs && ATTRS_KIND[element.attrs.type] !== element.kind) {
    fail(ctx, ["elements", index, "attrs", "type"], `attrs.type "${element.attrs.type}" is not allowed on kind "${element.kind}".`);
  }
  const captionId = element.attrs?.type === "table" || element.attrs?.type === "figure" ? element.attrs.captionId : undefined;
  if (captionId && !byId.has(captionId)) fail(ctx, ["elements", index, "attrs", "captionId"], "captionId must be an element of this build.");
}

function checkElements(document: { pages: DocumentPage[]; elements: DocumentElement[] }, ctx: Ctx): Map<string, DocumentElement> {
  const byId = new Map<string, DocumentElement>();
  document.elements.forEach((element, index) => {
    if (element.id !== elementIdFor(element.ordinal)) fail(ctx, ["elements", index, "id"], "id must encode the ordinal.");
    const previous = document.elements[index - 1];
    if (previous && element.ordinal <= previous.ordinal) fail(ctx, ["elements", index, "ordinal"], "Elements are listed in increasing reading order.");
    if (byId.has(element.id)) fail(ctx, ["elements", index, "id"], "Duplicate element id.");
    byId.set(element.id, element);
    checkElementLocation(element, index, document.pages, ctx);
  });
  document.elements.forEach((element, index) => checkElementReferences(element, index, byId, ctx));
  return byId;
}

function checkRelations(relations: ElementRelation[], byId: Map<string, DocumentElement>, ctx: Ctx): void {
  const seen = new Set<string>();
  relations.forEach((relation, index) => {
    if (!byId.has(relation.from) || !byId.has(relation.to)) fail(ctx, ["relations", index], "Relations connect elements of this build.");
    if (relation.from === relation.to) fail(ctx, ["relations", index], "An element does not relate to itself.");
    const key = `${relation.from}|${relation.kind}|${relation.to}`;
    if (seen.has(key)) fail(ctx, ["relations", index], "Duplicate relation.");
    seen.add(key);
  });
}

/**
 * One immutable document build (§5.6). Invariants checked here:
 * - pages are numbered 1..n in order, and every line box, span and box lies on an existing page and inside its text;
 * - element IDs are unique and encode their ordinal (`el_000123`), and elements appear in increasing reading order;
 * - an `unlocated` element has no spans or boxes, and any other status has at least one;
 * - `sectionPath` lists heading element IDs; `attrs.type` matches the element kind; caption IDs and relation ends
 *   are elements of this build; relations are unique and never self-referencing.
 *
 * Element IDs are stable only within a build; across builds, continuity comes from `pdfSpans`.
 */
export const CanonicalDocumentSchema = CanonicalDocumentObject.superRefine((document, ctx) => {
  checkPages(document.pages, ctx);
  const byId = checkElements(document, ctx);
  checkRelations(document.relations, byId, ctx);
});
export type CanonicalDocument = z.infer<typeof CanonicalDocumentSchema>;

/**
 * The pages, elements and relations of a build without its identity and metadata, with the same invariants as
 * {@link CanonicalDocumentSchema}. A builder validates this before storing a build, whose ID the database assigns.
 */
export const DocumentContentSchema = z
  .strictObject({ pages: z.array(DocumentPageSchema).min(1), elements: z.array(DocumentElementSchema), relations: z.array(ElementRelationSchema) })
  .superRefine((content, ctx) => {
    checkPages(content.pages, ctx);
    const byId = checkElements(content, ctx);
    checkRelations(content.relations, byId, ctx);
  });
export type DocumentContent = z.infer<typeof DocumentContentSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Anchors (§7.4, §7.6)
// ---------------------------------------------------------------------------------------------------------------

export const MAX_ANCHOR_EXACT_CHARS = 4000;
export const ANCHOR_CONTEXT_CHARS = 32;

/** Prefix or suffix context: at most 32 characters, already in `normForMatch` form. */
const AnchorContextSchema = z
  .string()
  .max(ANCHOR_CONTEXT_CHARS)
  .refine((value) => value === normForMatch(value), "Context must already be normalized with normForMatch.");

export const TextSegmentSchema = z.strictObject({
  ...pageSpanShape,
  /** U-space rects of the selected text on this page. */
  quads: z.array(URectSchema).min(1),
});
export type TextSegment = z.infer<typeof TextSegmentSchema>;

const pdfTextAnchorShape = {
  type: z.literal("pdf_text"),
  schemaVersion: z.literal(1),
  paperVersionId: UuidSchema,
  pdfSha256: Sha256Schema,
  extractorVersion: ExtractorVersionSchema,
  /** One segment per page; several on one page only when a selection crosses columns out of stream order. */
  segments: z.array(TextSegmentSchema).min(1),
  /** The raw selected text, concatenated over segments. Used for recovery only; offsets are primary. */
  exact: z.string().min(1).max(MAX_ANCHOR_EXACT_CHARS),
  prefix: AnchorContextSchema,
  suffix: AnchorContextSchema,
};

const pdfRegionAnchorShape = {
  type: z.literal("pdf_region"),
  schemaVersion: z.literal(1),
  paperVersionId: UuidSchema,
  pdfSha256: Sha256Schema,
  page: PageNumberSchema,
  /** U space, with positive width and height. */
  rect: NonEmptyURectSchema,
  intent: z.enum(["equation", "figure", "table", "other"]),
};

const PdfTextAnchorObject = z.strictObject(pdfTextAnchorShape);

function checkSegments(segments: TextSegment[], ctx: Ctx): void {
  segments.forEach((segment, index) => {
    if (segment.start >= segment.end) fail(ctx, ["segments", index], "Expected start < end.");
    const overlaps = segments.some((other, otherIndex) => otherIndex < index && other.page === segment.page && other.start < segment.end && segment.start < other.end);
    if (overlaps) fail(ctx, ["segments", index], "Segments on one page must not overlap.");
  });
}

/**
 * A text selection or citation location (§7.4). Offsets index the page text stream of the build that has this
 * `pdfSha256` and `extractorVersion`; quads are U-space rects. Stored anchors never contain pixels.
 * Invariants: every segment is non-empty, and segments on one page do not overlap.
 */
export const PdfTextAnchorSchema = PdfTextAnchorObject.superRefine((anchor, ctx) => checkSegments(anchor.segments, ctx));
export type PdfTextAnchor = z.infer<typeof PdfTextAnchorSchema>;

/** A region selection, for example an equation box (§7.4, §7.5). */
export const PdfRegionAnchorSchema = z.strictObject(pdfRegionAnchorShape);
export type PdfRegionAnchor = z.infer<typeof PdfRegionAnchorSchema>;

/** A user selection: either kind of anchor. */
export const PdfAnchorSchema = z.discriminatedUnion("type", [PdfTextAnchorSchema, PdfRegionAnchorSchema]);
export type PdfAnchor = z.infer<typeof PdfAnchorSchema>;

export const AnchorStatusSchema = z.enum(["resolved", "recovered", "needs_review", "orphaned"]);
export type AnchorStatus = z.infer<typeof AnchorStatusSchema>;

const resolutionShape = {
  status: AnchorStatusSchema,
  confidence: UnitSchema,
  buildId: UuidSchema,
  /** Derived by span or region overlap with the current build; re-derivable per build. */
  elementIds: z.array(ElementIdSchema),
};

type Resolution = { status: AnchorStatus; confidence: number; elementIds: string[] };

function checkResolution(resolution: Resolution, ctx: Ctx): void {
  if (resolution.status === "resolved" && resolution.confidence !== 1) fail(ctx, ["confidence"], "A resolved anchor has confidence 1.");
  if (resolution.status === "recovered" && resolution.confidence < 0.9) fail(ctx, ["confidence"], "A recovered anchor has confidence >= 0.9.");
  if (resolution.status === "orphaned" && resolution.elementIds.length > 0) fail(ctx, ["elementIds"], "An orphaned anchor maps to no elements.");
}

/**
 * An anchor resolved against one build (§7.6). Invariants: `resolved` means an exact offset match (confidence 1);
 * `recovered` needs confidence >= 0.9; `orphaned` maps to no elements. `needs_review` and `orphaned` anchors are
 * never drawn and never used as retrieval context.
 */
export const ResolvedAnchorSchema = z.discriminatedUnion("type", [
  PdfTextAnchorObject.extend(resolutionShape).superRefine((anchor, ctx) => {
    checkSegments(anchor.segments, ctx);
    checkResolution(anchor, ctx);
  }),
  z.strictObject({ ...pdfRegionAnchorShape, ...resolutionShape }).superRefine((anchor, ctx) => checkResolution(anchor, ctx)),
]);
export type ResolvedAnchor = z.infer<typeof ResolvedAnchorSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Evidence (§8.2)
// ---------------------------------------------------------------------------------------------------------------

/** `S0` the selection, `E1`, `E2`, … paper evidence, `U1`, `U2`, … user notes. */
export const EvidenceIdSchema = z.string().regex(/^(?:S0|E[1-9]\d*|U[1-9]\d*)$/, "Expected S0, E<n> or U<n>.");
export const EvidenceKindSchema = z.enum(["selection", "paper_text", "equation", "table", "figure_caption", "user_note"]);
export const RetrievalSourceSchema = z.enum(["dense", "fts", "structural", "selection", "neighbor"]);

const EvidenceItemObject = z.strictObject({
  id: EvidenceIdSchema,
  kind: EvidenceKindSchema,
  origin: z.enum(["paper", "user"]),
  paperVersionId: UuidSchema,
  buildId: UuidSchema.optional(),
  /** Provenance; empty only for user notes. */
  elementIds: z.array(ElementIdSchema),
  /** Human-readable heading titles, outermost first, for example `["3 Model", "3.2 Attention"]`. */
  sectionPath: z.array(z.string().min(1)),
  pages: z.array(PageNumberSchema),
  /** `Eq. (3)`, `Table 2`. */
  label: z.string().min(1).optional(),
  /** Exactly what the model sees. */
  text: z.string().min(1),
  /** Equations carry their LaTeX verbatim, never cleaned by a model. */
  latex: z.string().min(1).optional(),
  retrieval: z.strictObject({ sources: z.array(RetrievalSourceSchema), fusedRank: z.int().min(1).optional() }),
});

function checkEvidenceItem(item: z.infer<typeof EvidenceItemObject>, ctx: Ctx): void {
  const isSelection = item.id === "S0";
  const isNote = item.id.startsWith("U");
  if (isSelection !== (item.kind === "selection")) fail(ctx, ["kind"], "Only S0 has kind selection, and S0 always does.");
  if (isNote !== (item.kind === "user_note")) fail(ctx, ["kind"], "U ids are exactly the user notes.");
  if (isNote !== (item.origin === "user")) fail(ctx, ["origin"], "User notes, and only user notes, have origin user.");
  if (isNote && item.elementIds.length > 0) fail(ctx, ["elementIds"], "A user note has no element provenance.");
  if (!isNote && item.elementIds.length === 0) fail(ctx, ["elementIds"], "Paper evidence needs element provenance.");
  if (!isNote && !item.buildId) fail(ctx, ["buildId"], "Paper evidence names its build.");
  if (!isNote && item.pages.length === 0) fail(ctx, ["pages"], "Paper evidence names its pages.");
}

/**
 * One numbered piece of evidence. Invariants: `S0` ⇔ kind `selection`; `U<n>` ⇔ kind `user_note` ⇔ origin `user`;
 * paper evidence (everything else) has a `buildId`, at least one element ID and at least one page; user notes have
 * no element IDs.
 */
export const EvidenceItemSchema = EvidenceItemObject.superRefine(checkEvidenceItem);
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;

/**
 * The assembled evidence for one question (§8.2). Invariants: IDs are unique, and `S0`, when present, comes first
 * (selection first, never dropped by the budget).
 */
export const EvidencePackSchema = z
  .strictObject({
    items: z.array(EvidenceItemSchema).min(1),
    tokenEstimate: z.int().min(0),
    truncated: z.boolean(),
    indexVersionIds: z.array(UuidSchema),
  })
  .superRefine((pack, ctx) => {
    const ids = new Set<string>();
    pack.items.forEach((item, index) => {
      if (ids.has(item.id)) fail(ctx, ["items", index, "id"], "Duplicate evidence id.");
      ids.add(item.id);
      if (item.id === "S0" && index !== 0) fail(ctx, ["items", index, "id"], "S0 comes first.");
    });
  });
export type EvidencePack = z.infer<typeof EvidencePackSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Model answer (§8.4) — the generation schema
// ---------------------------------------------------------------------------------------------------------------

export const MAX_ANSWER_BLOCKS = 12;
export const MAX_ANSWER_BLOCK_CHARS = 1200;
export const CITATION_QUOTE_MIN_CHARS = 12;
export const CITATION_QUOTE_MAX_CHARS = 400;

export const AnswerOutcomeSchema = z.enum(["answered", "partial", "insufficient_evidence"]);
export type AnswerOutcome = z.infer<typeof AnswerOutcomeSchema>;

/**
 * A citation as the model writes it. Deliberately loose: the citation pipeline (§8.5) checks each citation on its
 * own with {@link CitationShapeSchema} and rejects only that citation, instead of failing the whole answer.
 */
export const GeneratedCitationSchema = z.object({ evidenceId: z.string(), quote: z.string() });
export type GeneratedCitation = z.infer<typeof GeneratedCitationSchema>;

/** §8.5 step 1: a citation's shape (known id form, quote of 12–400 characters). Else `rejected:malformed`. */
export const CitationShapeSchema = z.strictObject({
  evidenceId: EvidenceIdSchema,
  quote: z.string().min(CITATION_QUOTE_MIN_CHARS).max(CITATION_QUOTE_MAX_CHARS),
});

const BlockTextSchema = z.string().min(1).max(MAX_ANSWER_BLOCK_CHARS);

/**
 * The blocks use `z.union` rather than `z.discriminatedUnion` so that `z.toJSONSchema` emits `anyOf`, which the
 * Gemini `responseJsonSchema` subset supports. Parsing behaves the same.
 */
export const AnswerBlockSchema = z.union([
  /** A claim about the paper; at least one citation. */
  z.object({ type: z.literal("paper_claim"), text: BlockTextSchema, citations: z.array(GeneratedCitationSchema).min(1) }),
  /** The model's reading of the evidence; may cite. */
  z.object({ type: z.literal("interpretation"), text: BlockTextSchema, citations: z.array(GeneratedCitationSchema) }),
  /** General knowledge; never cites. */
  z.object({ type: z.literal("background"), text: BlockTextSchema }),
  /** Refers to the user's own notes; `noteIds` must be `U` ids, checked by the pipeline. */
  z.object({ type: z.literal("user_note_ref"), text: BlockTextSchema, noteIds: z.array(z.string()).min(1) }),
  z.object({ type: z.literal("uncertainty"), text: BlockTextSchema }),
]);
export type AnswerBlock = z.infer<typeof AnswerBlockSchema>;

/** The model's structured answer (§8.4): 1–12 blocks of at most 1,200 characters each. */
export const ResearchAnswerSchema = z.object({
  outcome: AnswerOutcomeSchema,
  blocks: z.array(AnswerBlockSchema).min(1).max(MAX_ANSWER_BLOCKS),
  /** What the paper does not say. */
  notAddressed: z.string().min(1).max(MAX_ANSWER_BLOCK_CHARS).optional(),
});
export type ResearchAnswer = z.infer<typeof ResearchAnswerSchema>;

/** JSON Schema for Gemini `responseJsonSchema` (the same pattern as the existing `*_OUTPUT_SCHEMA` exports). */
export const RESEARCH_ANSWER_JSON_SCHEMA = z.toJSONSchema(ResearchAnswerSchema);

// ---------------------------------------------------------------------------------------------------------------
// Citations and the delivered answer (§8.5, §9.3, §10.1)
// ---------------------------------------------------------------------------------------------------------------

export const CitationStatusSchema = z.enum(["verified", "element_only", "unlocated", "rejected"]);
export const CitationRejectionSchema = z.enum(["malformed", "unknown_id", "unauthorized", "quote_not_found"]);

const CitationResultObject = z.strictObject({
  /** As generated; may be malformed when `status` is `rejected`. */
  evidenceId: z.string(),
  quote: z.string(),
  status: CitationStatusSchema,
  /** Present exactly when `status` is `rejected`. */
  reason: CitationRejectionSchema.optional(),
  paperVersionId: UuidSchema.optional(),
  buildId: UuidSchema.optional(),
  elementIds: z.array(ElementIdSchema),
  /** The first page of `anchor`, for the citation chip. */
  page: PageNumberSchema.optional(),
  /** Navigation target; present exactly when `status` is `verified`. */
  anchor: PdfTextAnchorSchema.optional(),
});

function checkCitationResult(citation: z.infer<typeof CitationResultObject>, ctx: Ctx): void {
  const rejected = citation.status === "rejected";
  if (rejected !== (citation.reason !== undefined)) fail(ctx, ["reason"], "A reason is given exactly for rejected citations.");
  if (rejected) return;
  if (!CitationShapeSchema.safeParse({ evidenceId: citation.evidenceId, quote: citation.quote }).success) fail(ctx, ["quote"], "An accepted citation has a well-formed id and quote.");
  if (!citation.paperVersionId) fail(ctx, ["paperVersionId"], "An accepted citation names its paper version.");
  const verified = citation.status === "verified";
  if (verified !== (citation.anchor !== undefined)) fail(ctx, ["anchor"], "An anchor is given exactly for verified citations.");
  if (verified && citation.page !== citation.anchor?.segments[0].page) fail(ctx, ["page"], "page is the anchor's first page.");
  if (citation.anchor && citation.anchor.paperVersionId !== citation.paperVersionId) fail(ctx, ["anchor", "paperVersionId"], "The anchor is in the cited paper version.");
  if (citation.status === "element_only" && citation.elementIds.length === 0) fail(ctx, ["elementIds"], "An element_only citation names its elements.");
}

/**
 * One citation after the §8.5 pipeline. `verified`: located to page text with an anchor; `element_only`: matched
 * an element but not page offsets; `unlocated`: from the paper, location not found; `rejected`: failed steps 1–4
 * with `reason`, kept for diagnostics and never shown as support.
 */
export const CitationResultSchema = CitationResultObject.superRefine(checkCitationResult);
export type CitationResult = z.infer<typeof CitationResultSchema>;

const supportFlag = z.boolean().optional();

/** A delivered block: the generated block with checked citations and the deterministic support flags (§8.5 step 6). */
export const VerifiedAnswerBlockSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("paper_claim"),
    text: BlockTextSchema,
    citations: z.array(CitationResultSchema).refine((citations) => citations.some((citation) => citation.status !== "rejected"), "A delivered paper_claim keeps at least one accepted citation; otherwise it is downgraded."),
    /** A number or LaTeX fragment in the text was not found in the cited evidence. */
    supportUnverified: supportFlag,
  }),
  z.strictObject({
    type: z.literal("interpretation"),
    text: BlockTextSchema,
    citations: z.array(CitationResultSchema),
    supportUnverified: supportFlag,
    /** Generated as a paper_claim and downgraded because no citation survived: "not verified against the paper". */
    downgraded: supportFlag,
  }),
  z.strictObject({ type: z.literal("background"), text: BlockTextSchema }),
  z.strictObject({ type: z.literal("user_note_ref"), text: BlockTextSchema, noteIds: z.array(z.string().regex(/^U[1-9]\d*$/)).min(1) }),
  z.strictObject({ type: z.literal("uncertainty"), text: BlockTextSchema }),
]);
export type VerifiedAnswerBlock = z.infer<typeof VerifiedAnswerBlockSchema>;

/** The answer the server delivers in `complete{message}` and stores in `messages.answer` (§8.7, §9.3, §10.1). */
export const AnswerMessageSchema = z.strictObject({
  id: UuidSchema,
  outcome: AnswerOutcomeSchema,
  blocks: z.array(VerifiedAnswerBlockSchema).min(1).max(MAX_ANSWER_BLOCKS),
  notAddressed: z.string().min(1).max(MAX_ANSWER_BLOCK_CHARS).optional(),
});
export type AnswerMessage = z.infer<typeof AnswerMessageSchema>;

// ---------------------------------------------------------------------------------------------------------------
// API errors and ingestion status (§5.4, §9.2, §9.6, §10.1)
// ---------------------------------------------------------------------------------------------------------------

/** The repository's existing route error shape: `{ code: "UPPER_SNAKE", error: "<safe message>", retryAfterSeconds? }`. */
const apiErrorShape = {
  code: z.string().regex(/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/, "Expected an UPPER_SNAKE code."),
  error: z.string().min(1).max(500),
  retryAfterSeconds: z.int().min(0).optional(),
};
export const ApiErrorSchema = z.strictObject(apiErrorShape);
export type ApiError = z.infer<typeof ApiErrorSchema>;

export const IngestionJobStatusSchema = z.enum(["queued", "running", "succeeded", "failed", "dead"]);
export const IngestionStepSchema = z.enum([
  "resolve", "download_pdf", "download_html", "store", "build_pdf", "build_html", "align", "chunk", "embed", "validate", "publish",
]);
export type IngestionJobStatus = z.infer<typeof IngestionJobStatusSchema>;
export type IngestionStep = z.infer<typeof IngestionStepSchema>;

/**
 * `GET /api/research/ingestions/{id}` (§10.1). Progress counters fill in as steps run. Invariants: `askable` implies
 * `readable`, which implies a resolved `paperVersionId`; `error` is present exactly when the job is `failed` or `dead`.
 */
export const IngestionStatusSchema = z
  .strictObject({
    id: UuidSchema,
    status: IngestionJobStatusSchema,
    step: IngestionStepSchema,
    progress: z.strictObject({
      pdfStored: z.boolean().optional(),
      pages: z.int().min(0).optional(),
      elements: z.int().min(0).optional(),
      chunks: z.int().min(0).optional(),
      embedded: z.int().min(0).optional(),
      total: z.int().min(0).optional(),
    }),
    paperVersionId: UuidSchema.nullable(),
    readable: z.boolean(),
    askable: z.boolean(),
    error: ApiErrorSchema.nullable(),
    /** When the job was created, so the workspace can show how long processing has taken (T0133). */
    startedAt: z.iso.datetime({ offset: true }).optional(),
  })
  .superRefine((job, ctx) => {
    if (job.askable && !job.readable) fail(ctx, ["askable"], "askable requires readable.");
    if (job.readable && !job.paperVersionId) fail(ctx, ["readable"], "readable requires a resolved paper version.");
    const failed = job.status === "failed" || job.status === "dead";
    if (failed !== (job.error !== null)) fail(ctx, ["error"], "error is present exactly for failed or dead jobs.");
  });
export type IngestionStatus = z.infer<typeof IngestionStatusSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Paper submission and library routes (T0044; §5.2, §10, §10.1)
// ---------------------------------------------------------------------------------------------------------------

/** `POST /api/research/papers`: an arXiv URL (abs, pdf, html; arxiv.org or export.arxiv.org) or bare ID. */
export const PaperSubmitRequestSchema = z.strictObject({ input: z.string().trim().min(1).max(500) });
export type PaperSubmitRequest = z.infer<typeof PaperSubmitRequestSchema>;

/** A job as a submitter sees it; status and progress come from `GET /api/research/ingestions/{id}`. */
export const IngestionJobRefSchema = z.strictObject({ id: UuidSchema, status: IngestionJobStatusSchema, step: IngestionStepSchema });
export type IngestionJobRef = z.infer<typeof IngestionJobRefSchema>;

/**
 * The submit response (§10.1): 200 with no job when the version is already processed (or is final, such as a
 * withdrawn version), 202 with the job otherwise. `paperVersion` is null until the version is resolved.
 */
export const PaperSubmissionSchema = z
  .strictObject({
    paperVersion: PaperVersionSummarySchema.nullable(),
    paper: z.strictObject({ arxivId: ArxivIdSchema }),
    job: IngestionJobRefSchema.nullable(),
  })
  .refine((value) => value.paperVersion !== null || value.job !== null, { message: "An unresolved submission has a job.", path: ["job"] })
  .refine((value) => value.paperVersion === null || value.paperVersion.arxivId === value.paper.arxivId, { message: "The version belongs to the paper.", path: ["paperVersion"] });
export type PaperSubmission = z.infer<typeof PaperSubmissionSchema>;

/** `GET /api/research/papers/{pvId}`: one version in the caller's library, with its CC0 arXiv metadata. */
export const PaperVersionDetailSchema = z.strictObject({
  paperVersion: PaperVersionSummarySchema,
  authors: z.array(z.string().min(1)),
  abstract: z.string(),
  categories: z.array(z.string().min(1)),
  /** The license of this exact version as arXiv shows it; null when none was recognized (treat as most restrictive). */
  licenseUrl: z.string().nullable(),
  submittedAt: z.string().nullable(),
  /** The highest version this app has seen; a higher number than `paperVersion.version` means a newer version exists. */
  latestKnownVersion: ArxivVersionSchema.nullable(),
  newerVersionAvailable: z.boolean(),
  /** The caller's active ingestion job for this version, if any. */
  job: IngestionJobRefSchema.nullable(),
});
export type PaperVersionDetail = z.infer<typeof PaperVersionDetailSchema>;

/** `GET /api/research/papers?cursor=`: one newest-first page of the caller's library. */
export const LibraryPageResponseSchema = z.strictObject({
  items: z.array(z.strictObject({
    paperVersion: PaperVersionSummarySchema,
    addedAt: z.string().min(1),
    lastOpenedAt: z.string().min(1).nullable(),
  })),
  nextCursor: z.string().min(1).nullable(),
});
export type LibraryPageResponse = z.infer<typeof LibraryPageResponseSchema>;

// ---------------------------------------------------------------------------------------------------------------
// PDF delivery (T0045; §5.3, §10.1, G1)
// ---------------------------------------------------------------------------------------------------------------

/**
 * A version's license as delivery sees it. `unknown` means arXiv showed no recognized license (`license_url` is
 * null); `arxiv` is any arXiv-issued license (for example the default non-exclusive license); `other` is any other
 * recognized license, such as CC BY-ND or a ported CC license. Only the CC kinds and `cc0` allow stored delivery (G1).
 */
export const LicenseKindSchema = z.enum(["cc-by", "cc-by-sa", "cc-by-nc", "cc-by-nc-sa", "cc-by-nc-nd", "cc0", "arxiv", "other", "unknown"]);
export type LicenseKind = z.infer<typeof LicenseKindSchema>;

/**
 * `GET /api/research/papers/{pvId}/pdf` (§5.3, §10.1, G1). `stored`: a short-lived signed URL for the private stored
 * copy, only for CC BY / BY-SA / BY-NC* / CC0 versions. `arxiv`: the canonical `https://arxiv.org/pdf/<id>vN`. In both
 * modes the viewer hashes the bytes it loads and compares them with `sha256`, the processed copy (§5.3). The viewer
 * shows `license` and `attribution` with the PDF.
 */
export const PaperPdfDeliverySchema = z
  .strictObject({
    delivery: z.enum(["stored", "arxiv"]),
    /** https; plain http only on a local Supabase (localhost or 127.0.0.1) during development. */
    url: z.url({ protocol: /^https?$/ }),
    /** When a `stored` URL stops working; null for `arxiv`. */
    expiresAt: z.iso.datetime({ offset: true }).nullable(),
    sha256: Sha256Schema,
    byteSize: z.int().min(1),
    license: z.strictObject({ url: z.string().min(1).nullable(), kind: LicenseKindSchema, name: z.string().min(1).nullable() }),
    attribution: z.strictObject({
      title: z.string().min(1),
      authors: z.array(z.string().min(1)),
      arxivId: ArxivIdSchema,
      version: ArxivVersionSchema,
      /** The version's arXiv abstract page, the source link an attribution names. */
      absUrl: z.url({ protocol: /^https$/ }),
    }),
  })
  .superRefine((value, ctx) => {
    if ((value.delivery === "stored") !== (value.expiresAt !== null)) fail(ctx, ["expiresAt"], "expiresAt is set exactly for stored delivery.");
    const url = new URL(value.url);
    if (url.protocol === "http:" && !["localhost", "127.0.0.1"].includes(url.hostname)) fail(ctx, ["url"], "Expected an https URL.");
    const versioned = `${value.attribution.arxivId}v${value.attribution.version}`;
    if (value.delivery === "arxiv" && value.url !== `https://arxiv.org/pdf/${versioned}`) fail(ctx, ["url"], "arxiv delivery uses the canonical arXiv PDF URL.");
    if (value.attribution.absUrl !== `https://arxiv.org/abs/${versioned}`) fail(ctx, ["attribution", "absUrl"], "absUrl is the version's abstract page.");
  });
export type PaperPdfDelivery = z.infer<typeof PaperPdfDeliverySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Message stream events (§8.7)
// ---------------------------------------------------------------------------------------------------------------

/** What the UI may show while evidence is read ("reading Table 2…"); never the evidence text. */
export const EvidenceSummarySchema = z.strictObject({
  id: EvidenceIdSchema,
  label: z.string().min(1).optional(),
  pages: z.array(PageNumberSchema),
  sectionPath: z.array(z.string().min(1)).optional(),
});

/** A stored message's state (§8.7, §9.3): `pending` until it ends `complete`, `failed` or `cancelled`. */
export const MessageStatusSchema = z.enum(["pending", "complete", "failed", "cancelled"]);
export type MessageStatus = z.infer<typeof MessageStatusSchema>;

/**
 * `unverified_claims`: more than half of the paper claims were still downgraded after the one allowed repair, so the
 * outcome is `partial` (§8.5). Not part of {@link AnswerMessageSchema}; it travels beside the message (T0051).
 */
export const AnswerWarningSchema = z.enum(["unverified_claims"]);

/**
 * One NDJSON line of `POST /api/research/conversations/{id}/messages`. The answer arrives only in `complete`, after
 * validation, because citations must not be shown before they are checked.
 *
 * T0051 adds `accepted`, always the first line: the stored message's ID (for `GET /api/research/messages/{id}` after
 * a lost stream) and whether this response replays an earlier request with the same `requestId` (no AI call). A
 * replay of a `pending` message ends after `accepted`; a `failed` or `cancelled` one ends with its `error`.
 */
export const MessageEventSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("accepted"), messageId: UuidSchema, requestId: UuidSchema, status: MessageStatusSchema, replayed: z.boolean() }),
  z.strictObject({ type: z.literal("progress"), stage: z.enum(["retrieving", "generating", "validating"]) }),
  z.strictObject({ type: z.literal("evidence"), items: z.array(EvidenceSummarySchema) }),
  z.strictObject({ type: z.literal("complete"), message: AnswerMessageSchema, warning: AnswerWarningSchema.optional() }),
  z.strictObject({ type: z.literal("error"), ...apiErrorShape }),
]);
export type MessageEvent = z.infer<typeof MessageEventSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Benchmark items (§12.2)
// ---------------------------------------------------------------------------------------------------------------

/** UI modes (§7.7). Every mode except `ask` requires a selection. */
export const ResearchModeSchema = z.enum(["ask", "explain_selection", "find_support", "explain_equation", "critique", "compare_selection", "custom"]);
export type ResearchMode = z.infer<typeof ResearchModeSchema>;

export const BenchmarkCategorySchema = z.enum([
  "direct_fact", "section_based", "math_explanation", "table_result", "figure_interpretation", "multi_hop",
  "assumptions_limitations", "highlighted_passage", "highlighted_equation", "repeated_phrase", "multi_paper",
  "unanswerable", "conflicting", "injection",
]);
export type BenchmarkCategory = z.infer<typeof BenchmarkCategorySchema>;

/** Gold as page-text spans of an exact arXiv version, so it survives rebuilds (§12.2). */
export const GoldSpanSchema = z
  .strictObject({ paper: VersionedArxivRefSchema, ...pageSpanShape })
  .refine((span) => span.start < span.end, "Expected start < end.");

/** A benchmark selection, keyed by arXiv version instead of database IDs. */
export const BenchmarkSelectionSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("pdf_text"), paper: VersionedArxivRefSchema, ...pageSpanShape }).refine((span) => span.start < span.end, "Expected start < end."),
  z.strictObject({ type: z.literal("pdf_region"), paper: VersionedArxivRefSchema, page: PageNumberSchema, rect: NonEmptyURectSchema, intent: pdfRegionAnchorShape.intent }),
]);

const BenchmarkItemObject = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, "Expected a lowercase slug."),
  schemaVersion: z.literal(1),
  split: z.enum(["dev", "test"]),
  category: BenchmarkCategorySchema,
  mode: ResearchModeSchema,
  question: z.string().min(1).max(2000),
  papers: z.array(VersionedArxivRefSchema).min(1).max(5),
  selection: BenchmarkSelectionSchema.optional(),
  gold: z.strictObject({
    /** Every span is required for gold-in-pack. Empty only when the expected outcome is abstention. */
    spans: z.array(GoldSpanSchema),
    /** Plausible but wrong evidence, for example the setup paragraph of a result question. */
    distractors: z.array(GoldSpanSchema).optional(),
    shortAnswer: z.string().min(1).optional(),
    /** LaTeX that a correct answer must preserve verbatim. */
    latex: z.array(z.string().min(1)).optional(),
    expectAbstention: z.boolean(),
    expectDisagreement: z.boolean(),
  }),
  annotator: z.string().min(1),
  /** The owner verified this item (§12.2). */
  verified: z.boolean(),
});

const SELECTION_CATEGORIES: ReadonlySet<BenchmarkCategory> = new Set(["highlighted_passage", "highlighted_equation", "repeated_phrase"]);
const paperKey = (paper: VersionedArxivRef) => `${paper.arxivId}v${paper.version}`;

function checkBenchmarkPapers(item: z.infer<typeof BenchmarkItemObject>, ctx: Ctx): void {
  const papers = new Set(item.papers.map(paperKey));
  if (papers.size !== item.papers.length) fail(ctx, ["papers"], "Papers are unique.");
  const cited = [...item.gold.spans, ...(item.gold.distractors ?? []), ...(item.selection ? [item.selection] : [])];
  if (cited.some((reference) => !papers.has(paperKey(reference.paper)))) fail(ctx, ["papers"], "Gold, distractors and selection use only the item's papers.");
  if (item.category === "multi_paper" && item.papers.length < 2) fail(ctx, ["papers"], "A multi_paper item has at least two papers.");
}

function checkBenchmarkGold(item: z.infer<typeof BenchmarkItemObject>, ctx: Ctx): void {
  const { gold, category } = item;
  if ((category === "unanswerable") !== gold.expectAbstention) fail(ctx, ["gold", "expectAbstention"], "Exactly the unanswerable items expect abstention.");
  if (gold.expectAbstention && gold.spans.length > 0) fail(ctx, ["gold", "spans"], "An abstention item has no gold spans.");
  if (!gold.expectAbstention && gold.spans.length === 0) fail(ctx, ["gold", "spans"], "An answerable item has gold spans.");
  if (category === "multi_hop" && gold.spans.length < 2) fail(ctx, ["gold", "spans"], "A multi_hop item has at least two gold spans.");
  if (category === "conflicting" && !gold.expectDisagreement) fail(ctx, ["gold", "expectDisagreement"], "A conflicting item expects disagreement.");
}

function checkBenchmarkSelection(item: z.infer<typeof BenchmarkItemObject>, ctx: Ctx): void {
  if ((item.mode !== "ask") !== (item.selection !== undefined)) fail(ctx, ["selection"], "Every mode except ask has a selection, and ask has none.");
  if (SELECTION_CATEGORIES.has(item.category) && !item.selection) fail(ctx, ["selection"], `A ${item.category} item has a selection.`);
  if (item.category === "highlighted_equation" && item.selection?.type !== "pdf_region") fail(ctx, ["selection", "type"], "A highlighted_equation item selects a region.");
  if (item.category === "repeated_phrase" && item.selection?.type !== "pdf_text") fail(ctx, ["selection", "type"], "A repeated_phrase item selects text.");
}

/** One line of `fixtures/research/benchmark/v0/*.jsonl` (§12.2), with the category rules above. */
export const BenchmarkItemSchema = BenchmarkItemObject.superRefine((item, ctx) => {
  checkBenchmarkPapers(item, ctx);
  checkBenchmarkGold(item, ctx);
  checkBenchmarkSelection(item, ctx);
});
export type BenchmarkItem = z.infer<typeof BenchmarkItemSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Conversations and messages (T0051; §9.3, §10, §10.1, §10.2)
// ---------------------------------------------------------------------------------------------------------------

/** §10.2 limits. */
export const MAX_CONVERSATION_PAPERS = 5;
export const MAX_QUESTION_CHARS = 2000;
export const MAX_CONVERSATION_TITLE_CHARS = 200;

/** Answer length (§8.4): a request parameter mapped to block and output limits (`DEPTH_LIMITS` in `answer.ts`). */
export const ResearchAnswerDepthSchema = z.enum(["brief", "standard", "detailed"]);

/** `POST /api/research/conversations`: 1 to 5 distinct versions of the caller's library, and an optional title. */
export const CreateConversationRequestSchema = z.strictObject({
  paperVersionIds: z.array(UuidSchema).min(1).max(MAX_CONVERSATION_PAPERS)
    .refine((ids) => new Set(ids).size === ids.length, "Each paper version appears once."),
  title: z.string().trim().min(1).max(MAX_CONVERSATION_TITLE_CHARS).optional(),
});
export type CreateConversationRequest = z.infer<typeof CreateConversationRequestSchema>;

/**
 * A conversation as its owner sees it. `paperVersionIds` are in the order given at creation; a version removed from
 * the library leaves the conversation (§9.4), so the list can shrink, even to empty.
 */
export const ConversationSchema = z.strictObject({
  id: UuidSchema,
  title: z.string().min(1).max(MAX_CONVERSATION_TITLE_CHARS).nullable(),
  paperVersionIds: z.array(UuidSchema).max(MAX_CONVERSATION_PAPERS),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type Conversation = z.infer<typeof ConversationSchema>;

/** `GET /api/research/conversations?paperVersionId=&cursor=`: one page, most recently active first. */
export const ConversationPageSchema = z.strictObject({ items: z.array(ConversationSchema), nextCursor: z.string().min(1).nullable() });
export type ConversationPage = z.infer<typeof ConversationPageSchema>;

/**
 * `POST /api/research/conversations/{id}/messages` (§10.1). `requestId` is the client's idempotency key: retry a lost
 * request only with the same one, and use a new one to ask again. Only `ask` mode is answered until the selection
 * modes are ticketed (they need `selection`, §7.7).
 */
export const AskRequestSchema = z.strictObject({
  requestId: UuidSchema,
  question: z.string().trim().min(1).max(MAX_QUESTION_CHARS),
  mode: ResearchModeSchema.default("ask"),
  depth: ResearchAnswerDepthSchema.default("standard"),
});
export type AskRequest = z.infer<typeof AskRequestSchema>;

/**
 * One stored question and its final state. `answer` is present exactly when `status` is `complete`; `error` exactly
 * when it is `failed` or `cancelled`. A message whose server stopped mid-answer reads as `failed` with
 * `INTERRUPTED` once its lease expires, never as `pending` forever.
 */
export const ResearchMessageSchema = z
  .strictObject({
    id: UuidSchema,
    conversationId: UuidSchema,
    requestId: UuidSchema,
    ordinal: z.int().min(1),
    mode: ResearchModeSchema,
    depth: ResearchAnswerDepthSchema,
    question: z.string().min(1).max(MAX_QUESTION_CHARS),
    status: MessageStatusSchema,
    answer: AnswerMessageSchema.nullable(),
    warning: AnswerWarningSchema.optional(),
    error: ApiErrorSchema.nullable(),
    createdAt: z.string().min(1),
    completedAt: z.string().min(1).nullable(),
  })
  .superRefine((message, ctx) => {
    if ((message.status === "complete") !== (message.answer !== null)) fail(ctx, ["answer"], "An answer is present exactly for complete messages.");
    if (message.answer && message.answer.id !== message.id) fail(ctx, ["answer", "id"], "The answer carries its message ID.");
    const ended = message.status === "failed" || message.status === "cancelled";
    if (ended !== (message.error !== null)) fail(ctx, ["error"], "An error is present exactly for failed or cancelled messages.");
    if ((message.status === "pending") !== (message.completedAt === null)) fail(ctx, ["completedAt"], "completedAt is set exactly when the message has ended.");
    if (message.warning && message.status !== "complete") fail(ctx, ["warning"], "Only a complete message has a warning.");
  });
export type ResearchMessage = z.infer<typeof ResearchMessageSchema>;

/** A page of a conversation's messages in ascending order; `nextBefore` fetches the older page (`?before=`). */
export const MessagePageSchema = z.strictObject({ messages: z.array(ResearchMessageSchema), nextBefore: z.int().min(1).nullable() });
export type MessagePage = z.infer<typeof MessagePageSchema>;

/** `GET /api/research/conversations/{id}`: the conversation and its latest page of messages. */
export const ConversationDetailSchema = z.strictObject({ conversation: ConversationSchema, messages: z.array(ResearchMessageSchema), nextBefore: z.int().min(1).nullable() });
export type ConversationDetail = z.infer<typeof ConversationDetailSchema>;
