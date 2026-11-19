/**
 * The LaTeXML structure layer (T0055; plan §5.5, §5.6 "HTML builder + aligner", §11.1). A pure, deterministic
 * function from one arXiv LaTeXML HTML page to structural elements and relations: the same HTML always gives the
 * same elements, in the same order, with the same IDs. Nothing here is wired into ingestion; T0056 aligns these
 * elements onto the PDF, so every element is `unlocated` (no spans, no boxes, confidence 0) with `source: "html"`.
 *
 * **Input is untrusted (§11.1).** The page is parsed with cheerio (parse5) only: it is never rendered, no script
 * runs, nothing is fetched, and only derived text, LaTeX and attributes leave this module. Limits: ≤15 MiB (the
 * `download_html` limit, `MAX_HTML_BYTES` in `ingestion/sources.ts`), ≤1,000,000 DOM nodes, nesting ≤512, ≤20,000
 * elements and ≤20,000 cells per table. Over a limit → `LIMIT_EXCEEDED`. A page without exactly one
 * `article.ltx_document` → `HTML_NOT_LATEXML`. Empty, NUL-containing or truncated input (no closing `</article>`),
 * or a document with no text → `HTML_MALFORMED`.
 *
 * **Elements, in document order:**
 * - `title` (`.ltx_title_document`), `author_block` (`div.ltx_authors`), and `other` for `div.ltx_dates`.
 * - `heading`: the title of each `section` (and of `div.ltx_abstract` / `div.ltx_acknowledgements`).
 *   `sectionPath` lists the enclosing headings by DOM nesting, outermost first; a heading excludes itself.
 * - Text units: each `p` (or a run of inline content outside one) is one element. Its kind comes from the nearest
 *   context: `abstract` inside the abstract, `list_item` inside a list item (with `ListAttrs`), `theorem_like`
 *   inside `div.ltx_theorem` (with the theorem's tag, `Theorem 2.1`, as `label`), otherwise `paragraph`. A run-in
 *   title (`Theorem 2.1.`, `Proof.`) and a list item's tag (`•`, `1.`) are prepended to the first text unit.
 * - `equation`: each `table.ltx_equation`, or each `tbody` of a multi-equation `table.ltx_equationgroup`.
 *   `latex` is the `alttext` of its math, unmodified: exactly one `alttext` for a one-cell equation; for an
 *   aligned equation, the cells' `alttext`s in order, joined by a space within a row and a newline between rows.
 *   `label` is the `ltx_tag` of its number cell (`(3)`). `text` is the MathML glyph text, for alignment.
 * - `table`: each `table.ltx_tabular` outside a cell or an equation, with `TableAttrs`: every `td`/`th` of every
 *   row in order, its normalized text, `latex` when the cell is math only, `header` for `th`/`thead`, and its
 *   `rowSpan`/`colSpan`. `text` joins cells with a tab and rows with a newline, so each cell is an exact span of it.
 *   A table float without a tabular (an image of a table) gives one `table` element with no text and no attrs.
 * - `figure`: each `figure.ltx_figure` with `FigureAttrs`. Its `text` is only text LaTeXML put inside the figure
 *   outside its caption (images are never analyzed; `alt` text is not paper text). Uncaptioned panels belong to
 *   their figure; a panel with its own caption is a figure of its own.
 * - `figure_caption` / `table_caption`: each `figcaption`, `label` from its `ltx_tag` (`Figure 3`, `Table 2`,
 *   `Algorithm 1`). An algorithm's caption is a `figure_caption`, as LaTeXML treats algorithms as floats.
 * - `algorithm`: each `div.ltx_listing`, one line per `ltx_listingline`.
 * - `footnote`: each `.ltx_note` (footnotes and `\thanks`), emitted right after the element holding its mark,
 *   which keeps the mark. `label` is the note's tag or mark.
 * - `reference_entry`: each `li.ltx_bibitem`, `label` from its tag (`[12]`, `Smith (2020)`), `ReferenceAttrs.bibKey`
 *   = the bibitem id. LaTeXML's "Cited by" back-links and "External Links" blocks are navigation, not paper text.
 *
 * Inline math contributes its MathML glyph text (never the `<annotation>` LaTeX). Whitespace runs become one space.
 * `htmlRef` is the LaTeXML id of the element's node when it has one.
 *
 * **Relations:** `caption_of` from each caption to its table, figure or algorithm (and `captionId` on the target);
 * `refers_to` from an element to the element holding the target of each intra-document `<a href="#id">`, or `cites`
 * when that target is a reference entry; `refers_to` from an element to each footnote whose mark it holds. Links to
 * ids that resolve to no element (or to the same element) are dropped and counted in `stats.unresolvedAnchors`.
 */
import { load } from "cheerio";
import type { AnyNode, Element as DomElement, Text as DomText } from "domhandler";
import {
  elementIdFor, type DocumentElement, type ElementKind, type ElementRelation, type FigureAttrs, type ListAttrs,
  type ReferenceAttrs, type TableAttrs,
} from "../research/contracts.ts";

/** The builder version for HTML-derived elements. Bump it whenever the output can change. */
export const HTML_BUILDER_VERSION = "html-v1";

export type HtmlLayerLimits = {
  /** UTF-8 bytes of the HTML. */
  maxBytes: number;
  /** DOM nodes after parsing, of every type. */
  maxNodes: number;
  /** DOM nesting depth. */
  maxDepth: number;
  maxElements: number;
  /** Cells in one table. */
  maxTableCells: number;
};

