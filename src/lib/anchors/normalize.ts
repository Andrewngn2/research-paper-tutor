/**
 * Text normalization for matching quotes and anchors against PDF page text (plan §7.4 rule 3, §7.6, §8.5 step 4).
 *
 * Contract (T0039 "Contract changes for T0040", items 1–2, which supersede the NFKC wording in plan §7.4):
 *
 * - Only letters and digits are kept, lowercased. Every space, punctuation mark, hyphen, soft hyphen, NBSP, quote and
 *   dash is dropped. This is required because the page-text rule (§7.3) puts a space between every pdf.js item, so
 *   "0.10" can appear as "0 . 10" and "particle-like" as "particle like".
 * - Each character is decomposed with NFKD and its combining marks are removed. This folds ligatures (ﬁ → fi),
 *   diacritics (ö → o, and the PDF form "H¨ older" → "holder"), and math alphanumerics (𝑡 → t).
 * - Line-end hyphenation ("exam-\nple") disappears as a consequence of dropping the hyphen and the newline.
 *
 * The normalization is deliberately lossy: it is for locating text, never for display. A match is mapped back to
 * the source with {@link toSourceRange}, and the caller shows or stores the source text at those offsets.
 */

/**
 * Normalized text plus, for each UTF-16 unit of `text`, the `[start, end)` UTF-16 range of the source character
 * that produced it. Invariant: `text.length === sourceStarts.length === sourceEnds.length`.
 */
export type NormalizedText = {
  text: string;
  /** `sourceStarts[i]` is the source offset of the character that produced `text[i]`. Non-decreasing. */
  sourceStarts: number[];
  /** `sourceEnds[i]` is the source offset just after that character (2 past the start for a surrogate pair). */
  sourceEnds: number[];
};

/** A half-open range of UTF-16 offsets. */
export type TextRange = { start: number; end: number };

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const COMBINING_MARKS = /\p{M}/gu;

function foldCharacter(character: string): string {
  const code = character.charCodeAt(0);
  if (code < 0x80) {
    if (code >= 0x41 && code <= 0x5a) return String.fromCharCode(code + 0x20);
    return (code >= 0x61 && code <= 0x7a) || (code >= 0x30 && code <= 0x39) ? character : "";
  }
  let folded = "";
  for (const part of character.normalize("NFKD").replace(COMBINING_MARKS, "").toLowerCase()) {
    if (LETTER_OR_DIGIT.test(part)) folded += part;
  }
  return folded;
}

/** Normalizes `source` and records where each normalized character came from. */
export function normForMatchWithMap(source: string): NormalizedText {
  let text = "";
  const sourceStarts: number[] = [];
  const sourceEnds: number[] = [];
  let offset = 0;
  for (const character of source) {
    const folded = foldCharacter(character);
    text += folded;
    // One map entry per UTF-16 unit, so `text.length === sourceStarts.length` even for astral letters.
    for (let unit = 0; unit < folded.length; unit += 1) {
      sourceStarts.push(offset);
      sourceEnds.push(offset + character.length);
    }
    offset += character.length;
  }
  return { text, sourceStarts, sourceEnds };
}

/** Lowercase letters and digits of `source`, with ligatures, diacritics and math alphanumerics folded. */
export function normForMatch(source: string): string {
  return normForMatchWithMap(source).text;
}

/**
 * Maps a non-empty `[start, end)` range of normalized text back to the smallest source range that produced it.
 * Throws a `RangeError` for an empty or out-of-bounds range.
 */
export function toSourceRange(normalized: NormalizedText, start: number, end: number): TextRange {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > normalized.text.length || start >= end) {
    throw new RangeError(`Invalid normalized range [${start}, ${end}) for length ${normalized.text.length}.`);
  }
  return { start: normalized.sourceStarts[start], end: normalized.sourceEnds[end - 1] };
}

/**
 * Finds every occurrence of `quote` in `source` after normalization and returns their source ranges, in order.
 * Occurrences may overlap. An empty normalized quote matches nothing.
 */
export function findNormalized(source: string, quote: string): TextRange[] {
  const needle = normForMatch(quote);
  if (!needle) return [];
  const haystack = normForMatchWithMap(source);
  const ranges: TextRange[] = [];
  for (let at = haystack.text.indexOf(needle); at !== -1; at = haystack.text.indexOf(needle, at + 1)) {
    ranges.push(toSourceRange(haystack, at, at + needle.length));
  }
  return ranges;
}
