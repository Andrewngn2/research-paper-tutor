import { load } from "cheerio";
import { plainTitle } from "./math-segments.ts";
import { learningSectionMembers, type OutlineSourceSection } from "./section-outline.ts";

/** A unit shows at most this many figures. */
export const MAX_LESSON_FIGURES = 4;
const MAX_CAPTION = 1200;
const FIGURE_ID = /^[\w.:-]{1,80}$/;
const ARXIV_HTML_BASE = "https://arxiv.org/html/";

export type ArxivFigureImage = { src: string; width: number | null; height: number | null };
export type ArxivFigure = {
  figureId: string;
  label: string;
  caption: string;
  images: ArxivFigureImage[];
  sectionTitle: string;
  sectionOccurrence: number;
};
export type FigureSectionMember = { title: string; occurrence: number; content: string };

const compact = (value: string) => value.replace(/\s+/g, " ").trim();

/**
 * The title a lesson member carries for this raw heading: compacted, cut to 200 or "Full text" when empty, as saved
 * sections do, then plainTitle cut to 200, keeping the source title when plainTitle empties it, as withPlainSectionTitles does.
 */
export function savedSectionTitle(rawHeading: string): string {
  const heading = compact(rawHeading).slice(0, 200) || "Full text";
  return plainTitle(heading).slice(0, 200) || heading;
}

/** Occurrence of each saved section's title, counted in saved section order. */
export function sectionOccurrences(sections: readonly { id: string; title: string }[]): Map<string, number> {
  const seen = new Map<string, number>();
  const result = new Map<string, number>();
  for (const section of sections) {
    const count = seen.get(section.title) ?? 0;
    result.set(section.id, count);
    seen.set(section.title, count + 1);
  }
  return result;
}

/** The unit's saved sections as figure-matching members: one for a saved id, the order range for a merged id. */
export function lessonMembers(sections: readonly OutlineSourceSection[], sectionId: string): FigureSectionMember[] {
  const occurrences = sectionOccurrences(sections);
  return (learningSectionMembers(sections, sectionId) ?? []).map(({ id, title, content }) => ({ title, occurrence: occurrences.get(id) ?? 0, content }));
}

/** The arXiv version id whose HTML holds a paper's figures, or null when the paper was not read from arXiv HTML. */
export function lessonVersionedId(metadata: { extractionMethod?: string; arxivId?: string; version?: string } | undefined): string | null {
  if (metadata?.extractionMethod !== "arxiv_html" || !metadata.arxivId || !metadata.version) return null;
  return `${metadata.arxivId}${metadata.version}`;
}

function dimension(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value.trim())) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function safeSrc(src: string | undefined, versionedId: string): string | null {
  if (!src) return null;
  try {
    const href = new URL(src, ARXIV_HTML_BASE).href;
    return href.startsWith(`${ARXIV_HTML_BASE}${versionedId}/`) ? href : null;
  } catch {
    return null;
  }
}

/**
 * The figures of an arXiv HTML page, each with the saved title and occurrence of the section it sits in.
 * It walks the same article root, removes the same elements and reads headings the same way as `parseArxivHtml`,
 * so a figure's section matches the title a saved section gets.
 */