/** §5.4 / §11.1 limits. `maxBytes` equals `MAX_HTML_BYTES` of the `download_html` step. */
export const HTML_LAYER_LIMITS: Readonly<HtmlLayerLimits> = Object.freeze({
  maxBytes: 15 * 1024 * 1024,
  maxNodes: 1_000_000,
  maxDepth: 512,
  maxElements: 20_000,
  maxTableCells: 20_000,
});

export type HtmlLayerErrorCode = "HTML_NOT_LATEXML" | "HTML_MALFORMED" | "LIMIT_EXCEEDED";

/** A problem with the HTML itself. `reason` is a short, log-safe detail (never page content). */
export class HtmlLayerError extends Error {
  // Explicit fields rather than parameter properties, so Node's type-stripping test runner can load this file.
  readonly code: HtmlLayerErrorCode;
  readonly reason: string;

  constructor(code: HtmlLayerErrorCode, reason: string) {
    super(`${code}: ${reason}`);
    this.name = "HtmlLayerError";
    this.code = code;
    this.reason = reason;
  }
}

export type HtmlLayer = {
  elements: DocumentElement[];
  relations: ElementRelation[];
  warnings: string[];
  stats: Record<string, number>;
};

// ---------------------------------------------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------------------------------------------

const isElement = (node: AnyNode): node is DomElement => "attribs" in node;
const isText = (node: AnyNode): node is DomText => String(node.type) === "text";
const childrenOf = (node: AnyNode): AnyNode[] => ("children" in node ? node.children : []);
const elementChildren = (node: AnyNode): DomElement[] => childrenOf(node).filter(isElement);

const classCache = new WeakMap<DomElement, ReadonlySet<string>>();

function hasClass(node: DomElement, name: string): boolean {
  let classes = classCache.get(node);
  if (!classes) {
    classes = new Set((node.attribs.class ?? "").split(/\s+/).filter((value) => value.length > 0));
    classCache.set(node, classes);
  }
  return classes.has(name);
}

/** Pushes `nodes` in reverse, so popping yields them in document order (no spread: a node may have many children). */
function pushReversed<T>(stack: T[], nodes: readonly T[]): void {
  for (let index = nodes.length - 1; index >= 0; index -= 1) stack.push(nodes[index]);
}

const idOf = (node: DomElement): string | undefined => {
  const id = node.attribs.id;
  return id !== undefined && id.length > 0 ? id : undefined;
};

function* descendants(node: AnyNode): Generator<DomElement> {
  const stack: DomElement[] = [];
  pushReversed(stack, elementChildren(node));
  while (stack.length > 0) {
    const next = stack.pop();
    if (!next) break;
    yield next;
    pushReversed(stack, elementChildren(next));
  }
}

function closest(node: DomElement, test: (candidate: DomElement) => boolean): DomElement | null {
  for (let current = node.parent; current; current = current.parent) {
    if (isElement(current) && test(current)) return current;
  }
  return null;
}

/** Never read: no paper text lives in these (scripts, styles, media, page chrome, LaTeXML navigation). */
const SKIP_TAGS = new Set([
  "script", "style", "noscript", "template", "nav", "header", "footer", "button", "form", "input", "select", "textarea",
  "iframe", "object", "embed", "img", "svg", "video", "audio", "canvas", "picture", "source", "link", "meta",
  "annotation", "annotation-xml",
]);
const SKIP_CLASSES = ["ltx_page_header", "ltx_page_footer", "ltx_TOC", "ltx_pagination", "ltx_pubnotes", "ltx_bib_cited", "ltx_ERROR", "ltx_note_type"];
const BLOCK_TAGS = new Set([
  "p", "div", "blockquote", "center", "pre", "address", "h1", "h2", "h3", "h4", "h5", "h6", "dl", "dt", "dd", "hr",
  "article", "aside", "main", "figcaption", "details", "summary", "table", "ul", "ol", "li", "section", "figure",
]);

function skipped(node: DomElement): boolean {
  if (SKIP_TAGS.has(node.name)) return true;
  if (SKIP_CLASSES.some((name) => hasClass(node, name))) return true;
  // A bibliography entry's "External Links: …" block is LaTeXML navigation.
  return hasClass(node, "ltx_bibblock") && [...descendants(node)].some((child) => hasClass(child, "ltx_bib_links"));
}

const isTabular = (node: DomElement) => node.name === "table" && hasClass(node, "ltx_tabular");
const isEquationTable = (node: DomElement) => node.name === "table" && (hasClass(node, "ltx_equation") || hasClass(node, "ltx_equationgroup"));
const isNote = (node: DomElement) => hasClass(node, "ltx_note");
const isListing = (node: DomElement) => node.name === "div" && hasClass(node, "ltx_listing");
const isSectional = (node: DomElement) => node.name === "section" || (node.name === "div" && (hasClass(node, "ltx_abstract") || hasClass(node, "ltx_acknowledgements")));
const isTitleNode = (node: DomElement) => /^h[1-6]$/.test(node.name) && hasClass(node, "ltx_title");
const isList = (node: DomElement) => node.name === "ul" || node.name === "ol" || node.name === "dl";

