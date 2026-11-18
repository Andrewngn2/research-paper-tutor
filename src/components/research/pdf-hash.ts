/**
 * The viewer's file check (plan §5.3): the SHA-256 of the loaded bytes must equal the hash of the bytes the server
 * processed (`source_files.sha256`), because every stored offset and quad points into exactly those bytes. Uses
 * WebCrypto, which browsers expose only in secure contexts (HTTPS and localhost) and Node exposes globally.
 */

export type PdfHashCheck =
  | { ok: true; actual: string }
  | { ok: false; actual: string; expected: string };

/** Lowercase hex SHA-256 of the bytes. */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Compares the bytes' SHA-256 with the expected hash; the comparison ignores hex letter case. */
export async function checkPdfHash(bytes: ArrayBuffer, expected: string): Promise<PdfHashCheck> {
  const actual = await sha256Hex(bytes);
  const wanted = expected.trim().toLowerCase();
  return actual === wanted ? { ok: true, actual } : { ok: false, actual, expected: wanted };
}