export function extractArxivFigures(html: string, versionedId: string): ArxivFigure[] {
  const $ = load(html);
  const root = $("article.ltx_document, article").first();
  if (!root.length) return [];
  root.find("script,style,nav,header,footer,noscript,button,.ltx_page_header,.ltx_page_footer,.ltx_navigation,.ltx_TOC,.ltx_note_mark").remove();
  root.find("math").each((_, node) => { const math = $(node); math.replaceWith($("<span>").text(math.attr("alttext") || math.find("annotation").first().text() || math.text())); });

  // One walk in document order, like parseArxivHtml's: a heading starts a section, and a section is only saved
  // (so only counts toward occurrences) when it has content. A figure always gives its section content.
  type Section = { title: string; hasContent: boolean };
  type Pending = Omit<ArxivFigure, "sectionOccurrence"> & { section: Section };
  const sections: Section[] = [{ title: "Front matter", hasContent: false }];
  const pending: Pending[] = [];
  const ids = new Set<string>();
  const nodes = root.contents();
  function visit(node: (typeof nodes)[number], insideFigure: boolean) {
    const current = sections[sections.length - 1];
    if (node.type === "text") { if (/\S/.test(node.data)) current.hasContent = true; return; }
    if (node.type !== "tag") return;
    if (/^h[1-6]$/.test(node.name)) {
      // The parser turns an image in a heading into its alt text before reading the heading.
      const heading = $(node).clone();
      heading.find("img[alt]").each((_, img) => { $(img).replaceWith($("<span>").text($(img).attr("alt") ?? "")); });
      sections.push({ title: savedSectionTitle(heading.text()), hasContent: false });
      return;
    }
    if (node.name === "img" && /\S/.test($(node).attr("alt") ?? "")) current.hasContent = true;
    if (node.name === "td" || node.name === "th") current.hasContent = true;
    if (node.name === "figure" && !insideFigure && $(node).hasClass("ltx_figure")) {
      const figure = readFigure(node, current, pending.length);
      if (figure) {
        current.hasContent = true;
        // A later figure that repeats an earlier id is dropped, so ids stay unique within a lesson.
        if (!ids.has(figure.figureId)) { ids.add(figure.figureId); pending.push(figure); }
      }
    }
    for (const child of node.children) visit(child, insideFigure || node.name === "figure");
  }
  function readFigure(node: Parameters<typeof $>[0], section: Section, index: number): Pending | null {
    const element = $(node);
    const images: ArxivFigureImage[] = [];
    // arXiv embeds raster figures as <img> and vector figures as SVG through <object data> (T0091); both count.
    element.find("img.ltx_graphics, object.ltx_graphics").each((_, graphic) => {
      const tag = $(graphic);
      const isObject = graphic.type === "tag" && graphic.name === "object";
      if (isObject && !/^image\//i.test(tag.attr("type") ?? "image/svg+xml")) return;
      const src = safeSrc(isObject ? tag.attr("data") : tag.attr("src"), versionedId);
      if (src) images.push({ src, width: dimension(tag.attr("width")), height: dimension(tag.attr("height")) });
    });
    if (!images.length) return null;
    // The figure's own caption, never a nested panel's.
    const own = element.children("figcaption").first();
    const found = own.length ? own : element.find("figcaption").filter((_, c) => $(c).parents("figure").first()[0] === element[0]).first();
    const caption = found.clone();
    const label = compact(caption.find(".ltx_tag").first().text()).replace(/:$/, "").trim() || "Figure";
    caption.find(".ltx_tag").remove();
    const id = element.attr("id");
    return { figureId: id && FIGURE_ID.test(id) ? id : `figure-${index + 1}`, label, caption: compact(caption.text()).slice(0, MAX_CAPTION), images, sectionTitle: section.title, section };
  }
  nodes.each((_, node) => visit(node, false));

  const seen = new Map<Section, number>();
  const seenTitles = new Map<string, number>();
  for (const section of sections) {
    if (!section.hasContent) continue;
    const count = seenTitles.get(section.title) ?? 0;
    seen.set(section, count);
    seenTitles.set(section.title, count + 1);
  }
  return pending.map(({ section, ...figure }) => ({ ...figure, sectionOccurrence: seen.get(section) ?? 0 }));
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * How the text mentions a numbered label, or null for a label without a number ("Figure"), which would match the
 * plain word. "Figure N" also matches "Fig. N", "Figs. N" and "Figures N" (the first number of a list) and a trailing
 * panel letter ("Figure 2a", "Fig. 2(b)"); "Figure 21" never matches Figure 2.
 */
function mentionPattern(label: string): RegExp | null {
  if (!/\d/.test(label)) return null;
  const figure = /^Figure\s+(\S+)$/i.exec(label);
  const body = figure
    ? `(?:Figures?|Figs?\\.?)\\s*${escapeRegExp(figure[1])}(?:\\p{L}|\\(\\p{L}\\))?`
    : label.split(/\s+/).map(escapeRegExp).join("\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])`, "iu");
}

/**
 * The figures for one unit: those placed in its sections (document order), then those its text mentions by label
 * (order of first mention, numbered labels only), without duplicates and at most MAX_LESSON_FIGURES.
 */
export function figuresForSection(figures: readonly ArxivFigure[], members: readonly FigureSectionMember[]): ArxivFigure[] {
  const placed = figures.filter((figure) => members.some((member) => member.title === figure.sectionTitle && member.occurrence === figure.sectionOccurrence));
  const text = members.map((member) => member.content).join("\n");
  const mentioned = figures
    .filter((figure) => !placed.includes(figure))
    .flatMap((figure) => {
      const match = mentionPattern(figure.label)?.exec(text);
      return match ? [{ figure, at: match.index }] : [];
    })
    .sort((a, b) => a.at - b.at)
    .map(({ figure }) => figure);
  const unique = new Set<ArxivFigure>([...placed, ...mentioned]);
  return [...unique].slice(0, MAX_LESSON_FIGURES);
}