/** Nodes the walker handles itself; any ancestor of one is descended into rather than read as one text unit. */
function isStructural(node: DomElement): boolean {
  return isSectional(node) || node.name === "figure" || isTabular(node) || isEquationTable(node) || isList(node)
    || node.name === "li" || node.name === "dt" || node.name === "dd" || isListing(node)
    || (node.name === "div" && (hasClass(node, "ltx_theorem") || hasClass(node, "ltx_proof") || hasClass(node, "ltx_authors")
      || hasClass(node, "ltx_keywords") || hasClass(node, "ltx_classification") || hasClass(node, "ltx_dates")))
    || hasClass(node, "ltx_title_document");
}

/** Read whole: structure inside one of these is part of its text (a list in a footnote, a tabular in a cell). */
function isLeafContainer(node: DomElement): boolean {
  return isNote(node) || isTabular(node) || isEquationTable(node) || hasClass(node, "ltx_bibitem") || node.name === "figcaption"
    || isListing(node) || hasClass(node, "ltx_authors") || hasClass(node, "ltx_title_document") || isTitleNode(node);
}

// ---------------------------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------------------------

/** Invisible MathML operators, zero-width characters and C0/C1 controls (whitespace aside). */
const INVISIBLE = /[⁡-⁤​‌‍﻿­\u0000-\u0008\u000B\u000E-\u001F\u007F-\u009F]/g;
const normalize = (text: string) => text.replace(INVISIBLE, "").replace(/\s+/g, " ").trim();

type Collected = { parts: string[]; targets: string[]; notes: DomElement[] };
const emptyCollected = (): Collected => ({ parts: [], targets: [], notes: [] });

/**
 * Appends the text of `node` to `out`: text nodes as they are, math as glyph text, a footnote as its mark (the note
 * itself is queued), and block boundaries as spaces. `exclude` nodes are left out and passed to `onExcluded`.
 */
function collect(node: AnyNode, out: Collected, exclude?: (node: DomElement) => boolean, onExcluded?: (node: DomElement) => void): void {
  if (isText(node)) { out.parts.push(node.data); return; }
  if (!isElement(node) || skipped(node)) return;
  if (exclude?.(node)) { onExcluded?.(node); return; }
  if (isNote(node)) {
    const mark = elementChildren(node).find((child) => child.name === "sup" && hasClass(child, "ltx_note_mark"));
    if (mark) collect(mark, out);
    out.notes.push(node);
    return;
  }
  if (node.name === "br") { out.parts.push(" "); return; }
  const href = node.name === "a" ? node.attribs.href : undefined;
  if (href?.startsWith("#") && href.length > 1) out.targets.push(decodeAnchor(href.slice(1)));
  const block = BLOCK_TAGS.has(node.name) || node.name === "td" || node.name === "th" || node.name === "tr";
  if (block) out.parts.push(" ");
  for (const child of childrenOf(node)) collect(child, out, exclude, onExcluded);
  if (block) out.parts.push(" ");
}

function decodeAnchor(value: string): string {
  try { return decodeURIComponent(value); } catch { return value; }
}

function textOf(node: AnyNode): string {
  const out = emptyCollected();
  collect(node, out);
  return normalize(out.parts.join(""));
}

/** The `alttext` of a math element, unmodified; the TeX annotation when there is none. */
function latexOf(math: DomElement): string | undefined {
  const alttext = math.attribs.alttext;
  if (alttext !== undefined && alttext.length > 0) return alttext;
  const annotation = [...descendants(math)].find((child) => child.name === "annotation" && child.attribs.encoding === "application/x-tex");
  const tex = annotation ? childrenOf(annotation).filter(isText).map((child) => child.data).join("") : "";
  return tex.length > 0 ? tex : undefined;
}

/** Top-level math elements under `node`, in document order. */
function mathsOf(node: DomElement): DomElement[] {
  const found: DomElement[] = [];
  const stack: DomElement[] = [];
  pushReversed(stack, elementChildren(node));
  while (stack.length > 0) {
    const next = stack.pop();
    if (!next || skipped(next)) continue;
    if (next.name === "math") { found.push(next); continue; }
    pushReversed(stack, elementChildren(next));
  }
  return found;
}

/** The text of a tag span without trailing punctuation: `Figure 3: ` → `Figure 3`. */
function tagLabel(node: DomElement | undefined): string | undefined {
  if (!node) return undefined;
  const label = textOf(node).replace(/[\s:.]+$/u, "");
  return label.length > 0 ? label : undefined;
}

const firstTag = (node: DomElement, className = "ltx_tag") => [...descendants(node)].find((child) => hasClass(child, className));

// ---------------------------------------------------------------------------------------------------------------
// The walker
// ---------------------------------------------------------------------------------------------------------------

type CellDraft = TableAttrs["rows"][number][number];
type DraftAttrs =
  | { type: "table"; rows: CellDraft[][] }
  | { type: "figure" }
  | { type: "reference"; bibKey: string | undefined }
  | { type: "list"; depth: number; ordered: boolean; marker: string | undefined };

type Draft = {
  kind: ElementKind;
  text: string;
  latex?: string;
  label?: string;
  htmlRef?: string;
  sectionPath: number[];
  attrs?: DraftAttrs;
  captionOrdinal?: number;
};

type Prefix = { text: string | null };
type Context = {
  kind: ElementKind;
  label?: string;
  list?: { depth: number; ordered: boolean; marker: string | undefined };
  prefix?: Prefix;
  listDepth: number;
};

type FloatRecord = { kind: "table" | "figure" | "algorithm"; captions: number[]; bodies: number[] };

type Link = { from: number; target: string };

