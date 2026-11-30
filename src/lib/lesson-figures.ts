import { load } from "cheerio";
import { plainTitle } from "./math-segments.ts";

/** A unit shows at most this many figures. */
export const MAX_LESSON_FIGURES = 4;
const MAX_CAPTION = 1200;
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

/** The title a saved section would carry for this raw heading: compacted, trimmed, cut to 200, then plainTitle, cut to 200, or "Full text". */
export function savedSectionTitle(rawHeading: string): string {
  const heading = compact(rawHeading).slice(0, 200);
  return plainTitle(heading).slice(0, 200) || "Full text";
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

  const figures: ArxivFigure[] = [];
  const seen = new Map<string, number>();
  let sectionTitle = "Front matter";
  let sectionOccurrence = 0;
  root.find("h1,h2,h3,h4,h5,h6,figure.ltx_figure").each((_, node) => {
    const element = $(node);
    if (/^h[1-6]$/.test(node.tagName)) {
      // The parser turns an image in a heading into its alt text before reading the heading.
      element.find("img[alt]").each((__, img) => { $(img).replaceWith($("<span>").text($(img).attr("alt") ?? "")); });
      sectionTitle = savedSectionTitle(element.text());
      sectionOccurrence = seen.get(sectionTitle) ?? 0;
      seen.set(sectionTitle, sectionOccurrence + 1);
      return;
    }
    if (element.parents("figure").length > 0) return;
    const images: ArxivFigureImage[] = [];
    element.find("img.ltx_graphics").each((__, img) => {
      const src = safeSrc($(img).attr("src"), versionedId);
      if (src) images.push({ src, width: dimension($(img).attr("width")), height: dimension($(img).attr("height")) });
    });
    if (!images.length) return;
    const caption = element.find("figcaption").first();
    const label = compact(caption.find(".ltx_tag").first().text()).replace(/:$/, "").trim() || "Figure";
    caption.find(".ltx_tag").remove();
    figures.push({
      figureId: element.attr("id") ?? `figure-${figures.length + 1}`,
      label,
      caption: compact(caption.text()).slice(0, MAX_CAPTION),
      images,
      sectionTitle,
      sectionOccurrence,
    });
  });
  return figures;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The figures for one unit: those placed in its sections (document order), then those its text mentions by label
 * (order of first mention), without duplicates and at most MAX_LESSON_FIGURES.
 */
export function figuresForSection(figures: readonly ArxivFigure[], members: readonly FigureSectionMember[]): ArxivFigure[] {
  const placed = figures.filter((figure) => members.some((member) => member.title === figure.sectionTitle && member.occurrence === figure.sectionOccurrence));
  const text = members.map((member) => member.content).join("\n");
  const mentioned = figures
    .filter((figure) => !placed.includes(figure))
    .flatMap((figure) => {
      const match = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(figure.label)}(?![\\p{L}\\p{N}_])`, "iu").exec(text);
      return match ? [{ figure, at: match.index }] : [];
    })
    .sort((a, b) => a.at - b.at)
    .map(({ figure }) => figure);
  const unique = new Set<ArxivFigure>([...placed, ...mentioned]);
  return [...unique].slice(0, MAX_LESSON_FIGURES);
}
