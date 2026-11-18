import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import type { Rect, Rotation, ViewportSpec } from "../src/lib/anchors/coords.ts";
import type { PdfRegionAnchor, PdfTextAnchor } from "../src/lib/research/contracts.ts";
import { anchorMatchesFile, anchorPages, anchorRectsOnPage, overlayRects, scrollTargetFor, SCROLL_MARGIN, unionRect } from "../src/components/research/anchor-overlay.ts";
import { checkPdfHash, sha256Hex } from "../src/components/research/pdf-hash.ts";
import {
  MAX_ZOOM, MIN_ZOOM, PAGE_GAP, PAGE_PADDING, addRotation, canvasPixelRatio, currentPageIndex, fitWidthScale, layoutPages,
  readingPosition, renderWindow, scrollTopFor, toRotation, visiblePageRange, zoomIn, zoomOut,
} from "../src/components/research/viewer-layout.ts";

const SAMPLE_PDF = new URL("../fixtures/papers/sample-paper.pdf", import.meta.url);
const SHA = "a".repeat(64);
const VERSION_ID = "00000000-0000-4000-8000-000000000001";

const textAnchor: PdfTextAnchor = {
  type: "pdf_text", schemaVersion: 1, paperVersionId: VERSION_ID, pdfSha256: SHA, extractorVersion: "pdfjs-6.4.299/pt-v1",
  segments: [
    { page: 3, start: 10, end: 20, quads: [[72, 600, 300, 612], [72, 586, 200, 598]] },
    { page: 2, start: 400, end: 420, quads: [[310, 100, 540, 112]] },
  ],
  exact: "selected text", prefix: "", suffix: "",
};
const regionAnchor: PdfRegionAnchor = {
  type: "pdf_region", schemaVersion: 1, paperVersionId: VERSION_ID, pdfSha256: SHA, page: 5, rect: [100, 200, 300, 400], intent: "figure",
};

function assertRectClose(actual: Rect, expected: readonly number[], message?: string) {
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-6, `${message ?? ""} [${index}] ${value} vs ${expected[index]}`));
}

