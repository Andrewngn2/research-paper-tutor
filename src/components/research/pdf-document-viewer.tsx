"use client";

import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { Rect, Rotation, ViewportSpec } from "../../lib/anchors/coords";
import { viewportSize } from "../../lib/anchors/coords";
import { loadPdfjs, type Pdfjs } from "../../lib/pdfjs-browser";
import type { PdfAnchor } from "../../lib/research/contracts";
import { anchorMatchesFile, anchorPages, overlayRects, scrollTargetFor, unionRect } from "./anchor-overlay";
import PdfDocumentPage, { type PageOverlays } from "./pdf-document-page";
import { checkPdfHash } from "./pdf-hash";
import {
  MAX_ZOOM, MIN_ZOOM, PAGE_GAP, PAGE_PADDING, addRotation, currentPageIndex, fitWidthScale, layoutPages, readingPosition,
  renderWindow, scrollTopFor, toRotation, visiblePageRange, zoomIn, zoomOut, type PageLayout, type ReadingPosition,
} from "./viewer-layout";
import styles from "./pdf-document-viewer.module.css";

export type ViewerStatus =
  | { kind: "loading" }
  | { kind: "ready"; pageCount: number; sha256: string }
  /** The bytes are not the processed version, so stored offsets and quads may point elsewhere (plan §5.3). */
  | { kind: "hash_mismatch"; expected: string; actual: string }
  | { kind: "error"; reason: "fetch_failed" | "unreadable" };

/**
 * `shown`: scrolled to and flashed. `not_ready`: the document is still loading or failed. `other_file`: the anchor
 * was made against different bytes and is not placed. `page_missing`: the anchor's page is not in this document.
 */
export type ScrollToAnchorResult = "shown" | "not_ready" | "other_file" | "page_missing";

export type PdfDocumentViewerHandle = {
  scrollToAnchor(anchor: PdfAnchor): ScrollToAnchorResult;
};

type PageInfo = { proxy: PDFPageProxy; viewBox: Rect; rotate: Rotation; userUnit: number };
type LoadedDocument = { pdfjs: Pdfjs; document: PDFDocumentProxy; pages: PageInfo[]; sha256: string };
type LoadResult = { key: string; status: ViewerStatus; loaded: LoadedDocument | null };
type ScrollState = { top: number; width: number; height: number };
type Flash = { anchor: PdfAnchor; id: number };

/** How long the citation flash stays on screen. Matches the CSS animation. */
export const FLASH_MS = 2400;
const NO_OVERLAYS: PageOverlays = { highlights: [], flash: [], flashId: 0 };
const LOADING: ViewerStatus = { kind: "loading" };

function shortHash(hash: string): string {
  return `${hash.slice(0, 12)}…`;
}

function asRect(view: readonly number[]): Rect {
  return [view[0], view[1], view[2], view[3]];
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** A page re-renders only when its own props change; scrolling changes only the pages entering or leaving the window. */
const MemoPage = memo(PdfDocumentPage);

/** What a scroll position shows: the pages drawn (visible ±2) and the reader's current page. */
function viewOf(layout: PageLayout, scroll: ScrollState) {
  return {
    rendered: renderWindow(visiblePageRange(layout, scroll.top, scroll.height), layout.tops.length),
    current: currentPageIndex(layout, scroll.top, scroll.height),
  };
}

/** True when two scroll positions show the same pages and the same current page, so the newer one needs no render (T0100). */
function showsSameView(layout: PageLayout | null, a: ScrollState, b: ScrollState): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  if (!layout) return a.top === b.top;
  const before = viewOf(layout, a);
  const after = viewOf(layout, b);
  return before.current === after.current && before.rendered?.first === after.rendered?.first && before.rendered?.last === after.rendered?.last;
}

/**
 * The research PDF viewer (plan §7.1). It downloads the PDF, checks its SHA-256 against `expectedSha256` before
 * rendering anything, and shows the pages as a virtualized vertical stack: every page keeps its size, and only the
 * visible pages ±2 draw a canvas and text layer. Overlays come from stored U-space anchors via `anchors/coords.ts`.
 * The `ref` handle's `scrollToAnchor` jumps to an anchor and flashes it.
 *
 * Range loading is not used: the hash check needs every byte before rendering (T0039 question 6 found that
 * pdf.js would stream arXiv and Supabase files whole anyway).
 */
