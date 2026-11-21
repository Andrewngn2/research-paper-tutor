/**
 * Math in research answers (T0059; plan §11 "LLM output → frontend", G6): split model text into prose and
 * delimited LaTeX, and render one LaTeX string with KaTeX under safe options.
 *
 * - Only delimited math is math: `$…$`, `$$…$$`, `\(…\)` and `\[…\]`, the forms the answer prompt and the support
 *   check (`latexFragments` in `research/citations.ts`) use. Everything else stays prose, shown as React text.
 * - A single `$` follows the Pandoc rule so prices are not math: the opening `$` has a non-space after it, the
 *   closing `$` has a non-space before it and no digit or `$` after it, and both are on one line. Only the next
 *   unescaped `$` can close, so `$5 and $10` stays prose. `\$` is never a delimiter.
 * - KaTeX runs with `trust: false` (no `\href`, `\url`, `\includegraphics`, `\html…`), `strict: "warn"`, bounded
 *   sizes and macro expansion, and `throwOnError: true`, so any failure is caught and the caller shows the source.
 *   Its HTML is the only HTML the workspace injects; KaTeX escapes every piece of source text it puts there.
 */
import katex, { type KatexOptions } from "katex";

export { hasMath, mathToPlainText, segmentMath, type MathSegment } from "./math-segments.ts";

/** Longer LaTeX is shown as source, not rendered: it bounds the work one formula can cause. */
export const MAX_LATEX_CHARS = 2000;

export const KATEX_OPTIONS = Object.freeze({
  trust: false,
  strict: "warn",
  /** In ems: caps `\rule`, `\kern` and other user-specified sizes. */
  maxSize: 10,
  /** Caps macro expansion (KaTeX's default is 1000), so `\def` bombs fail fast. */
  maxExpand: 500,
  throwOnError: true,
  /** MathML (with the source in an `application/x-tex` annotation) for screen readers, HTML for the eye. */
  output: "htmlAndMathml",
}) satisfies Readonly<KatexOptions>;

export type MathRender = { ok: true; html: string } | { ok: false; reason: "too_long" | "invalid" };

/** KaTeX's HTML for one formula, or why the caller must show the source instead. Never throws. */
export function renderLatex(latex: string, display: boolean): MathRender {
  if (latex.length > MAX_LATEX_CHARS) return { ok: false, reason: "too_long" };
  try {
    // A fresh options object per call: KaTeX keeps `\gdef` macros in `macros`, so nothing leaks between formulas.
    return { ok: true, html: katex.renderToString(latex, { ...KATEX_OPTIONS, displayMode: display, macros: {} }) };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}
