import type { PDFDocumentProxy } from "pdfjs-dist";

export type PaperExtractionError = {
  code: "INVALID_PDF" | "NO_TEXT" | "EXTRACTION_FAILED";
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

async function readDocumentText(document: PDFDocumentProxy): Promise<string> {
  const pages: string[] = [];

  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    let pageText = "";

    for (const item of content.items) {
      if (!("str" in item)) continue;
      pageText += item.str;
      pageText += item.hasEOL ? "\n" : " ";
    }

    pages.push(pageText.trim());
  }

  return pages.filter(Boolean).join("\n\n").trim();
}

/** Extracts selectable text from bytes using PDF.js without sending the file to a server. */
export async function extractPaperBytes(
  filename: string,
  bytes: Uint8Array,
): Promise<PaperExtractionResult> {
  let loadingTask: ReturnType<typeof import("pdfjs-dist").getDocument> | undefined;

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
    const document = await loadingTask.promise;
    const text = await readDocumentText(document);

    if (!text) return failure(filename, "NO_TEXT", noTextMessage);
    return { filename, text, status: "success" };
  } catch {
    return failure(
      filename,
      "INVALID_PDF",
      "This file could not be read as a PDF. Choose a valid, unprotected PDF and try again.",
    );
  } finally {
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
