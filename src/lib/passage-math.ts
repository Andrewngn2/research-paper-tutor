/**
 * Math in stored paper passages (T0101). The arXiv HTML importer keeps each formula's LaTeX but drops its
 * delimiters, and LaTeXML lays out display equations as tables, which the importer serializes as ` | ` cell lines
 * with the equation number in the last cell. The stored text cannot change (it is hashed into the paper id, F141),
 * so this module finds that math at display time:
 *
 * - **Display equations:** a run of lines that start with `|`, whose non-empty cells are all formulas or an
 *   equation number such as `(3)`. Cells up to each number form one formula. A run with any word cell (a data
 *   table) stays text.
 * - **Inline math:** a whitespace-separated token with a `\command`, `\_`, `_{` or `^{`, minus surrounding
 *   punctuation and wrapping parentheses. A token with an unclosed `{` extends over the next tokens on its line.
 * - **Delimited math** (`$…$`, `\(…\)` and the rest) is found first, by `segmentMath`.
 *
 * Joining every segment's `text` or `source` gives the stored text back exactly, so selections can copy the source.
 * Nothing here renders: KaTeX decides later, and whatever it can't parse is shown as the source.
 */
import { segmentMath } from "./math-segments.ts";

export type PassageSegment =
  | { kind: "text"; text: string }
  /** `source` is the stored text this formula came from; `label` is a display equation's number, like "(3)". */
  | { kind: "math"; latex: string; display: boolean; label: string | null; source: string };

