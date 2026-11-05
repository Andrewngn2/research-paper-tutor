import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { extractPaperBytes } from "../src/lib/pdf-extraction.ts";

function makeBlankPdf(): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> /Contents 4 0 R >>",
    "<< /Length 0 >>\nstream\n\nendstream",
  ];
  let source = "%PDF-1.4\n";
  const offsets = [0];

  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(new TextEncoder().encode(source).length);
    source += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }

  const xrefOffset = new TextEncoder().encode(source).length;
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    source += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new TextEncoder().encode(source);
}

describe("PDF text extraction", () => {
  it("extracts readable text and filename from the committed sample", async () => {
    const bytes = new Uint8Array(
      await readFile(new URL("../fixtures/papers/sample-paper.pdf", import.meta.url)),
    );
    const result = await extractPaperBytes("sample-paper.pdf", bytes);

    assert.equal(result.status, "success");
    assert.equal(result.filename, "sample-paper.pdf");
    assert.match(result.text, /The citation advantage of linking publications to research data/);
    assert.match(result.text, /Abstract/);
    assert.ok(result.text.length > 10_000);
  });

  it("returns a clear error for malformed PDF bytes", async () => {
    const result = await extractPaperBytes("malformed.pdf", new TextEncoder().encode("not a PDF"));

    assert.equal(result.status, "error");
    assert.equal(result.filename, "malformed.pdf");
    assert.equal(result.text, "");
    assert.equal(result.error.code, "INVALID_PDF");
    assert.match(result.error.message, /valid, unprotected PDF/);
  });

  it("reports valid PDFs that contain no text and explains the OCR limitation", async () => {
    const result = await extractPaperBytes("blank.pdf", makeBlankPdf());

    assert.equal(result.status, "empty");
    assert.equal(result.filename, "blank.pdf");
    assert.equal(result.text, "");
    assert.equal(result.error.code, "NO_TEXT");
    assert.match(result.error.message, /scanned or image-only PDF/);
    assert.match(result.error.message, /OCR is not available/);
  });
});

it("enforces text limits and reports cancellation explicitly", async () => {
  const bytes = new Uint8Array(await readFile(new URL("../fixtures/papers/sample-paper.pdf", import.meta.url)));
  const limited = await extractPaperBytes("paper.pdf", bytes.slice(), { maxCharacters: 10 });
  assert.equal(limited.status, "error");
  if (limited.status === "error") assert.equal(limited.error.code, "LIMIT_EXCEEDED");
  const controller = new AbortController(); controller.abort();
  const cancelled = await extractPaperBytes("paper.pdf", bytes.slice(), { signal: controller.signal });
  assert.equal(cancelled.status, "error");
  if (cancelled.status === "error") assert.equal(cancelled.error.code, "CANCELLED");
});