describe("pdf hash check", () => {
  it("hashes bytes as lowercase hex SHA-256", async () => {
    assert.equal(await sha256Hex(new TextEncoder().encode("abc").buffer), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("accepts the committed sample PDF's own hash in either case and rejects any other", async () => {
    const file = await readFile(SAMPLE_PDF);
    const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
    const expected = createHash("sha256").update(file).digest("hex");
    assert.deepEqual(await checkPdfHash(bytes, expected), { ok: true, actual: expected });
    assert.deepEqual(await checkPdfHash(bytes, expected.toUpperCase()), { ok: true, actual: expected });
    const wrong = `${expected.slice(0, -1)}${expected.endsWith("0") ? "1" : "0"}`;
    assert.deepEqual(await checkPdfHash(bytes, wrong), { ok: false, actual: expected, expected: wrong });
  });
});

describe("page layout and virtualization window", () => {
  const sizes = Array.from({ length: 33 }, () => ({ width: 612, height: 792 }));
  const layout = layoutPages(sizes);

  it("stacks pages with padding and gaps", () => {
    assert.equal(layout.tops[0], PAGE_PADDING);
    assert.equal(layout.tops[1], PAGE_PADDING + 792 + PAGE_GAP);
    assert.equal(layout.totalHeight, 2 * PAGE_PADDING + 33 * 792 + 32 * PAGE_GAP);
    assert.equal(layout.maxWidth, 612);
    assert.deepEqual(layoutPages([]), { tops: [], heights: [], totalHeight: 2 * PAGE_PADDING, maxWidth: 0 });
  });

  it("finds the visible pages, skipping a page whose bottom is above the view", () => {
    assert.deepEqual(visiblePageRange(layout, 0, 800), { first: 0, last: 0 });
    assert.deepEqual(visiblePageRange(layout, 0, 900), { first: 0, last: 1 });
    const secondTop = layout.tops[1];
    assert.deepEqual(visiblePageRange(layout, secondTop - 4, 400), { first: 1, last: 1 }, "inside the gap above page 2");
    assert.deepEqual(visiblePageRange(layout, layout.tops[10] + 100, 2000), { first: 10, last: 12 });
    assert.deepEqual(visiblePageRange(layout, layout.totalHeight, 800), { first: 32, last: 32 });
    assert.equal(visiblePageRange(layoutPages([]), 0, 800), null);
  });

  it("renders the visible pages plus two on each side, clamped, so the count stays bounded", () => {
    assert.deepEqual(renderWindow({ first: 0, last: 1 }, 33), { first: 0, last: 3 });
    assert.deepEqual(renderWindow({ first: 15, last: 16 }, 33), { first: 13, last: 18 });
    assert.deepEqual(renderWindow({ first: 32, last: 32 }, 33), { first: 30, last: 32 });
    assert.equal(renderWindow(null, 33), null);
    for (let top = 0; top < layout.totalHeight; top += 97) {
      const window = renderWindow(visiblePageRange(layout, top, 900), 33);
      assert.ok(window && window.last - window.first + 1 <= 7, `at ${top}: a 900 px view shows at most 3 pages, plus 2 + 2`);
    }
  });

  it("reports the current page and keeps the reading position across a zoom", () => {
    assert.equal(currentPageIndex(layout, 0, 900), 0);
    assert.equal(currentPageIndex(layout, layout.tops[4] - 200, 900), 4);
    const position = readingPosition(layout, layout.tops[7] + 396);
    assert.deepEqual(position, { index: 7, fraction: 0.5 });
    const zoomed = layoutPages(sizes.map((size) => ({ width: size.width * 2, height: size.height * 2 })));
    assert.equal(scrollTopFor(zoomed, position), zoomed.tops[7] + 792);
    assert.deepEqual(readingPosition(layoutPages([]), 100), { index: 0, fraction: 0 });
  });
});

describe("zoom and rotation", () => {
  it("steps through zoom levels from any scale and clamps at the ends", () => {
    assert.equal(zoomIn(1), 1.25);
    assert.equal(zoomOut(1), 0.75);
    assert.equal(zoomIn(0.58), 0.75, "from a fit-width scale");
    assert.equal(zoomOut(0.58), 0.5);
    assert.equal(zoomIn(MAX_ZOOM), MAX_ZOOM);
    assert.equal(zoomOut(MIN_ZOOM), MIN_ZOOM);
  });

  it("fits a page to the available width", () => {
    assert.equal(fitWidthScale(612, 343), 0.56);
    assert.equal(fitWidthScale(612, 100), MIN_ZOOM);
    assert.equal(fitWidthScale(612, 5000), MAX_ZOOM);
    assert.equal(fitWidthScale(0, 343), 1);
  });

  it("adds rotations modulo 360", () => {
    assert.equal(addRotation(90, 270), 0);
    assert.equal(addRotation(270, 180), 90);
    assert.equal(toRotation(-90), 270);
    assert.equal(toRotation(450), 90);
    assert.equal(toRotation(45), 0);
  });

  it("caps the canvas pixel ratio", () => {
    assert.equal(canvasPixelRatio(612, 792, 2), 2);
    assert.equal(canvasPixelRatio(612, 792, 0), 1);
    const ratio = canvasPixelRatio(1836, 2376, 3);
    assert.ok(ratio < 3 && Math.abs(1836 * 2376 * ratio * ratio - 16_777_216) < 1);
  });
});

describe("anchor overlays", () => {
  it("lists pages and per-page rects for text and region anchors", () => {
    assert.deepEqual(anchorPages(textAnchor), [2, 3]);
    assert.deepEqual(anchorPages(regionAnchor), [5]);
    assert.equal(anchorRectsOnPage(textAnchor, 3).length, 2);
    assert.deepEqual(anchorRectsOnPage(textAnchor, 4), []);
    assert.deepEqual(anchorRectsOnPage(regionAnchor, 5), [[100, 200, 300, 400]]);
    assert.deepEqual(anchorRectsOnPage(regionAnchor, 4), []);
  });

  it("projects U-space quads to viewport pixels with y flipped", () => {
    const spec: ViewportSpec = { viewBox: [0, 0, 612, 792], scale: 1, rotation: 0 };
    assert.deepEqual(overlayRects(regionAnchor, 5, spec), [[100, 392, 300, 592]]);
    const rotated: ViewportSpec = { ...spec, rotation: 90 };
    assert.deepEqual(overlayRects(regionAnchor, 5, rotated), [[200, 100, 400, 300]], "90° clockwise: the page top moves to the right");
  });

  it("matches pdf.js PageViewport for the sample PDF at scales 0.75, 1 and 2 and every rotation", async () => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const data = new Uint8Array(await readFile(SAMPLE_PDF));
    const loadingTask = pdfjs.getDocument({ data, verbosity: 0 });
    const document = await loadingTask.promise;
    try {
      const page = await document.getPage(1);
      const [x0, y0, x1, y1] = page.view;
      const anchor: PdfTextAnchor = { ...textAnchor, segments: [{ page: 1, start: 0, end: 5, quads: [[72, 700, 250, 712], [300, 120.5, 540, 133]] }] };
      for (const scale of [0.75, 1, 2]) for (const viewerRotation of [0, 90, 180, 270] satisfies Rotation[]) {
        const rotation = addRotation(toRotation(page.rotate), viewerRotation);
        const viewport = page.getViewport({ scale, rotation });
        const rects = overlayRects(anchor, 1, { viewBox: [x0, y0, x1, y1], scale, rotation, userUnit: page.userUnit });
        anchor.segments[0].quads.forEach((quad, index) => {
          const [ax, ay] = viewport.convertToViewportPoint(quad[0], quad[1]);
          const [bx, by] = viewport.convertToViewportPoint(quad[2], quad[3]);
          assertRectClose(rects[index], [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)], `s${scale} r${rotation}`);
        });
      }
    } finally {
      await loadingTask.destroy();
    }
  });

  it("checks that an anchor was made against the open file", () => {
    assert.equal(anchorMatchesFile(regionAnchor, SHA), true);
    assert.equal(anchorMatchesFile(regionAnchor, SHA.toUpperCase()), true);
    assert.equal(anchorMatchesFile(regionAnchor, "b".repeat(64)), false);
  });

  it("unions rects", () => {
    assert.deepEqual(unionRect([[10, 20, 30, 40], [5, 25, 50, 35]]), [5, 20, 50, 40]);
    assert.equal(unionRect([]), null);
  });
});

describe("scroll target", () => {
  const container = { width: 375, height: 600 };

  it("puts a short target a third of the way down and centers it horizontally", () => {
    const target = scrollTargetFor([100, 300, 200, 320], { top: 1000, left: 16 }, container);
    assert.equal(target.top, 1000 + 300 - 200);
    assert.equal(target.left, 0, "centering would go left of the content, so it clamps");
    assert.equal(scrollTargetFor([600, 300, 700, 320], { top: 0, left: 16 }, container).left, 16 + 600 - (375 - 100) / 2);
  });

  it("centers a tall target and aligns a wide one to the margin", () => {
    const tall = scrollTargetFor([0, 100, 100, 600], { top: 0, left: 0 }, container);
    assert.equal(tall.top, 100 - 50);
    const wide = scrollTargetFor([400, 100, 1000, 120], { top: 0, left: 16 }, container);
    assert.equal(wide.left, 16 + 400 - SCROLL_MARGIN);
  });

  it("never returns a negative position", () => {
    assert.deepEqual(scrollTargetFor([0, 0, 10, 10], { top: 16, left: 16 }, container), { top: 0, left: 0 });
  });
});
