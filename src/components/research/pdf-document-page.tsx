"use client";

import { useEffect, useRef, type CSSProperties, type Ref } from "react";
import type { PDFPageProxy, TextLayer } from "pdfjs-dist";
import type { Rect, Rotation } from "../../lib/anchors/coords";
import type { Pdfjs } from "../../lib/pdfjs-browser";
import { canvasPixelRatio } from "./viewer-layout";
import styles from "./pdf-document-viewer.module.css";

export type PageOverlays = {
  /** Persistent highlights, in viewport pixels relative to the page. */
  highlights: readonly Rect[];
  /** The citation flash, in viewport pixels; `flashId` restarts the animation for a repeated jump. */
  flash: readonly Rect[];
  flashId: number;
};

type TextContent = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;
type PageStyle = CSSProperties & { "--total-scale-factor": number };

/** pdf.js draws nothing when a rect has no area; a cited quad is never thinner than this many CSS pixels. */
const MIN_OVERLAY_SIZE = 2;

function OverlayRect({ rect, className }: { rect: Rect; className: string }) {
  const [x0, y0, x1, y1] = rect;
  const width = Math.max(MIN_OVERLAY_SIZE, x1 - x0);
  const height = Math.max(MIN_OVERLAY_SIZE, y1 - y0);
  return <rect className={className} x={x0 - (width - (x1 - x0)) / 2} y={y0 - (height - (y1 - y0)) / 2} width={width} height={height} rx={2} />;
}

/**
 * One page of the research viewer. It always keeps its exact size, so the stack's scroll height never changes, and
 * draws the canvas, text layer and overlays only while `active` (inside the virtualization window).
 */
export default function PdfDocumentPage({ pdfjs, page, pageNumber, scale, rotation, width, height, active, overlays, pageRef }: {
  pdfjs: Pdfjs;
  page: PDFPageProxy;
  pageNumber: number;
  scale: number;
  /** The total rotation: the page's own `/Rotate` plus the viewer's rotation. */
  rotation: Rotation;
  width: number;
  height: number;
  active: boolean;
  overlays: PageOverlays;
  pageRef: Ref<HTMLDivElement>;
}) {
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const textLayer = useRef<TextLayer | null>(null);
  const textContent = useRef<TextContent | null>(null);
  const latestViewport = useRef({ scale, rotation });

  useEffect(() => {
    latestViewport.current = { scale, rotation };
  }, [scale, rotation]);

  // Canvas: render into a new canvas and swap it in when done, so a zoom keeps showing the old (stretched) pixels
  // instead of a blank page while the new resolution renders.
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!active || !host) return;
    const viewport = page.getViewport({ scale, rotation });
    const ratio = canvasPixelRatio(viewport.width, viewport.height, window.devicePixelRatio);
    const canvas = window.document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
    canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
    canvas.className = styles.canvas;
    canvas.setAttribute("aria-hidden", "true");
    const task = page.render({ canvas, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
    let current = true;
    task.promise.then(() => {
      if (!current) return;
      for (const old of host.querySelectorAll("canvas")) old.width = 0;
      host.replaceChildren(canvas);
    }, () => {
      // Cancelled by a newer render or by leaving the window; a real failure leaves the page placeholder visible.
      canvas.width = 0;
    });
    return () => {
      current = false;
      task.cancel();
    };
  }, [active, page, scale, rotation]);

  // Leaving the window frees the canvas memory.
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!active || !host) return;
    return () => {
      for (const old of host.querySelectorAll("canvas")) old.width = 0;
      host.replaceChildren();
    };
  }, [active]);

  // Text layer: built once per activation from the same default `getTextContent()` the server uses (plan §7.3), so
  // `textDivs[i]` is the i-th page-text item. Zoom and rotation only update it.
  useEffect(() => {
    const container = textLayerRef.current;
    if (!active || !container) return;
    let cancelled = false;
    async function build(target: HTMLDivElement) {
      try {
        const content = textContent.current ?? await page.getTextContent();
        if (cancelled) return;
        textContent.current = content;
        const layer = new pdfjs.TextLayer({ textContentSource: content, container: target, viewport: page.getViewport(latestViewport.current) });
        textLayer.current = layer;
        await layer.render();
      } catch {
        // A cancelled or failed text layer leaves the page readable; only selection and search are lost.
      }
    }
    void build(container);
    return () => {
      cancelled = true;
      textLayer.current?.cancel();
      textLayer.current = null;
      container.replaceChildren();
    };
  }, [active, page, pdfjs]);

  useEffect(() => {
    textLayer.current?.update({ viewport: page.getViewport({ scale, rotation }) });
  }, [page, scale, rotation]);

  const style: PageStyle = { width, height, "--total-scale-factor": scale * page.userUnit };
  const hasOverlays = overlays.highlights.length > 0 || overlays.flash.length > 0;
  return (
    <div ref={pageRef} className={styles.page} style={style} data-page-number={pageNumber} data-active={active || undefined}>
      <span className={styles.pageLabel} aria-hidden="true">Page {pageNumber}</span>
      <div ref={canvasHostRef} className={styles.canvasHost} />
      <div ref={textLayerRef} className={styles.textLayer} />
      {active && hasOverlays && <svg className={styles.overlay} viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
        {overlays.highlights.map((rect, index) => <OverlayRect key={`h${index}`} rect={rect} className={styles.highlight} />)}
        {overlays.flash.length > 0 && <g key={overlays.flashId} className={styles.flash} data-flash-id={overlays.flashId}>
          {overlays.flash.map((rect, index) => <OverlayRect key={index} rect={rect} className={styles.flashRect} />)}
        </g>}
      </svg>}
    </div>
  );
}
