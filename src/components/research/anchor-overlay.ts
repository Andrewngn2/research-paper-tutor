/**
 * Anchor → overlay geometry for the research PDF viewer. Anchors store U-space rects only (plan §7.2, §7.4); these
 * functions project them to viewport pixels with `anchors/coords.ts` at render time and choose where to scroll.
 */
import { rectUToV, type Rect, type ViewportSpec } from "../../lib/anchors/coords.ts";
import type { PdfAnchor } from "../../lib/research/contracts.ts";

/** The 1-based pages an anchor touches, ascending and without repeats. */
export function anchorPages(anchor: PdfAnchor): number[] {
  if (anchor.type === "pdf_region") return [anchor.page];
  return [...new Set(anchor.segments.map((segment) => segment.page))].sort((first, second) => first - second);
}

/** The anchor's U-space rects on one page (text quads, or the region rect). */
export function anchorRectsOnPage(anchor: PdfAnchor, page: number): Rect[] {
  if (anchor.type === "pdf_region") return anchor.page === page ? [anchor.rect] : [];
  return anchor.segments.filter((segment) => segment.page === page).flatMap((segment) => segment.quads);
}

/** The anchor's rects on one page in viewport pixels (page-relative, origin top-left), for an SVG overlay. */
export function overlayRects(anchor: PdfAnchor, page: number, viewport: ViewportSpec): Rect[] {
  return anchorRectsOnPage(anchor, page).map((rect) => rectUToV(rect, viewport));
}

/** The smallest rect containing every rect, or `null` for none. */
export function unionRect(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  return [
    Math.min(...rects.map((rect) => rect[0])),
    Math.min(...rects.map((rect) => rect[1])),
    Math.max(...rects.map((rect) => rect[2])),
    Math.max(...rects.map((rect) => rect[3])),
  ];
}

/** An anchor belongs to the open file only when it was made against the same bytes (plan §5.3). */
export function anchorMatchesFile(anchor: PdfAnchor, pdfSha256: string): boolean {
  return anchor.pdfSha256 === pdfSha256.toLowerCase();
}

export type ScrollTarget = { top: number; left: number };
export type Box = { width: number; height: number };

/** Space kept between the target and the scroll container's edge. */
export const SCROLL_MARGIN = 16;

/**
 * Where to scroll so that `target` (V-space, relative to its page) is in view: its top edge a third of the way down
 * the container, or the whole rect centered when that leaves it partly hidden; horizontally centered when it fits,
 * otherwise its left edge at the margin. `pageOrigin` is the page's offset in the scroll content. Never negative;
 * the browser clamps the far end.
 */
export function scrollTargetFor(target: Rect, pageOrigin: ScrollTarget, container: Box): ScrollTarget {
  const [x0, y0, x1, y1] = target;
  const width = x1 - x0;
  const height = y1 - y0;
  const upper = Math.max(SCROLL_MARGIN, container.height / 3);
  const verticalGap = height + upper + SCROLL_MARGIN <= container.height ? upper : Math.max(SCROLL_MARGIN, (container.height - height) / 2);
  const top = pageOrigin.top + y0 - verticalGap;
  const left = width + 2 * SCROLL_MARGIN <= container.width
    ? pageOrigin.left + x0 - (container.width - width) / 2
    : pageOrigin.left + x0 - SCROLL_MARGIN;
  return { top: Math.max(0, top), left: Math.max(0, left) };
}
