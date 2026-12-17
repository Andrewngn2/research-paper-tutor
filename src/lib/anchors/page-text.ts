/**
 * The page text stream (plan §7.3): the single definition of the text that every stored offset points into.
 *
 * The server builds it at ingestion from `getTextContent()` with the pinned `pdfjs-dist` version and stores it as
 * `document_pages.text`. The browser builds the identical stream from the same `getTextContent()` result it passes
 * to `TextLayer`. T0039 measured byte-identical output on 255 of 255 pages for pdfjs-dist 6.4.299, and T0122 measured
 * it again for 6.5.438, whose page text also equals 6.4.299's on all 273 pages it compared. Both sides therefore
 * record the extractor version {@link PAGE_TEXT_VERSION} with `pdfjs-<version>/`.
 */

/** The page-text rule version, the `pt-v1` part of `extractorVersion = "pdfjs-<version>/pt-v1"`. */
export const PAGE_TEXT_VERSION = "pt-v1";

/** The fields of a pdf.js `TextItem` this module relies on (a structural subset; pdf.js types are not imported). */
export type PdfTextItemLike = {
  str: string;
  hasEOL: boolean;
  transform: readonly number[];
  width: number;
  height: number;
};

/** A pdf.js `TextMarkedContent` entry (`includeMarkedContent: true`). It has no `str` and adds no text. */
export type PdfMarkedContentLike = { type: string; id?: string; str?: undefined };

export type PdfTextContentItem = PdfTextItemLike | PdfMarkedContentLike;

export type PageText = {
  /** Every `str` in content order, each followed by `"\n"` when `hasEOL` and `" "` otherwise. */
  text: string;
  /**
   * `itemStarts[i]` is the offset in `text` where the i-th item **that has `str`** begins.
   *
   * Invariant (measured in T0039): pdf.js `TextLayer.textDivs[i]` corresponds to that same i-th item, including
   * items whose `str` is empty. pdf.js creates a div for an empty item but does not attach it to the DOM, so a
   * selection never lands in one. A DOM position `(textDivs[i], charOffset)` is therefore page offset
   * `itemStarts[i] + charOffset`. Marked-content entries get no index.
   */
  itemStarts: number[];
};

function hasStr(item: PdfTextContentItem): item is PdfTextItemLike {
  return typeof item.str === "string";
}

/** Builds the page text stream from a pdf.js `getTextContent().items` array. Pure and deterministic. */
export function buildPageText(items: readonly PdfTextContentItem[]): PageText {
  let text = "";
  const itemStarts: number[] = [];
  for (const item of items) {
    if (!hasStr(item)) continue;
    itemStarts.push(text.length);
    text += item.str + (item.hasEOL ? "\n" : " ");
  }
  return { text, itemStarts };
}

const UNSTORABLE = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * The page text as it is stored (`document_pages.text`, T0046): the stream with every U+0000 and every unpaired
 * surrogate replaced by U+FFFD. PostgreSQL text and jsonb cannot hold either, and pdf.js emits U+0000 for some math
 * glyphs. Each replacement is one UTF-16 unit for one, so every offset, item start and line box is unchanged, and
 * `normForMatch` drops both characters, so quote matching is unaffected. Compare a browser stream with stored text
 * (or hash it) only after applying this.
 */
export function toStoredPageText(text: string): string {
  return text.replace(UNSTORABLE, "\uFFFD");
}