export default function PdfDocumentViewer({ url, expectedSha256, label, highlights = [], onStatusChange, ref, className }: {
  url: string;
  /** `source_files.sha256` of the processed PDF: lowercase hex. */
  expectedSha256: string;
  /** The accessible name of the page region, for example the paper title. */
  label: string;
  /** Anchors drawn as persistent highlights. Anchors made against other bytes are skipped. */
  highlights?: readonly PdfAnchor[];
  onStatusChange?: (status: ViewerStatus) => void;
  ref?: Ref<PdfDocumentViewerHandle>;
  className?: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const sourceKey = `${attempt}:${url}#${expectedSha256}`;
  const [result, setResult] = useState<LoadResult | null>(null);
  const current = result?.key === sourceKey ? result : null;
  const status = current?.status ?? LOADING;
  const loaded = current?.loaded ?? null;

  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);
  /** The layout of the last render, read when a scroll frame decides whether anything on screen changed. */
  const layoutRef = useRef<PageLayout | null>(null);
  const [scroll, setScroll] = useState<ScrollState>({ top: 0, width: 0, height: 0 });
  /** `null` until the reader zooms: the viewer then fits narrow screens and shows 100% on wide ones. */
  const [chosenScale, setChosenScale] = useState<number | null>(null);
  const [viewerRotation, setViewerRotation] = useState<Rotation>(0);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const pendingPosition = useRef<{ position: ReadingPosition; leftRatio: number } | null>(null);
  const flashCounter = useRef(0);

  // Load: download, verify, then open with pdf.js. Each source key resolves once; a new url or hash starts over.
  useEffect(() => {
    const controller = new AbortController();
    let loadingTask: PDFDocumentLoadingTask | undefined;
    const finish = (status: ViewerStatus, loadedDocument: LoadedDocument | null = null) => {
      if (!controller.signal.aborted) setResult({ key: sourceKey, status, loaded: loadedDocument });
    };

    async function open() {
      let bytes: ArrayBuffer;
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        bytes = await response.arrayBuffer();
      } catch {
        finish({ kind: "error", reason: "fetch_failed" });
        return;
      }
      const check = await checkPdfHash(bytes, expectedSha256);
      if (!check.ok) {
        finish({ kind: "hash_mismatch", expected: check.expected, actual: check.actual });
        return;
      }
      try {
        const pdfjs = await loadPdfjs();
        if (controller.signal.aborted) return;
        loadingTask = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
        const document = await loadingTask.promise;
        const proxies = await Promise.all(Array.from({ length: document.numPages }, (_, index) => document.getPage(index + 1)));
        const pages = proxies.map((proxy) => ({ proxy, viewBox: asRect(proxy.view), rotate: toRotation(proxy.rotate), userUnit: proxy.userUnit }));
        finish({ kind: "ready", pageCount: document.numPages, sha256: check.actual }, { pdfjs, document, pages, sha256: check.actual });
      } catch {
        finish({ kind: "error", reason: "unreadable" });
      }
    }

    void open();
    return () => {
      controller.abort();
      void loadingTask?.destroy();
    };
  }, [sourceKey, url, expectedSha256]);

  // Report each status once; the latest callback is read from a ref so an inline callback does not re-report.
  const onStatusChangeRef = useRef(onStatusChange);
  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  });
  useEffect(() => {
    onStatusChangeRef.current?.(status);
  }, [status]);

  // Track the scroll container's size and position. A frame that shows the same pages keeps the old state, so it doesn't render.
  const readScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const next = { top: element.scrollTop, width: element.clientWidth, height: element.clientHeight };
    setScroll((previous) => (showsSameView(layoutRef.current, previous, next) ? previous : next));
  }, []);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !loaded) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(readScroll);
    };
    const observer = new ResizeObserver(onScroll);
    observer.observe(element);
    element.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      element.removeEventListener("scroll", onScroll);
    };
  }, [loaded, readScroll]);

  const pages = useMemo(() => loaded?.pages ?? [], [loaded]);
  const widestAtScale1 = useMemo(
    () => Math.max(0, ...pages.map((page) => viewportSize({ viewBox: page.viewBox, scale: 1, rotation: addRotation(page.rotate, viewerRotation), userUnit: page.userUnit }).width)),
    [pages, viewerRotation],
  );
  const fitScale = fitWidthScale(widestAtScale1, scroll.width - 2 * PAGE_PADDING);
  const scale = chosenScale ?? (scroll.width > 0 ? Math.min(1, fitScale) : 1);

  const specs = useMemo<ViewportSpec[]>(
    () => pages.map((page) => ({ viewBox: page.viewBox, scale, rotation: addRotation(page.rotate, viewerRotation), userUnit: page.userUnit })),
    [pages, scale, viewerRotation],
  );
  const layout = useMemo(() => layoutPages(specs.map((spec) => viewportSize(spec))), [specs]);
  const { rendered, current: currentIndex } = viewOf(layout, scroll);
  // One ref callback per page, stable across scroll renders, so the memoised pages keep equal props.
  const pageRefCallbacks = useMemo(
    () => pages.map((_, index) => (element: HTMLDivElement | null) => { pageRefs.current[index] = element; }),
    [pages],
  );

  // After a zoom or rotation, restore the reading position in the new layout.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    const pending = pendingPosition.current;
    if (!element || !pending) return;
    pendingPosition.current = null;
    element.scrollTop = scrollTopFor(layout, pending.position);
    element.scrollLeft = Math.max(0, pending.leftRatio * element.scrollWidth - element.clientWidth / 2);
  }, [layout]);

  // The stored scroll position is the last one that changed the view; with a new layout, read it again.
  useLayoutEffect(() => {
    layoutRef.current = layout;
    readScroll();
  }, [layout, readScroll]);

  function changeView(next: { scale?: number; rotateClockwise?: boolean }) {
    const element = scrollRef.current;
    if (element) {
      pendingPosition.current = {
        position: readingPosition(layout, element.scrollTop),
        leftRatio: element.scrollWidth > 0 ? (element.scrollLeft + element.clientWidth / 2) / element.scrollWidth : 0.5,
      };
    }
    if (next.scale !== undefined) setChosenScale(next.scale);
    if (next.rotateClockwise) setViewerRotation((rotation) => addRotation(rotation, 90));
  }

  function goToPage(index: number) {
    const element = scrollRef.current;
    if (!element || layout.tops.length === 0) return;
    const target = Math.min(Math.max(0, index), layout.tops.length - 1);
    element.scrollTo({ top: layout.tops[target] - PAGE_GAP / 2, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }

  const scrollToAnchor = useCallback((anchor: PdfAnchor): ScrollToAnchorResult => {
    const element = scrollRef.current;
    if (!loaded || !element) return "not_ready";
    if (!anchorMatchesFile(anchor, loaded.sha256)) return "other_file";
    const pageNumbers = anchorPages(anchor);
    const firstPage = pageNumbers[0];
    const pageElement = pageRefs.current[firstPage - 1];
    const spec = specs[firstPage - 1];
    if (!pageElement || !spec || pageNumbers[pageNumbers.length - 1] > specs.length) return "page_missing";
    const [x0, y0, x1, y1] = unionRect(overlayRects(anchor, firstPage, spec)) ?? [0, 0, 0, 0];
    const target = scrollTargetFor([x0, y0, x1, y1], { top: pageElement.offsetTop, left: pageElement.offsetLeft }, { width: element.clientWidth, height: element.clientHeight });
    const distance = Math.abs(target.top - element.scrollTop);
    const smooth = !prefersReducedMotion() && distance < 2 * element.clientHeight;
    element.scrollTo({ top: target.top, left: target.left, behavior: smooth ? "smooth" : "auto" });
    flashCounter.current += 1;
    setFlash({ anchor, id: flashCounter.current });
    setAnnouncement(`Showing the cited passage on page ${firstPage}.`);
    return "shown";
  }, [loaded, specs]);

  useImperativeHandle(ref, () => ({ scrollToAnchor }), [scrollToAnchor]);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash((currentFlash) => (currentFlash?.id === flash.id ? null : currentFlash)), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  const fileHighlights = useMemo(() => (loaded ? highlights.filter((anchor) => anchorMatchesFile(anchor, loaded.sha256)) : []), [highlights, loaded]);

  // Computed once per layout, highlight or flash change, so a scroll render passes each page the same overlays object.
  const overlaysByPage = useMemo(() => specs.map((spec, index): PageOverlays => {
    const pageNumber = index + 1;
    const highlightRects = fileHighlights.flatMap((anchor) => overlayRects(anchor, pageNumber, spec));
    const flashRects = flash ? overlayRects(flash.anchor, pageNumber, spec) : [];
    if (highlightRects.length === 0 && flashRects.length === 0) return NO_OVERLAYS;
    return { highlights: highlightRects, flash: flashRects, flashId: flash?.id ?? 0 };
  }), [specs, fileHighlights, flash]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "+" || event.key === "=") changeView({ scale: zoomIn(scale) });
    else if (event.key === "-" || event.key === "_") changeView({ scale: zoomOut(scale) });
    else if (event.key === "0") changeView({ scale: 1 });
    else return;
    event.preventDefault();
  }

  const ready = status.kind === "ready" && loaded;
  const zoomPercent = `${Math.round(scale * 100)}%`;
  return (
    <section className={`${styles.viewer} ${className ?? ""}`} aria-label={label}>
      {(status.kind === "loading" || ready) && <div className={styles.toolbar} role="toolbar" aria-label="PDF view controls">
        <div className={styles.group}>
          <button type="button" className={styles.button} disabled={!ready || currentIndex === 0} onClick={() => goToPage(currentIndex - 1)} aria-label="Previous page"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m9.75 4-4 4 4 4" /></svg></button>
          <span className={styles.pageStatus}>{ready ? `Page ${currentIndex + 1} of ${pages.length}` : "Opening PDF…"}</span>
          <button type="button" className={styles.button} disabled={!ready || currentIndex >= pages.length - 1} onClick={() => goToPage(currentIndex + 1)} aria-label="Next page"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6.25 4 4 4-4 4" /></svg></button>
        </div>
        <div className={styles.group}>
          <button type="button" className={styles.button} disabled={!ready || scale <= MIN_ZOOM} onClick={() => changeView({ scale: zoomOut(scale) })} aria-label="Zoom out"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10" /></svg></button>
          <span className={styles.zoomStatus} aria-label={`Zoom ${zoomPercent}`}>{zoomPercent}</span>
          <button type="button" className={styles.button} disabled={!ready || scale >= MAX_ZOOM} onClick={() => changeView({ scale: zoomIn(scale) })} aria-label="Zoom in"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg></button>
          <button type="button" className={styles.button} disabled={!ready} onClick={() => changeView({ scale: fitScale })} aria-pressed={chosenScale === fitScale}>Fit width</button>
          <button type="button" className={styles.button} disabled={!ready} onClick={() => changeView({ rotateClockwise: true })} aria-label={`Rotate clockwise (now ${viewerRotation}°)`}>Rotate</button>
        </div>
      </div>}
      <p className={styles.visuallyHidden} role="status" aria-live="polite">{announcement}</p>
      {status.kind === "loading" && <p className={styles.message} role="status">Downloading and checking the PDF…</p>}
      {status.kind === "hash_mismatch" && <div className={styles.error} role="alert">
        <p><strong>This PDF is not the version that was processed.</strong> Citations can’t be placed on it safely, so it is not shown.</p>
        <p className={styles.hashes}>Expected SHA-256 <code>{shortHash(status.expected)}</code>, received <code>{shortHash(status.actual)}</code>.</p>
      </div>}
      {status.kind === "error" && <div className={styles.error} role="alert">
        <p>{status.reason === "fetch_failed" ? "The PDF could not be downloaded." : "This PDF could not be displayed."}</p>
        <button type="button" className={styles.button} onClick={() => setAttempt((count) => count + 1)}>Try again</button>
      </div>}
      {ready && <div
        ref={scrollRef}
        className={styles.scroller}
        tabIndex={0}
        role="region"
        aria-label={`${label}: PDF pages. Use + and − to zoom, 0 for 100%.`}
        onKeyDown={onKeyDown}
      >
        <div className={styles.stack} style={{ padding: PAGE_PADDING, gap: PAGE_GAP }}>
          {pages.map((page, index) => {
            const spec = specs[index];
            const size = viewportSize(spec);
            const active = rendered !== null && index >= rendered.first && index <= rendered.last;
            return <MemoPage
              key={index}
              pdfjs={loaded.pdfjs}
              page={page.proxy}
              pageNumber={index + 1}
              scale={scale}
              rotation={spec.rotation}
              width={size.width}
              height={size.height}
              active={active}
              overlays={active ? overlaysByPage[index] : NO_OVERLAYS}
              pageRef={pageRefCallbacks[index]}
            />;
          })}
        </div>
      </div>}
    </section>
  );
}