const CELL_LINE = /^[ \t]*\|/;
const EQUATION_NUMBER = /^\(\d+[a-z]?\)$/;
/** A display cell that reads as a formula: LaTeX, a sub- or superscript, or a relation or sum sign. */
const FORMULA_CELL = /\\[A-Za-z]|\\_|[_^]|[=<>+]/;
/** A prose token that can only be LaTeX: a command, an escaped underscore, or a braced sub- or superscript. */
const INLINE_SIGNAL = /\\[A-Za-z]+|\\_|[_^]\{/;
const TRAILING_PUNCTUATION = /[.,;:!?]$/;
/** A token that can continue a formula after an unclosed `(`: a one- or two-character symbol, LaTeX, or an operator. */
const MATH_LIKE_TOKEN = /^[A-Za-z0-9]{1,2}[)\]}.,;:]*$|\\[A-Za-z_]|[_^]\{|[=+*/<>]/;
/** How many following tokens an unclosed `{` or `(` may pull in. */
const MAX_TOKEN_JOIN = 12;

type Line = { text: string; start: number; end: number };

function lines(text: string): Line[] {
  const out: Line[] = [];
  let start = 0;
  for (const piece of text.split("\n")) {
    out.push({ text: piece, start, end: start + piece.length });
    start += piece.length + 1;
  }
  return out;
}

const cellsOf = (line: string) => line.split("|").slice(1).map((cell) => cell.trim());

/** The display formulas in a run of cell lines, or null when it is a data table. */
function equationsIn(run: Line[], source: string): PassageSegment[] | null {
  const cells = run.flatMap((line) => cellsOf(line.text)).filter(Boolean);
  if (!cells.some((cell) => !EQUATION_NUMBER.test(cell)) || !cells.every((cell) => EQUATION_NUMBER.test(cell) || FORMULA_CELL.test(cell))) return null;
  // Each equation runs from its first line through the line holding its number; lines after the last number join
  // a final unnumbered equation if they hold a formula, or the previous equation if they are empty padding.
  type Equation = { first: Line; last: Line; latex: string[]; label: string | null };
  const equations: Equation[] = [];
  let open: Equation | null = null;
  for (const line of run) {
    open ??= { first: line, last: line, latex: [], label: null };
    open.last = line;
    for (const cell of cellsOf(line.text).filter(Boolean)) {
      if (EQUATION_NUMBER.test(cell)) open.label = cell;
      else open.latex.push(cell);
    }
    if (open.label) { equations.push(open); open = null; }
  }
  if (open && (open.latex.length || !equations.length)) equations.push(open);
  else if (open) equations[equations.length - 1].last = open.last;

  const segments: PassageSegment[] = [];
  let cursor = run[0].start;
  for (const { first, last, latex, label } of equations) {
    if (first.start > cursor) segments.push({ kind: "text", text: source.slice(cursor, first.start) });
    const lineText = source.slice(first.start, last.end);
    segments.push(latex.length ? { kind: "math", latex: latex.join(" "), display: true, label, source: lineText } : { kind: "text", text: lineText });
    cursor = last.end;
  }
  return segments;
}

/** Strips trailing punctuation, then parentheses or brackets that wrap the whole token. */
function trimToken(token: string): { lead: number; trail: number } {
  let lead = 0;
  let trail = token.length;
  for (;;) {
    const before = [lead, trail];
    while (trail > lead && TRAILING_PUNCTUATION.test(token.slice(lead, trail))) trail -= 1;
    const core = token.slice(lead, trail);
    if (wraps(core, "(", ")") || wraps(core, "[", "]")) { lead += 1; trail -= 1; }
    else if (core.endsWith(")") && count(core, "(") < count(core, ")")) trail -= 1;
    else if (core.startsWith("(") && count(core, "(") > count(core, ")")) lead += 1;
    if (before[0] === lead && before[1] === trail) return { lead, trail };
  }
}

const count = (text: string, char: string) => text.split(char).length - 1;

/** True when `open` at the start is closed by `close` at the very end. */
function wraps(core: string, open: string, close: string): boolean {
  if (core.length < 2 || !core.startsWith(open) || !core.endsWith(close)) return false;
  let depth = 0;
  for (let index = 0; index < core.length; index += 1) {
    if (core[index] === open) depth += 1;
    else if (core[index] === close) depth -= 1;
    if (depth === 0 && index < core.length - 1) return false;
  }
  return depth === 0;
}

const braceBalance = (text: string) => count(text.replace(/\\[{}]/g, ""), "{") - count(text.replace(/\\[{}]/g, ""), "}");

/** Bare LaTeX inside prose. */
function inlineMath(text: string): PassageSegment[] {
  const segments: PassageSegment[] = [];
  const tokens = [...text.matchAll(/\S+/g)].map((match) => ({ start: match.index, end: match.index + match[0].length }));
  let cursor = 0;
  for (let index = 0; index < tokens.length; index += 1) {
    let { start, end } = tokens[index];
    // An unclosed brace or parenthesis means the formula had spaces in it (`O(n^{2}\cdot d)`): take the next tokens
    // on this line until it closes. Inside a brace any token belongs; after a parenthesis only math-like tokens do,
    // so prose such as "(\beta_{1}=0.9 and more)" never pulls words in.
    let joined = index;
    while (joined + 1 < tokens.length && joined - index < MAX_TOKEN_JOIN && !text.slice(end, tokens[joined + 1].start).includes("\n")) {
      const current = text.slice(start, end);
      const next = text.slice(tokens[joined + 1].start, tokens[joined + 1].end);
      const openBrace = braceBalance(current) > 0;
      const openParen = INLINE_SIGNAL.test(current) && count(current, "(") > count(current, ")") && MATH_LIKE_TOKEN.test(next);
      if (!openBrace && !openParen) break;
      joined += 1;
      end = tokens[joined].end;
    }
    const token = text.slice(start, end);
    const { lead, trail } = trimToken(token);
    const latex = token.slice(lead, trail);
    if (!INLINE_SIGNAL.test(latex) || braceBalance(latex) !== 0) continue;
    start += lead;
    if (start > cursor) segments.push({ kind: "text", text: text.slice(cursor, start) });
    segments.push({ kind: "math", latex, display: false, label: null, source: latex });
    cursor = start + latex.length;
    index = joined;
  }
  if (cursor < text.length) segments.push({ kind: "text", text: text.slice(cursor) });
  return segments;
}

/** Delimited math first, then bare LaTeX in the prose between it. */
function proseMath(text: string): PassageSegment[] {
  return segmentMath(text).flatMap((segment): PassageSegment[] => segment.kind === "math"
    ? [{ kind: "math", latex: segment.latex, display: segment.display, label: null, source: segment.source }]
    : inlineMath(segment.text));
}

/** Splits a stored passage into prose and math, in order. */
export function passageSegments(text: string): PassageSegment[] {
  const all = lines(text);
  const segments: PassageSegment[] = [];
  let cursor = 0;
  for (let index = 0; index < all.length; index += 1) {
    if (!CELL_LINE.test(all[index].text)) continue;
    let last = index;
    while (last + 1 < all.length && CELL_LINE.test(all[last + 1].text)) last += 1;
    const run = all.slice(index, last + 1);
    const equations = equationsIn(run, text);
    if (equations) {
      segments.push(...proseMath(text.slice(cursor, run[0].start)));
      segments.push(...equations);
      cursor = run[run.length - 1].end;
    }
    index = last;
  }
  segments.push(...proseMath(text.slice(cursor)));
  return segments.filter((segment) => segment.kind === "math" || segment.text.length > 0);
}
