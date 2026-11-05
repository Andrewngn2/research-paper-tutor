import type { PDFDocumentProxy } from "pdfjs-dist";

export type PaperExtractionError = {
  code: "INVALID_PDF" | "NO_TEXT" | "EXTRACTION_FAILED" | "LIMIT_EXCEEDED" | "CANCELLED";
  message: string;
};

export type PaperExtractionResult =
  | { filename: string; text: string; status: "success" }
  | { filename: string; text: ""; status: "empty"; error: PaperExtractionError }
  | { filename: string; text: ""; status: "error"; error: PaperExtractionError };

const noTextMessage =
  "No selectable text was found. This may be a scanned or image-only PDF; OCR is not available.";

function failure(
  filename: string,
  code: PaperExtractionError["code"],
  message: string,
): PaperExtractionResult {
  return { filename, text: "", status: code === "NO_TEXT" ? "empty" : "error", error: { code, message } };
}

type ExtractionLimits = { signal?: AbortSignal; maxPages?: number; maxCharacters?: number };
class PdfExtractionLimitError extends Error {}

async function readDocumentText(document: PDFDocumentProxy, limits: ExtractionLimits): Promise<string> {
  const pages: string[] = [];
  let characters = 0;
  if (document.numPages > (limits.maxPages ?? 5000)) throw new PdfExtractionLimitError("PDF page limit exceeded.");

  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    limits.signal?.throwIfAborted();
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    let pageText = "";

    for (const item of content.items) {
      if (!("str" in item)) continue;
      pageText += item.str;
      pageText += item.hasEOL ? "\n" : " ";
    }

    characters += pageText.length;
    if (characters > (limits.maxCharacters ?? 1_000_000)) throw new PdfExtractionLimitError("PDF text limit exceeded.");
    pages.push(pageText.trim());
    page.cleanup();
  }

  return pages.filter(Boolean).join("\n\n").trim();
}

/** Extracts selectable text from bytes using PDF.js without sending the file to a server. */
export async function extractPaperBytes(
  filename: string,
  bytes: Uint8Array,
  limits: ExtractionLimits = {},
): Promise<PaperExtractionResult> {
  let loadingTask: ReturnType<typeof import("pdfjs-dist").getDocument> | undefined;
  const abort = () => { void loadingTask?.destroy().catch(() => undefined); };

  try {
    const pdfjs = typeof window === "undefined"
      ? await import("pdfjs-dist/legacy/build/pdf.mjs")
      : await import("pdfjs-dist");
    if (typeof window !== "undefined") {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
    }

    loadingTask = pdfjs.getDocument({ data: bytes, verbosity: 0 });
    limits.signal?.addEventListener("abort", abort, { once: true });
    limits.signal?.throwIfAborted();
    const document = await loadingTask.promise;
    const text = await readDocumentText(document, limits);

    if (!text) return failure(filename, "NO_TEXT", noTextMessage);
    return { filename, text, status: "success" };
  } catch (error) {
    if (limits.signal?.aborted) return failure(filename, "CANCELLED", "PDF extraction was cancelled.");
    if (error instanceof PdfExtractionLimitError) return failure(filename, "LIMIT_EXCEEDED", "This PDF exceeds the supported page or extracted-text limit. Choose a shorter paper.");
    return failure(
      filename,
      "INVALID_PDF",
      "This file could not be read as a PDF. Choose a valid, unprotected PDF and try again.",
    );
  } finally {
    limits.signal?.removeEventListener("abort", abort);
    await loadingTask?.destroy().catch(() => undefined);
  }
}

/** Reads the selected browser File locally, then extracts its selectable PDF text. */
export async function extractPaper(file: Pick<File, "name" | "arrayBuffer">): Promise<PaperExtractionResult> {
  try {
    return await extractPaperBytes(file.name, new Uint8Array(await file.arrayBuffer()));
  } catch {
    return failure(
      file.name,
      "EXTRACTION_FAILED",
      "The selected file could not be read. Choose it again and retry extraction.",
    );
  }
}