class Walker {
  readonly drafts: Draft[] = [];
  readonly links: Link[] = [];
  readonly relations: Array<{ from: number; to: number; kind: ElementRelation["kind"] }> = [];
  /** DOM node → the element that holds it, for anchor targets. */
  readonly nodeElement = new Map<AnyNode, number>();
  readonly structural: ReadonlySet<AnyNode>;
  readonly limits: HtmlLayerLimits;
  readonly floats: FloatRecord[] = [];
  tablesWithoutCells = 0;
  algorithmsWithoutListing = 0;

  constructor(structural: ReadonlySet<AnyNode>, limits: HtmlLayerLimits) {
    this.structural = structural;
    this.limits = limits;
  }

  emit(draft: Draft, collected?: Collected): number {
    if (this.drafts.length >= this.limits.maxElements) throw new HtmlLayerError("LIMIT_EXCEEDED", "elements");
    const ordinal = this.drafts.length;
    this.drafts.push(draft);
    if (collected) {
      for (const target of collected.targets) this.links.push({ from: ordinal, target });
      for (const note of collected.notes) {
        const noteOrdinal = this.footnote(note, draft.sectionPath);
        if (noteOrdinal !== null) this.relations.push({ from: ordinal, to: noteOrdinal, kind: "refers_to" });
      }
    }
    return ordinal;
  }

  footnote(note: DomElement, path: number[]): number | null {
    const content = elementChildren(note).find((child) => hasClass(child, "ltx_note_outer"))
      ?.children.filter(isElement).find((child) => hasClass(child, "ltx_note_content")) ?? note;
    const out = emptyCollected();
    const isMark = (node: DomElement) => node.name === "sup" && hasClass(node, "ltx_note_mark");
    for (const child of childrenOf(content)) collect(child, out, isMark);
    const text = normalize(out.parts.join(""));
    if (text.length === 0) return null;
    const markNode = elementChildren(note).find(isMark);
    const label = tagLabel(firstTag(content, "ltx_tag_note")) ?? (markNode ? tagLabel(markNode) : undefined);
    const ordinal = this.emit({ kind: "footnote", text, label, htmlRef: idOf(note), sectionPath: path }, out);
    this.nodeElement.set(note, ordinal);
    return ordinal;
  }

  /** Emits a pending run-in title as its own element (before a non-text element, or at the end of its block). */
  flushPrefix(context: Context, path: number[]): void {
    const pending = context.prefix?.text;
    if (!context.prefix || !pending) return;
    context.prefix.text = null;
    this.emit({ kind: context.kind, text: pending, label: context.label, sectionPath: path, attrs: listAttrs(context) });
  }

  /** One text unit: a leaf node, or a run of inline nodes. Empty text emits nothing. */
  textUnit(nodes: readonly AnyNode[], context: Context, path: number[]): void {
    const out = emptyCollected();
    for (const node of nodes) collect(node, out);
    let text = normalize(out.parts.join(""));
    if (text.length === 0) {
      // Nothing to read: a pending run-in title waits for the next text unit.
      for (const note of out.notes) this.footnote(note, path);
      return;
    }
    if (context.prefix?.text) {
      text = text.length > 0 ? `${context.prefix.text} ${text}` : context.prefix.text;
      context.prefix.text = null;
    }
    const elements = nodes.filter(isElement);
    const htmlRef = elements.length === 1 && nodes.every((node) => node === elements[0] || (isText(node) && node.data.trim() === "")) ? idOf(elements[0]) : undefined;
    const ordinal = this.emit({ kind: context.kind, text, label: context.label, htmlRef, sectionPath: path, attrs: listAttrs(context) }, out);
    for (const element of elements) this.nodeElement.set(element, ordinal);
  }

  visitChildren(node: AnyNode, context: Context, path: number[], skip?: (child: DomElement) => boolean): void {
    let run: AnyNode[] = [];
    const flush = () => {
      if (run.length > 0) this.textUnit(run, context, path);
      run = [];
    };
    for (const child of childrenOf(node)) {
      if (isElement(child) && skip?.(child)) continue;
      const inline = isText(child) || (isElement(child) && !BLOCK_TAGS.has(child.name) && !this.structural.has(child));
      if (inline) { run.push(child); continue; }
      flush();
      if (isElement(child)) this.visit(child, context, path);
    }
    flush();
  }

  visit(node: DomElement, context: Context, path: number[]): void {
    if (skipped(node)) return;
    const before = this.drafts.length;
    this.dispatch(node, context, path);
    if (!this.nodeElement.has(node) && this.drafts.length > before) this.nodeElement.set(node, before);
  }

