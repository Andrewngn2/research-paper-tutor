/**
 * Splitting text into prose and delimited math (T0059), with no KaTeX dependency, so plain-text callers such as
 * the research library list (F106) do not load the renderer. The rules are documented in `math-render.ts`, which
 * re-exports everything here.
 */
import { latexGlyphText } from "./latex-glyphs.ts";

export type MathSegment =
  | { kind: "text"; text: string }
  /** `source` is the text exactly as written, delimiters included; `latex` is what is inside them. */
  | { kind: "math"; latex: string; display: boolean; source: string };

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

/**
 * Text with its delimited math reduced to plain characters, for places that cannot render math: accessible names and
 * plain-text lists (F106). Delimiters, braces, `_` and `^` go; commands become the symbols PDF text shows.
 */
export function mathToPlainText(text: string): string {
  return segmentMath(text).map((segment) => segment.kind === "text"
    ? segment.text
    : latexGlyphText(segment.latex).replace(/[{}]/g, "").replace(/[_^]/g, " ").replace(/\s+/g, " ").trim()).join("");
}

/**
 * A title for display: {@link mathToPlainText}, and bare commands too (`iso-\mu/T`), which the arXiv HTML parser
 * leaves when it replaces a heading's `<math>` with its LaTeX (F106).
 */
export function plainTitle(title: string): string {
  const plain = mathToPlainText(title);
  return /\\[a-zA-Z]/.test(plain) ? latexGlyphText(plain).replace(/\s+/g, " ").trim() : plain;
}
