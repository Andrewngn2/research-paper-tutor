/**
 * Verbatim-quote matching that tolerates PDF text-extraction artefacts (F032, T0082).
 *
 * A quote must still be one contiguous run of the source's words, with the same letters, digits and case. Only the
 * characters between words are ignored, so line-end hyphens, spaces that pdf.js leaves before punctuation, ligatures
 * and soft hyphens no longer reject a correctly copied quote.
 */

/** Joins a word that PDF extraction split with a hyphen at the end of a line (`mo-\nments` → `moments`). */
const LINE_WRAPPED_HYPHEN = /([\p{L}\p{N}])[-‐‑]\s*\n\s*(?=[\p{L}\p{N}])/gu;

/** NFKC (ligatures), no soft hyphens, and every run of non-letter, non-digit characters as one space. Case is kept. */
function normalizeForMatch(text: string): string {
  return text.normalize("NFKC").replace(/­/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * True when `quote` appears in `source` after normalization, and its normalized form has at least `minLength`
 * characters. A line-wrapped hyphen is tried both joined and kept, because it may split a word or end a compound.
 */
export function textContainsQuote(source: string, quote: string, minLength = 1): boolean {
  const needle = normalizeForMatch(quote);
  if (needle.length < Math.max(1, minLength)) return false;
  return [source, source.replace(LINE_WRAPPED_HYPHEN, "$1")].some((form) => normalizeForMatch(form).includes(needle));
}