  dispatch(node: DomElement, context: Context, path: number[]): void {
    if (hasClass(node, "ltx_title_document")) return this.leaf(node, "title", path);
    if (node.name === "div" && hasClass(node, "ltx_authors")) return this.leaf(node, "author_block", path);
    if (node.name === "div" && hasClass(node, "ltx_dates")) return this.leaf(node, "other", path);
    if (node.name === "div" && (hasClass(node, "ltx_keywords") || hasClass(node, "ltx_classification"))) return this.leaf(node, "paragraph", path);
    if (isSectional(node)) return this.section(node, context, path);
    if (isEquationTable(node)) { this.flushPrefix(context, path); return this.equations(node, path); }
    if (node.name === "figure") { this.flushPrefix(context, path); return this.float(node, context, path); }
    if (isTabular(node)) { this.flushPrefix(context, path); return this.table(node, path); }
    if (hasClass(node, "ltx_bibitem")) return this.reference(node, path);
    if (node.name === "figcaption") return this.caption(node, path);
    if (isListing(node)) return this.listing(node, path);
    if (isList(node)) return this.visitChildren(node, { ...context, listDepth: context.listDepth + 1 }, path);
    if (node.name === "li" || node.name === "dt" || node.name === "dd") return this.listItem(node, context, path);
    if (node.name === "div" && (hasClass(node, "ltx_theorem") || hasClass(node, "ltx_proof"))) return this.theorem(node, context, path);
    if (!this.structural.has(node) && !elementChildren(node).some((child) => BLOCK_TAGS.has(child.name))) return this.textUnit([node], context, path);
    this.visitChildren(node, context, path);
  }

  leaf(node: DomElement, kind: ElementKind, path: number[]): void {
    const out = emptyCollected();
    collect(node, out);
    const text = normalize(out.parts.join(""));
    if (text.length === 0) return;
    this.nodeElement.set(node, this.emit({ kind, text, htmlRef: idOf(node), sectionPath: path }, out));
  }

  section(node: DomElement, context: Context, path: number[]): void {
    const title = elementChildren(node).find(isTitleNode);
    let inner = path;
    if (title) {
      const out = emptyCollected();
      collect(title, out);
      const text = normalize(out.parts.join(""));
      if (text.length > 0) {
        const ordinal = this.emit({ kind: "heading", text, htmlRef: idOf(node), sectionPath: path }, out);
        this.nodeElement.set(node, ordinal);
        this.nodeElement.set(title, ordinal);
        inner = [...path, ordinal];
      }
    }
    const kind: ElementKind = hasClass(node, "ltx_abstract") ? "abstract" : "paragraph";
    this.visitChildren(node, { kind, listDepth: context.listDepth }, inner, (child) => child === title);
  }

  equations(node: DomElement, path: number[]): void {
    const bodies = elementChildren(node).filter((child) => child.name === "tbody");
    const units = hasClass(node, "ltx_equationgroup") && bodies.length > 1 ? bodies : [node];
    for (const unit of units) {
      const rows = (unit.name === "tbody" ? [unit] : bodies.length > 0 ? bodies : [unit]).flatMap((body) => elementChildren(body).filter((child) => child.name === "tr"));
      const latexRows: string[] = [];
      const textRows: string[] = [];
      const out = emptyCollected();
      let label: string | undefined;
      for (const row of rows) {
        const latex: string[] = [];
        const text: string[] = [];
        for (const cell of elementChildren(row).filter((child) => child.name === "td" || child.name === "th")) {
          if (hasClass(cell, "ltx_eqn_eqno")) { label ??= tagLabelKeepParens(firstTag(cell)); continue; }
          for (const math of mathsOf(cell)) {
            const tex = latexOf(math);
            if (tex !== undefined) latex.push(tex);
          }
          const cellOut = emptyCollected();
          collect(cell, cellOut);
          out.targets.push(...cellOut.targets);
          out.notes.push(...cellOut.notes);
          const cellText = normalize(cellOut.parts.join(""));
          if (cellText.length > 0) text.push(cellText);
        }
        if (latex.length > 0) latexRows.push(latex.join(" "));
        if (text.length > 0) textRows.push(text.join(" "));
      }
      const latex = latexRows.join("\n");
      const ordinal = this.emit({
        kind: "equation", text: textRows.join("\n"), latex: latex.length > 0 ? latex : undefined, label,
        htmlRef: idOf(unit) ?? idOf(node), sectionPath: path,
      }, out);
      this.nodeElement.set(unit, ordinal);
      if (!this.nodeElement.has(node)) this.nodeElement.set(node, ordinal);
    }
  }

  table(node: DomElement, path: number[]): void {
    const rows: CellDraft[][] = [];
    const out = emptyCollected();
    let cells = 0;
    // Rows in document order: direct rows and the rows of each row group.
    const rowNodes = elementChildren(node).flatMap((child) => child.name === "tr" ? [{ row: child, head: false }]
      : child.name === "thead" || child.name === "tbody" || child.name === "tfoot"
        ? elementChildren(child).filter((row) => row.name === "tr").map((row) => ({ row, head: child.name === "thead" }))
        : []);
    for (const { row, head } of rowNodes) {
      const cellsOfRow: CellDraft[] = [];
      for (const cell of elementChildren(row).filter((child) => child.name === "td" || child.name === "th")) {
        cells += 1;
        if (cells > this.limits.maxTableCells) throw new HtmlLayerError("LIMIT_EXCEEDED", "table_cells");
        const cellOut = emptyCollected();
        collect(cell, cellOut);
        out.targets.push(...cellOut.targets);
        out.notes.push(...cellOut.notes);
        const text = normalize(cellOut.parts.join(""));
        const draft: CellDraft = { text, header: head || cell.name === "th" || hasClass(cell, "ltx_th"), rowSpan: span(cell.attribs.rowspan), colSpan: span(cell.attribs.colspan) };
        const maths = mathsOf(cell);
        if (maths.length > 0 && textWithoutMath(cell).length === 0) {
          const latex = maths.map(latexOf).filter((tex): tex is string => tex !== undefined).join(" ");
          if (latex.length > 0) draft.latex = latex;
        }
        cellsOfRow.push(draft);
      }
      if (cellsOfRow.length > 0) rows.push(cellsOfRow);
    }
    const text = rows.map((row) => row.map((cell) => cell.text).join("\t")).join("\n");
    const ordinal = this.emit({ kind: "table", text, htmlRef: idOf(node), sectionPath: path, attrs: rows.length > 0 ? { type: "table", rows } : undefined }, out);
    if (rows.length === 0) this.tablesWithoutCells += 1;
    this.nodeElement.set(node, ordinal);
    const float = this.floats.at(-1);
    if (float?.kind === "table") float.bodies.push(ordinal);
  }

