/** Display-only helpers for saved paper names and timestamps. They never change stored data. */

export type PaperDisplayName = { title: string; detail: string | null };

const ARXIV_SUFFIX = /^(.+?)\s+—\s+((?:\d{4}\.\d{4,5}|[a-z][a-z.-]*(?:\.[A-Z]{2})?\/\d{7})(?:v[1-9]\d*)?)$/;

/** Splits "Title — 2401.12345v2" into a title and an arXiv detail; strips ".pdf" from uploaded filenames. */
export function paperDisplayName(filename: string): PaperDisplayName {
  const trimmed = filename.trim();
  const arxiv = trimmed.match(ARXIV_SUFFIX);
  if (arxiv) return { title: arxiv[1], detail: `arXiv:${arxiv[2]}` };
  const withoutExtension = trimmed.replace(/\.pdf$/i, "");
  return { title: withoutExtension || trimmed, detail: /\.pdf$/i.test(trimmed) ? "Uploaded PDF" : null };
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
