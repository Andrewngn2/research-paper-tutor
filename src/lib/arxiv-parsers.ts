import { load } from "cheerio";
import { parseArxivUrl, type ArxivIdentifier } from "./arxiv-url.ts";
import type { ResearchPaperMetadata } from "./research-paper.ts";

const compact = (value: string) => value.replace(/\s+/g, " ").trim();

export function parseArxivMetadata(xml: string, requested: ArxivIdentifier): ResearchPaperMetadata {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Unsupported metadata XML.");
  const $ = load(xml, { xml: true });
  const entry = $("entry");
  if (entry.length !== 1) throw new Error("No matching arXiv metadata was found.");
  const actual = parseArxivUrl(entry.children("id").text().trim());
  if (actual.id !== requested.id || !actual.version || (requested.version && actual.version !== requested.version)) throw new Error("The metadata does not match the requested paper version.");
  const title = compact(entry.children("title").text());
  const abstract = compact(entry.children("summary").text());
  const authors = entry.children("author").map((_, author) => compact($(author).children("name").text())).get();
  if (!title || !abstract || !authors.length || authors.some((author) => !author)) throw new Error("The paper metadata is incomplete.");
  const urls = entry.children("link").map((_, link) => {
    try { const parsed = parseArxivUrl($(link).attr("href") ?? ""); return parsed.id === actual.id ? `https://arxiv.org${new URL($(link).attr("href")!).pathname}` : ""; } catch { return ""; }
  }).get().filter(Boolean);
  return {
    arxivId: actual.id, version: actual.version, title, authors, abstract,
    publishedAt: entry.children("published").text().trim(), updatedAt: entry.children("updated").text().trim(),
    sourceUrl: actual.sourceUrl, categories: entry.children("category").map((_, node) => $(node).attr("term") ?? "").get().filter(Boolean),
    urls: [...new Set([actual.sourceUrl, ...urls])], extractionMethod: "abstract_only", fullTextAvailable: false, warnings: [],
  };
}

/**
 * Metadata from a paper's arXiv abstract page (arxiv.org/abs/<id>), for when the export API declines us (T0117, F165).
 * The page's citation tags carry the title, authors ("Last, First"), first-version date and abstract; `og:url` names
 * the exact version shown; the subjects cell lists the category codes in parentheses.
 */
export function parseArxivAbsPage(html: string, requested: ArxivIdentifier): ResearchPaperMetadata {
  const $ = load(html);
  const meta = (name: string) => $(`meta[name="${name}"]`).map((_, node) => compact($(node).attr("content") ?? "")).get().filter(Boolean);
  const actual = parseArxivUrl($('meta[property="og:url"]').attr("content")?.trim() ?? "");
  if (actual.id !== requested.id || !actual.version || (requested.version && actual.version !== requested.version)) throw new Error("The abstract page does not match the requested paper.");
  const [title] = meta("citation_title");
  const [abstract] = meta("citation_abstract");
  const authors = meta("citation_author").map((name) => { const parts = name.split(","); return parts.length === 2 ? `${parts[1].trim()} ${parts[0].trim()}` : name; });
  if (!title || !abstract || !authors.length) throw new Error("The paper metadata is incomplete.");
  const [date] = meta("citation_date");
  const published = date && /^\d{4}\/\d{2}\/\d{2}$/.test(date) ? `${date.replaceAll("/", "-")}T00:00:00Z` : undefined;
  const categories = [...new Set([...$("td.subjects").text().matchAll(/\(([a-z-]+(?:\.[A-Za-z-]+)?)\)/g)].map((match) => match[1]))];
  return {
    arxivId: actual.id, version: actual.version, title, authors, abstract,
    ...(published ? { publishedAt: published } : {}),
    sourceUrl: actual.sourceUrl, categories,
    urls: [...new Set([actual.sourceUrl, `https://arxiv.org/pdf/${actual.id}${actual.version}`])], extractionMethod: "abstract_only", fullTextAvailable: false, warnings: [],
  };
}

/** Read only the article; serialize each DOM node once, with explicit boundaries. */
export function parseArxivHtml(html: string): { title: string; content: string }[] {
  const $ = load(html);
  const root = $("article.ltx_document, article").first();
  if (!root.length) throw new Error("No scientific article was found in the HTML.");
  root.find("script,style,nav,header,footer,noscript,button,.ltx_page_header,.ltx_page_footer,.ltx_navigation,.ltx_TOC,.ltx_note_mark").remove();
  root.find("math").each((_, node) => { const math = $(node); math.replaceWith($("<span>").text(math.attr("alttext") || math.find("annotation").first().text() || math.text())); });
  root.find("img[alt]").each((_, node) => { $(node).replaceWith($("<span>").text($(node).attr("alt") ?? "")); });
  const sections: { title: string; content: string }[] = [];
  const nodes = root.contents();
  let title = "Front matter";
  let parts: string[] = [];
  const flush = () => { const content = parts.join("").replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n/g, "\n\n").trim(); if (content) sections.push({ title, content }); parts = []; };
  function visit(node: (typeof nodes)[number]) {
    if (node.type === "text") { parts.push(node.data); return; }
    if (node.type !== "tag") return;
    if (/^h[1-6]$/.test(node.name)) { flush(); title = compact($(node).text()); return; }
    const block = /^(p|div|section|li|tr|figure|figcaption|table|blockquote|ul|ol)$/.test(node.name);
    if (block || node.name === "br") parts.push("\n");
    if (node.name === "td" || node.name === "th") parts.push(" | ");
    for (const child of node.children) visit(child);
    if (block) parts.push("\n");
  }
  nodes.each((_, node) => visit(node));
  flush();
  // An abstract page or an HTML error is never treated as full text.
  const body = sections.filter(({ title }) => !/abstract|front matter|references|bibliography/i.test(title));
  if (!body.length || body.reduce((length, section) => length + section.content.length, 0) < 500) throw new Error("The HTML does not contain usable full text.");
  return sections;
}