  reference(node: DomElement, path: number[]): void {
    const out = emptyCollected();
    collect(node, out);
    const text = normalize(out.parts.join(""));
    const ordinal = this.emit({
      kind: "reference_entry", text, label: tagLabelKeepParens(firstTag(node, "ltx_tag_bibitem") ?? firstTag(node)), htmlRef: idOf(node),
      sectionPath: path, attrs: { type: "reference", bibKey: idOf(node) },
    }, out);
    this.nodeElement.set(node, ordinal);
  }

  caption(node: DomElement, path: number[]): void {
    const float = this.floats.at(-1);
    const out = emptyCollected();
    collect(node, out);
    const text = normalize(out.parts.join(""));
    if (text.length === 0) return;
    const kind: ElementKind = float?.kind === "table" ? "table_caption" : "figure_caption";
    const ordinal = this.emit({ kind, text, label: tagLabel(firstTag(node)), htmlRef: idOf(node), sectionPath: path }, out);
    this.nodeElement.set(node, ordinal);
    float?.captions.push(ordinal);
  }

  listing(node: DomElement, path: number[]): void {
    const lines = elementChildren(node).filter((child) => hasClass(child, "ltx_listingline"));
    const out = emptyCollected();
    const texts: string[] = [];
    for (const line of lines.length > 0 ? lines : [node]) {
      const lineOut = emptyCollected();
      collect(line, lineOut);
      out.targets.push(...lineOut.targets);
      out.notes.push(...lineOut.notes);
      const text = normalize(lineOut.parts.join(""));
      if (text.length > 0) texts.push(text);
    }
    const ordinal = this.emit({ kind: "algorithm", text: texts.join("\n"), htmlRef: idOf(node), sectionPath: path }, out);
    this.nodeElement.set(node, ordinal);
    const float = this.floats.at(-1);
    if (float?.kind === "algorithm") float.bodies.push(ordinal);
  }

  listItem(node: DomElement, context: Context, path: number[]): void {
    this.flushPrefix(context, path);
    const tag = elementChildren(node).find((child) => hasClass(child, "ltx_tag"));
    const tagText = node.name === "dt" ? textOf(node) : tag ? textOf(tag) : "";
    const ordered = node.parent !== null && isElement(node.parent) && node.parent.name === "ol";
    const marker = tagText.length > 0 && tagText.length <= 12 ? tagText : undefined;
    const item: Context = {
      kind: "list_item", listDepth: context.listDepth, prefix: { text: tagText.length > 0 ? tagText : null },
      list: { depth: Math.min(9, Math.max(0, context.listDepth - 1)), ordered, marker },
    };
    if (node.name === "dt") {
      this.flushPrefix(item, path);
      return;
    }
    this.visitChildren(node, item, path, (child) => child === tag);
    this.flushPrefix(item, path);
  }

  theorem(node: DomElement, context: Context, path: number[]): void {
    this.flushPrefix(context, path);
    const title = elementChildren(node).find(isTitleNode);
    const isTheorem = hasClass(node, "ltx_theorem");
    const titleText = title ? textOf(title) : "";
    const inner: Context = {
      kind: isTheorem ? "theorem_like" : context.kind,
      label: isTheorem && title ? tagLabel(firstTag(title)) : context.label,
      listDepth: context.listDepth,
      prefix: { text: titleText.length > 0 ? titleText : null },
    };
    const before = this.drafts.length;
    this.visitChildren(node, inner, path, (child) => child === title);
    this.flushPrefix(inner, path);
    if (title && this.drafts.length > before) this.nodeElement.set(title, before);
  }

  float(node: DomElement, context: Context, path: number[]): void {
    const kind: FloatRecord["kind"] = hasClass(node, "ltx_table") ? "table"
      : hasClass(node, "ltx_float_algorithm") || [...descendants(node)].some(isListing) ? "algorithm" : "figure";
    const record: FloatRecord = { kind, captions: [], bodies: [] };
    this.floats.push(record);
    if (kind === "figure") this.figure(node, record, path);
    else this.visitChildren(node, { kind: "paragraph", listDepth: context.listDepth }, path);
    this.floats.pop();
    if (kind === "table" && record.bodies.length === 0) {
      const ordinal = this.emit({ kind: "table", text: "", htmlRef: idOf(node), sectionPath: path });
      record.bodies.push(ordinal);
      this.tablesWithoutCells += 1;
    }
    if (kind === "algorithm" && record.bodies.length === 0) this.algorithmsWithoutListing += 1;
    const [body] = record.bodies;
    if (body !== undefined) this.nodeElement.set(node, body);
    for (const caption of record.captions) {
      for (const target of record.bodies) this.relations.push({ from: caption, to: target, kind: "caption_of" });
    }
    const [firstCaption] = record.captions;
    if (firstCaption !== undefined) {
      for (const target of record.bodies) {
        const draft = this.drafts[target];
        if (draft.attrs?.type === "table" || draft.attrs?.type === "figure") draft.captionOrdinal = firstCaption;
      }
    }
  }

