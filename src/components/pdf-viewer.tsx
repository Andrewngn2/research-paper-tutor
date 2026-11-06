"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import {
  DEFAULT_RECT, FIGURE_IMAGE_MIN_SIDE, cropPixels, fitWithin, inspectPngBase64, isUsableRect, keyboardRectChange, rectFromPoints,
  type FigurePoint, type FigureRect,
} from "../lib/figure-questions";
import type { FigureCrop } from "./reader-questions";
import styles from "./paper-upload.module.css";

type ViewerState = "loading" | "ready" | "error";
/** Renders the question box for a cropped region; `close` discards the crop. */
export type FigureAskRenderer = (crop: FigureCrop, close: () => void) => ReactNode;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** The pointer position as a fraction of the overlay (and so of the rendered page). */
function pointFromEvent(event: PointerEvent<HTMLDivElement>): FigurePoint {
  const bounds = event.currentTarget.getBoundingClientRect();
  return { x: clamp01((event.clientX - bounds.left) / bounds.width), y: clamp01((event.clientY - bounds.top) / bounds.height) };
}

/** Copies the box from the rendered page canvas into a PNG, scaled down to the size limit, and checks it like the server does. */
function cropCanvas(canvas: HTMLCanvasElement, rect: FigureRect, page: number): { crop: FigureCrop } | { error: string } {
  const { sx, sy, sw, sh } = cropPixels(rect, canvas.width, canvas.height);
  if (sw < FIGURE_IMAGE_MIN_SIDE || sh < FIGURE_IMAGE_MIN_SIDE) return { error: "The box is too small to read. Draw a larger box." };
  const size = fitWithin(sw, sh);
  const output = window.document.createElement("canvas");
  output.width = size.width;
  output.height = size.height;
  const context = output.getContext("2d");
  if (!context) return { error: "This browser couldn't copy the selected region. Try again." };
  context.fillStyle = "#fff";
  context.fillRect(0, 0, size.width, size.height);
  context.drawImage(canvas, sx, sy, sw, sh, 0, 0, size.width, size.height);
  const dataUrl = output.toDataURL("image/png");
  const image = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const check = inspectPngBase64(image);
  return check.ok ? { crop: { page, image, width: check.width, height: check.height } } : { error: check.message };
}

