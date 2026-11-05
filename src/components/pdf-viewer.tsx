"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import styles from "./paper-upload.module.css";

type ViewerState = "loading" | "ready" | "error";

export default function PdfViewer({ file, pageNumber, onPageChange }: { file: File; pageNumber: number; onPageChange: (page: number) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [state, setState] = useState<ViewerState>("loading");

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

  return (
    <div className={styles.pdfViewer}>
      <div className={styles.pdfControls} aria-label="PDF page navigation">
        <button type="button" disabled={!document || pageNumber === 1} onClick={() => { setState("loading"); onPageChange(Math.max(1, Math.min(pageNumber, pageCount) - 1)); }}>Previous page</button>
        <span role="status">{pageCount ? `Page ${Math.min(pageNumber, pageCount)} of ${pageCount}` : "Opening PDF…"}</span>
        <button type="button" disabled={!document || pageNumber >= pageCount} onClick={() => { setState("loading"); onPageChange(pageNumber + 1); }}>Next page</button>
      </div>
      {state === "loading" && <p className={styles.pdfStatus} role="status">Rendering original page…</p>}
      {state === "error" && <p className={styles.pdfStatus} role="alert">This PDF could not be displayed here. Try opening the original PDF separately.</p>}
      <div className={styles.pdfPage} data-ready={state === "ready"}>
        <canvas ref={canvasRef} aria-label={`Original PDF page ${pageNumber}`} aria-hidden={state !== "ready"} role="img" />
      </div>
    </div>
  );
}