  /** A figure: its own text first, then its caption, tables, equations and captioned panels in document order. */
  figure(node: DomElement, record: FloatRecord, path: number[]): void {
    const ownCaption = (candidate: DomElement) => candidate.name === "figcaption" && closest(candidate, (parent) => parent.name === "figure") === node;
    const captionedPanel = (candidate: DomElement) => candidate.name === "figure" && [...descendants(candidate)].some((inner) => inner.name === "figcaption" && closest(inner, (parent) => parent.name === "figure") === candidate);
    const exclude = (candidate: DomElement) => ownCaption(candidate) || captionedPanel(candidate) || isTabular(candidate) || isEquationTable(candidate);
    const excluded: DomElement[] = [];
    const out = emptyCollected();
    for (const child of childrenOf(node)) collect(child, out, exclude, (found) => excluded.push(found));
    const ordinal = this.emit({ kind: "figure", text: normalize(out.parts.join("")), htmlRef: idOf(node), sectionPath: path, attrs: { type: "figure" } }, out);
    record.bodies.push(ordinal);
    this.nodeElement.set(node, ordinal);
    for (const child of excluded) this.visit(child, { kind: "paragraph", listDepth: 0 }, path);
  }
}

function tagLabelKeepParens(node: DomElement | undefined): string | undefined {
  if (!node) return undefined;
  const label = textOf(node);
  return label.length > 0 ? label : undefined;
}

function listAttrs(context: Context): DraftAttrs | undefined {
  return context.kind === "list_item" && context.list ? { type: "list", ...context.list } : undefined;
}

function span(value: string | undefined): number {
  if (value === undefined || !/^\s*\d{1,4}\s*$/.test(value)) return 1;
  return Math.min(1000, Math.max(1, Number.parseInt(value, 10)));
}

function textWithoutMath(cell: DomElement): string {
  const out = emptyCollected();
  collect(cell, out, (node) => node.name === "math");
  return normalize(out.parts.join(""));
}

// ---------------------------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------------------------

function checkInput(html: string, limits: HtmlLayerLimits): void {
  if (typeof html !== "string") throw new HtmlLayerError("HTML_MALFORMED", "not_text");
  if (html.length > limits.maxBytes || new TextEncoder().encode(html).byteLength > limits.maxBytes) throw new HtmlLayerError("LIMIT_EXCEEDED", "html_bytes");
  if (html.trim().length === 0) throw new HtmlLayerError("HTML_MALFORMED", "empty");
  if (html.includes("\u0000")) throw new HtmlLayerError("HTML_MALFORMED", "nul_character");
}

/** Counts nodes and depth without recursion, so a hostile nesting depth cannot exhaust the stack. */
function checkTree(root: AnyNode, limits: HtmlLayerLimits): number {
  let nodes = 0;
  const stack: Array<{ node: AnyNode; depth: number }> = [{ node: root, depth: 0 }];
  while (stack.length > 0) {
    const next = stack.pop();
    if (!next) break;
    nodes += 1;
    if (nodes > limits.maxNodes) throw new HtmlLayerError("LIMIT_EXCEEDED", "dom_nodes");
    if (next.depth > limits.maxDepth) throw new HtmlLayerError("LIMIT_EXCEEDED", "dom_depth");
    const children = childrenOf(next.node);
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push({ node: children[index], depth: next.depth + 1 });
  }
  return nodes;
}

/** Marks structural nodes and their ancestors (below `root`), except structure inside a node that is read whole. */
function structuralNodes(root: DomElement): Set<AnyNode> {
  const marked = new Set<AnyNode>();
  for (const node of descendants(root)) {
    if (!isStructural(node) || closest(node, isLeafContainer) !== null) continue;
    for (let current: AnyNode | null = node; current && current !== root && !marked.has(current); current = current.parent) marked.add(current);
  }
  return marked;
}

const compareStrings = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

function attrsOf(draft: Draft): DocumentElement["attrs"] {
  const attrs = draft.attrs;
  if (!attrs) return undefined;
  const captionId = draft.captionOrdinal !== undefined ? elementIdFor(draft.captionOrdinal) : undefined;
  switch (attrs.type) {
    case "table": {
      const table: TableAttrs = { type: "table", schemaVersion: 1, rows: attrs.rows };
      if (captionId) table.captionId = captionId;
      return table;
    }
    case "figure": {
      const figure: FigureAttrs = { type: "figure", schemaVersion: 1 };
      if (captionId) figure.captionId = captionId;
      return figure;
    }
    case "reference": {
      const reference: ReferenceAttrs = { type: "reference", schemaVersion: 1 };
      if (attrs.bibKey) reference.bibKey = attrs.bibKey;
      return reference;
    }
    case "list": {
      const list: ListAttrs = { type: "list", schemaVersion: 1, depth: attrs.depth, ordered: attrs.ordered };
      if (attrs.marker) list.marker = attrs.marker;
      return list;
    }
  }
}

function toElement(draft: Draft, ordinal: number): DocumentElement {
  const element: DocumentElement = {
    id: elementIdFor(ordinal),
    ordinal,
    kind: draft.kind,
    sectionPath: draft.sectionPath.map(elementIdFor),
    text: draft.text,
    pdfSpans: [],
    boxes: [],
    location: { status: "unlocated", confidence: 0 },
    source: "html",
  };
  if (draft.latex) element.latex = draft.latex;
  if (draft.label) element.label = draft.label;
  if (draft.htmlRef) element.htmlRef = draft.htmlRef;
  const attrs = attrsOf(draft);
  if (attrs) element.attrs = attrs;
  return element;
}

