/**
 * The browser pdf.js loader shared by the PDF viewers (`components/pdf-viewer.tsx` and
 * `components/research/pdf-document-viewer.tsx`). It loads `pdfjs-dist` on demand, so the library stays out of the
 * initial bundle, and points pdf.js at its bundled worker.
 */
export type Pdfjs = typeof import("pdfjs-dist");

export async function loadPdfjs(): Promise<Pdfjs> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  return pdfjs;
}
