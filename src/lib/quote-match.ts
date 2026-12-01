/**
 * Verbatim-quote matching that tolerates PDF text-extraction artefacts (F032, T0082).
 *
 * A quote must still be one contiguous run of the source's words, with the same letters, digits and case. Only the
 * characters between words are ignored, so line-end hyphens, spaces that pdf.js leaves before punctuation, ligatures
 * and soft hyphens no longer reject a correctly copied quote.
 */

/** Joins a word that PDF extraction split with a hyphen at the end of a line (`mo-\nments` → `moments`). */
const LINE_WRAPPED_HYPHEN = /([\p{L}\p{N}])[-‐‑]\s*\n\s*(?=[\p{L}\p{N}])/gu;

/**
 * LaTeX commands that only change how math looks, never what it says (F142). Section text keeps math as LaTeX, and a
 * model quoting it often swaps `\mathrm{head}` for `\text{head}` or drops `\displaystyle`. Symbol commands such as
 * `\alpha` or `\in` are kept, because they carry meaning. The cost: a font change that does carry meaning in some papers
 * (`\mathbb{R}` vs `\mathcal{R}`, a bold vector `\mathbf{x}` vs `x`) is no longer told apart, in line with operators,
 * which matching already ignores (`a + b` matches `a - b`).
 */
const LATEX_FORMATTING = /\\(?:displaystyle|textstyle|scriptstyle|scriptscriptstyle|text|textrm|textit|textbf|textsf|texttt|textup|textsc|emph|mathrm|mathit|mathbf|mathsf|mathtt|mathcal|mathbb|mathfrak|mathscr|operatorname|boldsymbol|bm|rm|it|bf|left|middle|right|biggl|biggr|Biggl|Biggr|bigg|Bigg|bigl|bigr|Bigl|Bigr|big|Big|quad|qquad)(?![A-Za-z])/g;

/** NFKC (ligatures), no soft hyphens or LaTeX formatting commands, and every run of non-letter, non-digit characters as one space. Case is kept. */
function normalizeForMatch(text: string): string {
  return text.normalize("NFKC").replace(/­/gu, "").replace(LATEX_FORMATTING, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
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
