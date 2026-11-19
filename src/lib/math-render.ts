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

export type MathSegment =
  | { kind: "text"; text: string }
  /** `source` is the text exactly as written, delimiters included; `latex` is what is inside them. */
  | { kind: "math"; latex: string; display: boolean; source: string };

export type MathRender = { ok: true; html: string } | { ok: false; reason: "too_long" | "invalid" };

type MathMatch = { latex: string; display: boolean; end: number };

const isSpace = (char: string | undefined) => char !== undefined && /\s/.test(char);
const isDigit = (char: string | undefined) => char !== undefined && char >= "0" && char <= "9";

/** A paired delimiter such as `$$…$$` or `\[…\]` at `start`, with non-blank content. */
function pairedAt(text: string, start: number, open: string, close: string, display: boolean): MathMatch | null {
  if (!text.startsWith(open, start)) return null;
  const closeAt = text.indexOf(close, start + open.length);
  if (closeAt === -1) return null;
  const latex = text.slice(start + open.length, closeAt);
  return latex.trim() ? { latex, display, end: closeAt + close.length } : null;
}

/** Inline `$…$` at `start` under the Pandoc rule. */
function dollarAt(text: string, start: number): MathMatch | null {
  if (text[start] !== "$" || text[start + 1] === "$" || text[start + 1] === undefined || isSpace(text[start + 1])) return null;
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\n") return null;
    if (char === "\\") {
      index += 1;
      continue;
    }
    // The next unescaped `$` closes the formula or, if it can't (`$5 and $10`, or the start of `$$`), means none.
    if (char === "$") {
      const closes = !isSpace(text[index - 1]) && !isDigit(text[index + 1]) && text[index + 1] !== "$";
      return closes ? { latex: text.slice(start + 1, index), display: false, end: index + 1 } : null;
    }
  }
  return null;
}

function mathAt(text: string, start: number): MathMatch | null {
  return pairedAt(text, start, "$$", "$$", true)
    ?? pairedAt(text, start, "\\[", "\\]", true)
    ?? pairedAt(text, start, "\\(", "\\)", false)
    ?? dollarAt(text, start);
}

/** Splits text into prose and math, in order. Joining every segment's `text` or `source` gives the input back. */
export function segmentMath(text: string): MathSegment[] {
  const segments: MathSegment[] = [];
  let prose = "";
  let index = 0;
  while (index < text.length) {
    const match = mathAt(text, index);
    if (match) {
      if (prose) segments.push({ kind: "text", text: prose });
      prose = "";
      segments.push({ kind: "math", latex: match.latex, display: match.display, source: text.slice(index, match.end) });
      index = match.end;
    } else if (text[index] === "\\" && text[index + 1] === "$") {
      prose += "\\$";
      index += 2;
    } else {
      prose += text[index];
      index += 1;
    }
  }
  if (prose) segments.push({ kind: "text", text: prose });
  return segments;
}

/** True when the text holds any delimited math. */
export function hasMath(text: string): boolean {
  return segmentMath(text).some((segment) => segment.kind === "math");
}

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
