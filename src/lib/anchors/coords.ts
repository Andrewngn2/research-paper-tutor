/**
 * The one module that converts between coordinate spaces (plan §7.2). Pure; shared by browser and server.
 *
 * - **U, PDF user space (canonical):** points, origin at the bottom-left of the page view box as pdf.js reports it
 *   (`page.view`), unrotated, y up. Everything stored (element boxes, line boxes, anchor quads, region rects) is in U.
 * - **V, viewport space:** CSS pixels of a pdf.js `PageViewport(scale, rotation)`, origin top-left, y down. Used only
 *   for rendering and for reading a selection; never stored.
 *
 * The matrix reproduces pdf.js `PageViewport` (pdfjs-dist 6.5.438, as in 6.4.299) with `offsetX = offsetY = 0`
 * and `dontFlip = false`, so `uToV` equals `viewport.convertToViewportPoint` and `vToU` equals
 * `viewport.convertToPdfPoint`. Because stored values never contain pixels, zoom, rotation, devicePixelRatio and
 * re-renders cannot change what an anchor points to.
 */

export type Rotation = 0 | 90 | 180 | 270;
export type Point = readonly [x: number, y: number];
/** `[x0, y0, x1, y1]` with `x0 <= x1` and `y0 <= y1` (in V, y0 is the top edge; in U, y0 is the bottom edge). */
export type Rect = readonly [x0: number, y0: number, x1: number, y1: number];
/** An affine matrix `[a, b, c, d, e, f]`: `x' = a·x + c·y + e`, `y' = b·x + d·y + f`. */
export type Matrix = readonly [number, number, number, number, number, number];

export type ViewportSpec = {
  /** The page view box in U, `[x0, y0, x1, y1]` (pdf.js `page.view`). */
  viewBox: Rect;
  /** CSS pixels per PDF point; must be positive. */
  scale: number;
  /** The viewport's total rotation: the page's own `/Rotate` plus any rotation the viewer applies, mod 360. */
  rotation: Rotation;
  /** pdf.js multiplies `scale` by the page's `/UserUnit`; 1 for almost every PDF. */
  userUnit?: number;
};

const ROTATION_AXES: Record<Rotation, readonly [number, number, number, number]> = {
  0: [1, 0, 0, -1],
  90: [0, 1, 1, 0],
  180: [-1, 0, 0, 1],
  270: [0, -1, -1, 0],
};

/** The U→V matrix of a viewport. Throws a `RangeError` for a non-positive scale or an empty view box. */
export function viewportMatrix({ viewBox, scale, rotation, userUnit = 1 }: ViewportSpec): Matrix {
  const [x0, y0, x1, y1] = viewBox;
  const effectiveScale = scale * userUnit;
  if (!(effectiveScale > 0) || !(x1 > x0) || !(y1 > y0)) {
    throw new RangeError("A viewport needs a positive scale and a non-empty view box.");
  }
  const [a, b, c, d] = ROTATION_AXES[rotation];
  const centerX = (x0 + x1) / 2;
  const centerY = (y0 + y1) / 2;
  const swapsAxes = a === 0;
  const offsetX = (swapsAxes ? centerY - y0 : centerX - x0) * effectiveScale;
  const offsetY = (swapsAxes ? centerX - x0 : centerY - y0) * effectiveScale;
  return [
    a * effectiveScale,
    b * effectiveScale,
    c * effectiveScale,
    d * effectiveScale,
    offsetX - a * effectiveScale * centerX - c * effectiveScale * centerY,
    offsetY - b * effectiveScale * centerX - d * effectiveScale * centerY,
  ];
}

/** The viewport's size in CSS pixels (width and height swap at 90° and 270°). */
export function viewportSize({ viewBox, scale, rotation, userUnit = 1 }: ViewportSpec): { width: number; height: number } {
  const pageWidth = (viewBox[2] - viewBox[0]) * scale * userUnit;
  const pageHeight = (viewBox[3] - viewBox[1]) * scale * userUnit;
  return rotation === 90 || rotation === 270
    ? { width: pageHeight, height: pageWidth }
    : { width: pageWidth, height: pageHeight };
}

function apply([a, b, c, d, e, f]: Matrix, [x, y]: Point): Point {
  return [a * x + c * y + e, b * x + d * y + f];
}

function applyInverse([a, b, c, d, e, f]: Matrix, [x, y]: Point): Point {
  const determinant = a * d - b * c;
  return [(d * (x - e) - c * (y - f)) / determinant, (a * (y - f) - b * (x - e)) / determinant];
}

/** U → V for one point (pdf.js `convertToViewportPoint`). */
export function uToV(point: Point, viewport: ViewportSpec): Point {
  return apply(viewportMatrix(viewport), point);
}

/** V → U for one point (pdf.js `convertToPdfPoint`). */
export function vToU(point: Point, viewport: ViewportSpec): Point {
  return applyInverse(viewportMatrix(viewport), point);
}

function boundingRect(first: Point, second: Point): Rect {
  return [
    Math.min(first[0], second[0]),
    Math.min(first[1], second[1]),
    Math.max(first[0], second[0]),
    Math.max(first[1], second[1]),
  ];
}

/** U → V for an axis-aligned rect; the result is normalized so that `x0 <= x1` and `y0 <= y1`. */
export function rectUToV([x0, y0, x1, y1]: Rect, viewport: ViewportSpec): Rect {
  const matrix = viewportMatrix(viewport);
  return boundingRect(apply(matrix, [x0, y0]), apply(matrix, [x1, y1]));
}

/** V → U for an axis-aligned rect, for example a DOM selection rect; normalized like {@link rectUToV}. */
export function rectVToU([x0, y0, x1, y1]: Rect, viewport: ViewportSpec): Rect {
  const matrix = viewportMatrix(viewport);
  return boundingRect(applyInverse(matrix, [x0, y0]), applyInverse(matrix, [x1, y1]));
}
