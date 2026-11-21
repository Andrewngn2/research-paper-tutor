/**
 * Pure layout logic for the research PDF viewer: the vertical page stack, which pages are rendered (the
 * virtualization window), zoom steps, rotation and the canvas pixel budget. Sizes are CSS pixels.
 */
import type { Rotation } from "../../lib/anchors/coords.ts";

/** Space between pages and around the page stack. */
export const PAGE_GAP = 16;
export const PAGE_PADDING = 16;
/** Pages rendered on each side of the visible ones (plan §7.1: ±2). */
export const RENDER_BUFFER = 2;

export const ZOOM_LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3] as const;
export const MIN_ZOOM = ZOOM_LEVELS[0];
export const MAX_ZOOM = ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
/** A canvas larger than this is rendered at a lower pixel ratio; browsers fail on very large canvases. */
export const MAX_CANVAS_PIXELS = 16_777_216;

export type PageSize = { width: number; height: number };
export type PageLayout = {
  /** Top edge of each page, from the top of the scroll content. */
  tops: number[];
  heights: number[];
  totalHeight: number;
  /** The widest page, without padding. */
  maxWidth: number;
};
/** Inclusive 0-based page indices. */
export type PageRange = { first: number; last: number };
/** A scroll position that survives a zoom or rotation: a page and how far down it the view starts (0–1). */
export type ReadingPosition = { index: number; fraction: number };

export function layoutPages(sizes: readonly PageSize[], gap = PAGE_GAP, padding = PAGE_PADDING): PageLayout {
  const tops: number[] = [];
  const heights: number[] = [];
  let cursor = padding;
  let maxWidth = 0;
  sizes.forEach((size, index) => {
    if (index > 0) cursor += gap;
    tops.push(cursor);
    heights.push(size.height);
    cursor += size.height;
    maxWidth = Math.max(maxWidth, size.width);
  });
  return { tops, heights, totalHeight: cursor + padding, maxWidth };
}

/** The index of the last page whose top is at or above `y` (0 when `y` is above the first page). */
function pageAt(layout: PageLayout, y: number): number {
  let low = 0;
  let high = layout.tops.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (layout.tops[middle] <= y) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The pages that intersect `[scrollTop, scrollTop + viewportHeight)`, or `null` for an empty document. */
export function visiblePageRange(layout: PageLayout, scrollTop: number, viewportHeight: number): PageRange | null {
  const count = layout.tops.length;
  if (count === 0) return null;
  let first = pageAt(layout, scrollTop);
  // Inside the gap below a page: that page is no longer visible.
  if (layout.tops[first] + layout.heights[first] <= scrollTop && first < count - 1) first += 1;
  const last = Math.max(first, pageAt(layout, scrollTop + Math.max(0, viewportHeight) - 1e-6));
  return { first, last };
}

/** The visible pages plus `buffer` pages on each side, clamped to the document. */
export function renderWindow(visible: PageRange | null, pageCount: number, buffer = RENDER_BUFFER): PageRange | null {
  if (!visible || pageCount === 0) return null;
  return { first: Math.max(0, visible.first - buffer), last: Math.min(pageCount - 1, visible.last + buffer) };
}

/** The page the reader is on: the one under a line one third of the way down the view. */
export function currentPageIndex(layout: PageLayout, scrollTop: number, viewportHeight: number): number {
  if (layout.tops.length === 0) return 0;
  return pageAt(layout, scrollTop + Math.max(0, viewportHeight) / 3);
}

export function readingPosition(layout: PageLayout, scrollTop: number): ReadingPosition {
  if (layout.tops.length === 0) return { index: 0, fraction: 0 };
  const index = pageAt(layout, scrollTop);
  const fraction = (scrollTop - layout.tops[index]) / layout.heights[index];
  return { index, fraction: Math.min(1, Math.max(0, fraction)) };
}

export function scrollTopFor(layout: PageLayout, position: ReadingPosition): number {
  if (layout.tops.length === 0) return 0;
  const index = Math.min(Math.max(0, position.index), layout.tops.length - 1);
  return layout.tops[index] + position.fraction * layout.heights[index];
}

const EPSILON = 1e-6;

/** The next zoom level above `scale`, or `MAX_ZOOM`. Works from any scale, for example a fit-width one. */
export function zoomIn(scale: number): number {
  return ZOOM_LEVELS.find((level) => level > scale + EPSILON) ?? MAX_ZOOM;
}

/** The next zoom level below `scale`, or `MIN_ZOOM`. */
export function zoomOut(scale: number): number {
  return [...ZOOM_LEVELS].reverse().find((level) => level < scale - EPSILON) ?? MIN_ZOOM;
}

export function clampZoom(scale: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

/** The scale at which a page `widthAtScale1` CSS pixels wide (at scale 1) fills `availableWidth`, clamped. */
export function fitWidthScale(widthAtScale1: number, availableWidth: number): number {
  if (!(widthAtScale1 > 0) || !(availableWidth > 0)) return 1;
  return clampZoom(Math.floor((availableWidth / widthAtScale1) * 100) / 100);
}

/** Adds two rotations, for example the page's own `/Rotate` and the viewer's rotation. */
export function addRotation(first: Rotation, second: Rotation): Rotation {
  return toRotation(first + second);
}

/** Normalizes a multiple of 90 degrees (pdf.js `page.rotate`) to 0, 90, 180 or 270; other values become 0. */
export function toRotation(degrees: number): Rotation {
  const normalized = ((degrees % 360) + 360) % 360;
  return normalized === 90 || normalized === 180 || normalized === 270 ? normalized : 0;
}

/** The canvas pixel ratio: the device pixel ratio, lowered when the canvas would exceed `maxPixels`. */
export function canvasPixelRatio(width: number, height: number, devicePixelRatio: number, maxPixels = MAX_CANVAS_PIXELS): number {
  const wanted = devicePixelRatio > 0 ? devicePixelRatio : 1;
  const area = width * height;
  if (!(area > 0)) return wanted;
  return Math.min(wanted, Math.sqrt(maxPixels / area));
}
