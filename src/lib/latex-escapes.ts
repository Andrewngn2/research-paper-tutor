/**
 * Repairs LaTeX the model wrote with a single backslash inside JSON (T0089, shared since T0102). `JSON.parse` reads
 * `\frac`, `\beta` and `\text` as a form feed, a backspace and a tab followed by the rest of the command, so the
 * command is lost before any schema sees the text. Every model JSON parser (lessons, questions, grades) runs its
 * parsed value through `restoreUnescapedLatex`.
 */

export type LatexMapping = readonly [RegExp, string];

/** Control characters that never appear in model prose, so each one is a lost `\f`, `\b` or `\t` command. */
export const UNESCAPED_LATEX: readonly LatexMapping[] = [[/\t/g, "\\t"], [/\u0008/g, "\\b"], [/\f/g, "\\f"]];

/**
 * Newlines and carriage returns are real line breaks in prose, so only one directly before a LaTeX command name is
 * restored: `\nabla`, `\neq`, `\nu`, `\rho`, `\right` and the like, each a whole command (not a prefix of a word).
 */
export const UNESCAPED_LATEX_COMMAND_BREAKS: readonly LatexMapping[] = [
  [/\n(?=(?:abla|eq|u|ot|i|e|ewline|leq|geq|mid|parallel|subset|subseteq|supset|exists|eg|orm|onumber)(?![A-Za-z]))/g, "\\n"],
  [/\r(?=(?:ho|ight|angle|ceil|floor|m|ightarrow|Rightarrow)(?![A-Za-z]))/g, "\\r"],
];

/** For quote matching only: any newline or carriage return before a letter, tried after the safer forms. */
export const UNESCAPED_LATEX_BREAKS: readonly LatexMapping[] = [[/\n(?=[A-Za-z])/g, "\\n"], [/\r(?=[A-Za-z])/g, "\\r"]];

export function restoreLatex(value: string, mappings: readonly LatexMapping[]): string {
  return mappings.reduce((text, [pattern, command]) => text.replace(pattern, command), value);
}

/** Restores lost LaTeX commands in every string of parsed model JSON, before a schema trims or checks them. */
export function restoreUnescapedLatex(value: unknown): unknown {
  if (typeof value === "string") return restoreLatex(restoreLatex(value, UNESCAPED_LATEX), UNESCAPED_LATEX_COMMAND_BREAKS);
  if (Array.isArray(value)) return value.map(restoreUnescapedLatex);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, restoreUnescapedLatex(item)]));
  return value;
}
