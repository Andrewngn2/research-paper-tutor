/** Display-only helpers for saved paper names and timestamps. They never change stored data. */
import { plainTitle } from "./math-segments.ts";

export type PaperDisplayName = { title: string; detail: string | null };

const ARXIV_SUFFIX = /^(.+?)\s+—\s+((?:\d{4}\.\d{4,5}|[a-z][a-z.-]*(?:\.[A-Z]{2})?\/\d{7})(?:v[1-9]\d*)?)$/;

/** Splits "Title — 2401.12345v2" into a title and an arXiv detail; strips ".pdf" from uploaded filenames. */
export function paperDisplayName(filename: string): PaperDisplayName {
  const trimmed = filename.trim();
  const arxiv = trimmed.match(ARXIV_SUFFIX);
  if (arxiv) return { title: plainTitle(arxiv[1]), detail: `arXiv:${arxiv[2]}` };
  const withoutExtension = trimmed.replace(/\.pdf$/i, "");
  return { title: plainTitle(withoutExtension || trimmed), detail: /\.pdf$/i.test(trimmed) ? "Uploaded PDF" : null };
}

/** One line for hover text and labels: the plain title and its detail ("Title — arXiv:2609.00558v1"). */
export function paperDisplayLabel(filename: string): string {
  const { title, detail } = paperDisplayName(filename);
  return detail ? `${title} — ${detail}` : title;
}

/**
 * Saved section titles with their math as plain symbols (F106). Papers imported before the fix keep LaTeX such as
 * `iso-\mu/T` in stored titles; ids and content are unchanged, so progress and grading still match.
 */
export function withPlainSectionTitles<T extends { title: string }>(sections: readonly T[]): T[] {
  return sections.map((section) => {
    const title = plainTitle(section.title);
    return title && title !== section.title ? { ...section, title } : section;
  });
}

/** A line made only of placeholders, which a figure with several panels or a table of images repeats (`Refer to captionRefer to caption`, ` | Refer to caption | Refer to caption`). */
const PLACEHOLDER_LINE = /^[ \t|]*refer to caption(?:[ \t|]*refer to caption)*[ \t|]*(?:\n|$)/gim;

/**
 * Section text without arXiv's "Refer to caption" image placeholders (F141), applied when a paper is loaded. The stored
 * text keeps them, because a paper's id is a hash of its imported text, and changing the importer would make a
 * re-import create a second copy. Only whole placeholder lines go; a section that would be left empty is kept as it is.
 */
export function withoutImagePlaceholders<T extends { content: string }>(sections: readonly T[]): T[] {
  return sections.map((section) => {
    if (!/refer to caption/i.test(section.content)) return section;
    // Removing a line between two blank lines leaves three line breaks; collapse those and the trailing break.
    const content = section.content.replace(PLACEHOLDER_LINE, "").replace(/\n{3,}/g, "\n\n").replace(/\n+$/, "");
    return content && content !== section.content ? { ...section, content } : section;
  });
}

/** A line holding only empty LaTeXML table cells, such as " |" or " | | ". */
const EMPTY_CELL_LINE = /^[ \t]*\|(?:[ \t]*\|)*[ \t]*$/;

/**
 * Section text without trailing empty LaTeXML cell lines (T0103, F162): a table after the abstract left the Abstract
 * ending in " |". Applied at load time like {@link withoutImagePlaceholders}, for the same reason; a section that would be
 * left empty is kept as it is.
 */
export function withoutTrailingCellLines<T extends { content: string }>(sections: readonly T[]): T[] {
  return sections.map((section) => {
    const lines = section.content.split("\n");
    let end = lines.length;
    while (end > 0 && (EMPTY_CELL_LINE.test(lines[end - 1]) || (lines[end - 1].trim() === "" && end < lines.length))) end -= 1;
    if (end === lines.length) return section;
    const content = lines.slice(0, end).join("\n").replace(/\s+$/, "");
    return content ? { ...section, content } : section;
  });
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 60 * 60_000],
  ["month", 30 * 24 * 60 * 60_000],
  ["week", 7 * 24 * 60 * 60_000],
  ["day", 24 * 60 * 60_000],
  ["hour", 60 * 60_000],
  ["minute", 60_000],
];

/** "5 minutes ago", "yesterday", "3 weeks ago"; "just now" under a minute. */
export function formatRelativeTime(iso: string, now: Date = new Date()): string {
  const elapsed = now.getTime() - new Date(iso).getTime();
  if (!Number.isFinite(elapsed)) return "";
  if (Math.abs(elapsed) < 60_000) return "just now";
  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, size] of UNITS) {
    if (Math.abs(elapsed) >= size) return format.format(-Math.round(elapsed / size), unit);
  }
  return "just now";
}
