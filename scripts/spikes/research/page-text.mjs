/**
 * T0039 throwaway: the plan §7.3 page-text rule, shared by the Node script and the browser harness.
 * Concatenate item.str in content order, then "\n" after an item with hasEOL and " " otherwise
 * (the rule src/lib/pdf-extraction.ts uses). Items without `str` (marked content) are skipped.
 */
export function buildPageText(items) {
  let text = "";
  const itemStarts = [];
  const itemIndexes = [];
  items.forEach((item, index) => {
    if (typeof item.str !== "string") return;
    itemStarts.push(text.length);
    itemIndexes.push(index);
    text += item.str;
    text += item.hasEOL ? "\n" : " ";
  });
  return { text, itemStarts, itemIndexes };
}

/**
 * Lowercased letters and digits only, with diacritics folded (PDFs often emit "H¨ older" for
 * "Hölder"), and a map from each kept character back to its source offset.
 */
export function compactWithMap(text) {
  let compact = "";
  const offsets = [];
  for (let offset = 0; offset < text.length; offset += 1) {
    const expanded = text[offset].normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
    for (const character of expanded) {
      if (/[\p{L}\p{N}]/u.test(character)) {
        compact += character;
        offsets.push(offset);
      }
    }
  }
  return { compact, offsets };
}

export function compact(text) {
  return compactWithMap(text).compact;
}