export default function PdfViewer({ file, pageNumber, onPageChange, figureAsk }: {
  file: File; pageNumber: number; onPageChange: (page: number) => void;
  /** When given, the viewer offers "Ask about a figure": draw a box on the page and ask about the cropped image. */
  figureAsk?: FigureAskRenderer;
}) {
  const hintId = useId();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [state, setState] = useState<ViewerState>("loading");
  const [selecting, setSelecting] = useState(false);
  const [rect, setRect] = useState<FigureRect | null>(null);
  const [crop, setCrop] = useState<FigureCrop | null>(null);
  const [cropError, setCropError] = useState<string | null>(null);
  const dragStart = useRef<FigurePoint | null>(null);
  const shownPage = pageCount ? Math.min(pageNumber, pageCount) : pageNumber;

  useEffect(() => {
    let cancelled = false;
    let loadingTask: ReturnType<typeof import("pdfjs-dist").getDocument> | undefined;

    async function openDocument() {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();
        const bytes = await file.arrayBuffer();
        if (cancelled) return;
        loadingTask = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
        const loaded = await loadingTask.promise;
        if (cancelled) return;
        setDocument(loaded);
        setPageCount(loaded.numPages);
      } catch {
        if (!cancelled) setState("error");
      }
    }

    void openDocument();
    return () => {
      cancelled = true;
      void loadingTask?.destroy();
    };
  }, [file]);

  useEffect(() => {
    const activeDocument = document;
    if (!activeDocument) return;
    let cancelled = false;
    let renderTask: RenderTask | undefined;

    async function renderPage(pdfDocument: PDFDocumentProxy) {
      try {
        const page = await pdfDocument.getPage(Math.min(pageNumber, pdfDocument.numPages));
        if (cancelled) return;
        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d");
        if (!canvas || !context) throw new Error("Canvas unavailable");
        const viewport = page.getViewport({ scale: 1.5 });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        renderTask = page.render({ canvas, canvasContext: context, viewport });
        await renderTask.promise;
        if (!cancelled) setState("ready");
      } catch {
        if (!cancelled) setState("error");
      }
    }

    void renderPage(activeDocument);
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [document, pageNumber]);

  /** A new page clears any box being drawn; a finished crop keeps its own page number. */
  function goToPage(page: number) {
    setState("loading");
    setRect(null);
    setCropError(null);
    dragStart.current = null;
    onPageChange(page);
  }

  function startSelecting() {
    setSelecting(true);
    setRect(null);
    setCrop(null);
    setCropError(null);
  }

  function stopSelecting() {
    setSelecting(false);
    setRect(null);
    setCropError(null);
    dragStart.current = null;
  }

  function applyRegion(region: FigureRect | null) {
    const canvas = canvasRef.current;
    if (!canvas || !region || state !== "ready") return;
    const result = cropCanvas(canvas, region, shownPage);
    if ("error" in result) { setCropError(result.error); return; }
    setCrop(result.crop);
    stopSelecting();
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointFromEvent(event);
    dragStart.current = point;
    setRect(rectFromPoints(point, point));
    setCropError(null);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (dragStart.current) setRect(rectFromPoints(dragStart.current, pointFromEvent(event)));
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const start = dragStart.current;
    if (!start) return;
    dragStart.current = null;
    const drawn = rectFromPoints(start, pointFromEvent(event));
    setRect(isUsableRect(drawn) ? drawn : null);
  }

  /** Keyboard alternative: Enter places a box (or uses it), arrows move it, Shift+arrows resize it, Escape cancels. */
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") { event.preventDefault(); stopSelecting(); return; }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (rect) applyRegion(rect); else setRect(DEFAULT_RECT);
      return;
    }
    // With no box yet, the first arrow press places the default box.
    const next = rect ? keyboardRectChange(rect, event.key, event.shiftKey) : keyboardRectChange(DEFAULT_RECT, event.key, event.shiftKey) && DEFAULT_RECT;
    if (!next) return;
    event.preventDefault();
    setRect(next);
    setCropError(null);
  }

  const canSelect = Boolean(figureAsk) && state === "ready";

  return (
    <div className={styles.pdfViewer}>
      <div className={styles.pdfControls} aria-label="PDF page navigation">
        <button type="button" disabled={!document || pageNumber === 1} onClick={() => goToPage(Math.max(1, Math.min(pageNumber, pageCount) - 1))}>Previous page</button>
        <span role="status">{pageCount ? `Page ${shownPage} of ${pageCount}` : "Opening PDF…"}</span>
        <button type="button" disabled={!document || pageNumber >= pageCount} onClick={() => goToPage(pageNumber + 1)}>Next page</button>
        {figureAsk && <button type="button" aria-pressed={selecting} disabled={!canSelect && !selecting} onClick={selecting ? stopSelecting : startSelecting}>{selecting ? "Cancel figure selection" : "Ask about a figure"}</button>}
      </div>
      {selecting && <div className={styles.pdfSelectBar}>
        <p id={hintId}>Drag a box around a figure or table. Keyboard: focus the page, press Enter to place a box, arrows to move it, Shift+arrows to resize it, Enter to use it, Escape to cancel.</p>
        <div className={styles.pdfSelectActions}>
          <button type="button" disabled={!rect || state !== "ready"} onClick={() => applyRegion(rect)}>Use this region</button>
          <button type="button" disabled={!rect} onClick={() => setRect(null)}>Clear box</button>
        </div>
        {cropError && <p className={styles.pdfSelectError} role="alert">{cropError}</p>}
      </div>}
      {state === "loading" && <p className={styles.pdfStatus} role="status">Rendering original page…</p>}
      {state === "error" && <p className={styles.pdfStatus} role="alert">This PDF could not be displayed here. Try opening the original PDF separately.</p>}
      <div className={styles.pdfPage} data-ready={state === "ready"}>
        <div className={styles.pdfFrame}>
          <canvas ref={canvasRef} aria-label={`Original PDF page ${pageNumber}`} aria-hidden={state !== "ready"} role="img" />
          {selecting && state === "ready" && <div
            className={styles.pdfSelectOverlay}
            role="application"
            aria-label={`Figure selection on page ${shownPage}`}
            aria-describedby={hintId}
            tabIndex={0}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => { dragStart.current = null; }}
            onKeyDown={onKeyDown}
          >
            {rect && <div className={styles.pdfSelectBox} style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` }} />}
          </div>}
        </div>
      </div>
      {figureAsk && crop && <div className={styles.pdfFigureAsk}>{figureAsk(crop, () => setCrop(null))}</div>}
    </div>
  );
}
