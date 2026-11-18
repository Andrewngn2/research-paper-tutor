/**
 * Tiny PDFs written byte by byte for the T0046 tests: text pages in the standard Helvetica font (no embedded font, so
 * nothing third-party is committed), an encrypted PDF that needs a user password, and helpers to break them. Not a
 * test file (the runner loads tests/*.test.mts).
 */

export type TextRun = { x: number; y: number; size: number; text: string };

function escapePdfString(text: string): string {
  return text.replace(/[\\()]/g, (character) => `\\${character}`);
}

/** A page content stream that draws each run with Helvetica at its position. */
function contentStream(runs: readonly TextRun[]): string {
  return runs.map((run) => `BT /F1 ${run.size} Tf ${run.x} ${run.y} Td (${escapePdfString(run.text)}) Tj ET`).join("\n");
}

/** Assembles numbered objects into a PDF with a correct cross-reference table. */
function assemble(objects: readonly string[], trailerExtra = ""): Uint8Array<ArrayBuffer> {
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailerExtra}>>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

/** A PDF with one US Letter page per entry, each drawing its runs. A page with no runs has no text. */
export function textPdf(pages: ReadonlyArray<readonly TextRun[]>, options: { rotate?: number } = {}): Uint8Array<ArrayBuffer> {
  const pageIds = pages.map((_, index) => 4 + index * 2);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  pages.forEach((runs, index) => {
    const stream = contentStream(runs);
    const rotate = options.rotate ? ` /Rotate ${options.rotate}` : "";
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]${rotate} /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[index] + 1} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  return assemble(objects);
}

/**
 * A one-page PDF encrypted with the standard security handler (RC4, revision 2) whose /U entry matches no password,
 * so pdf.js asks for a user password and cannot open it.
 */
export function encryptedPdf(): Uint8Array<ArrayBuffer> {
  const hex32 = (byte: string) => `<${byte.repeat(32)}>`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>",
    "<< /Length 4 >>\nstream\nxxxx\nendstream",
    `<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O ${hex32("ab")} /U ${hex32("cd")} >>`,
  ];
  return assemble(objects, `/Encrypt 5 0 R /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>] `);
}

/** Body-text lines of a simple one-column page: 10 pt, 12 pt leading, starting at the top margin. */
export function bodyLines(lines: readonly string[], options: { x?: number; top?: number; size?: number; leading?: number } = {}): TextRun[] {
  const { x = 72, top = 700, size = 10, leading = 12 } = options;
  return lines.map((text, index) => ({ x, y: top - index * leading, size, text }));
}