/**
 * Builds the structural elements and relations of one arXiv LaTeXML HTML page (see the module comment). Throws
 * {@link HtmlLayerError} for input that is not LaTeXML, is malformed, or exceeds {@link HTML_LAYER_LIMITS}.
 */
export function buildHtmlLayer(html: string, limitOverrides: Partial<HtmlLayerLimits> = {}): HtmlLayer {
  const limits: HtmlLayerLimits = { ...HTML_LAYER_LIMITS, ...limitOverrides };
  checkInput(html, limits);
  const $ = load(html);
  const root = $.root().get(0);
  if (!root) throw new HtmlLayerError("HTML_MALFORMED", "unparsable");
  const nodes = checkTree(root, limits);
  const articles = $("article.ltx_document").get();
  if (articles.length === 0) throw new HtmlLayerError("HTML_NOT_LATEXML", "no_ltx_document");
  if (articles.length > 1) throw new HtmlLayerError("HTML_MALFORMED", "multiple_documents");
  if (!/<\/article\s*>/i.test(html)) throw new HtmlLayerError("HTML_MALFORMED", "truncated");
  const [article] = articles;

  const walker = new Walker(structuralNodes(article), limits);
  walker.visitChildren(article, { kind: "paragraph", listDepth: 0 }, []);
  const { drafts } = walker;
  if (!drafts.some((draft) => draft.text.length > 0 || draft.latex)) throw new HtmlLayerError("HTML_MALFORMED", "no_content");

  // Anchor targets: the first node with each id, then the nearest enclosing node that became an element.
  const byId = new Map<string, DomElement>();
  let duplicateIds = 0;
  for (const node of descendants(article)) {
    const id = idOf(node);
    if (id === undefined) continue;
    if (byId.has(id)) duplicateIds += 1;
    else byId.set(id, node);
  }
  const resolve = (id: string): number | undefined => {
    for (let current: AnyNode | null = byId.get(id) ?? null; current; current = current.parent) {
      const ordinal = walker.nodeElement.get(current);
      if (ordinal !== undefined) return ordinal;
      if (current === article) break;
    }
    return undefined;
  };
  let unresolvedAnchors = 0;
  for (const link of walker.links) {
    const to = resolve(link.target);
    if (to === undefined) { unresolvedAnchors += 1; continue; }
    if (to === link.from) continue;
    walker.relations.push({ from: link.from, to, kind: drafts[to].kind === "reference_entry" ? "cites" : "refers_to" });
  }
  const seen = new Set<string>();
  const relations: ElementRelation[] = walker.relations
    .filter((relation) => relation.from !== relation.to)
    .sort((left, right) => left.from - right.from || compareStrings(left.kind, right.kind) || left.to - right.to)
    .filter((relation) => {
      const key = `${relation.from}|${relation.kind}|${relation.to}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((relation) => ({ from: elementIdFor(relation.from), to: elementIdFor(relation.to), kind: relation.kind }));

  const elements = drafts.map(toElement);
  const count = (kind: ElementKind) => elements.filter((element) => element.kind === kind).length;
  const relationCount = (kind: ElementRelation["kind"]) => relations.filter((relation) => relation.kind === kind).length;
  const conversionErrors = [...descendants(article)].filter((node) => hasClass(node, "ltx_ERROR")).length;
  const tableCells = elements.reduce((total, element) => total + (element.attrs?.type === "table" ? element.attrs.rows.reduce((sum, row) => sum + row.length, 0) : 0), 0);

  const warnings: string[] = [];
  if (count("heading") === 0) warnings.push("no_headings_detected");
  if (count("reference_entry") === 0) warnings.push("no_references_detected");
  if (conversionErrors > 0) warnings.push(`conversion_errors:${conversionErrors}`);
  if (walker.tablesWithoutCells > 0) warnings.push(`tables_without_cells:${walker.tablesWithoutCells}`);
  if (walker.algorithmsWithoutListing > 0) warnings.push(`algorithms_without_listing:${walker.algorithmsWithoutListing}`);
  if (unresolvedAnchors > 0) warnings.push(`unresolved_anchors:${unresolvedAnchors}`);
  if (duplicateIds > 0) warnings.push(`duplicate_ids:${duplicateIds}`);

  const stats: Record<string, number> = {
    elements: elements.length,
    headings: count("heading"),
    paragraphs: count("paragraph"),
    abstracts: count("abstract"),
    listItems: count("list_item"),
    equations: count("equation"),
    equationsWithLatex: elements.filter((element) => element.kind === "equation" && element.latex).length,
    tables: count("table"),
    tableCells,
    figures: count("figure"),
    captions: count("figure_caption") + count("table_caption"),
    footnotes: count("footnote"),
    theorems: count("theorem_like"),
    algorithms: count("algorithm"),
    references: count("reference_entry"),
    other: count("other"),
    relations: relations.length,
    refersTo: relationCount("refers_to"),
    cites: relationCount("cites"),
    captionOf: relationCount("caption_of"),
    unresolvedAnchors,
    conversionErrors,
    nodes,
  };
  return { elements, relations, warnings, stats };
}
