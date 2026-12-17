/**
 * License-based PDF delivery to the viewer (T0045; plan §5.3, §10.1, §11.1, Approval Gate G1).
 *
 * G1 as accepted: stored copies are served only by this app's own authorized route, never publicly, and only for
 * versions whose license is CC BY, CC BY-SA, CC BY-NC* (BY-NC, BY-NC-SA, BY-NC-ND) or CC0. Every other version (arXiv's
 * default license, any other license, and a null `license_url`, which means "unknown" and is treated as the most
 * restrictive) loads from `https://arxiv.org/pdf/<id>vN`, which T0039 measured to load cross-origin in pdf.js.
 *
 * NC licenses are allowed only while the product charges no money (the owner's G2/G3 condition); see the Known
 * Issues entry for this ticket before the product starts charging.
 */
import type { Db } from "../db.ts";
import { z } from "zod";
import type { FileStore } from "../file-store.ts";
import { findSourceFile, sourceFileKey, type StoredSource } from "../ingestion/sources.ts";
import { WorkspaceError } from "../paper-workspaces-http.ts";
import {
  ArxivIdSchema, ArxivVersionSchema, PaperPdfDeliverySchema, PaperVersionStatusSchema, UuidSchema,
  type LicenseKind, type PaperPdfDelivery,
} from "./contracts.ts";
import { requirePaperScope } from "./papers-store.ts";
import type { RouteResult } from "./submission.ts";

/** Extra response headers for the delivery route (§10.1, §11.1). */
export const PDF_DELIVERY_HEADERS: Readonly<Record<string, string>> = Object.freeze({ "Referrer-Policy": "no-referrer" });

export type PaperLicense = { url: string | null; kind: LicenseKind; name: string | null };

/** The license kinds whose stored copies may be served (G1). */
export const STORED_DELIVERY_LICENSES: ReadonlySet<LicenseKind> = new Set(["cc-by", "cc-by-sa", "cc-by-nc", "cc-by-nc-sa", "cc-by-nc-nd", "cc0"]);

const CC_LICENSE = /^https?:\/\/(?:www\.)?creativecommons\.org\/licenses\/(by|by-sa|by-nc|by-nc-sa|by-nc-nd|by-nd)\/(\d\.\d)\/?$/;
const CC0_LICENSE = /^https?:\/\/(?:www\.)?creativecommons\.org\/publicdomain\/zero\/(1\.0)\/?$/;
const ARXIV_LICENSE = /^https?:\/\/(?:www\.)?arxiv\.org\/licenses\/([A-Za-z0-9._/-]+?)\/?$/;
const CC_KINDS: Readonly<Record<string, LicenseKind>> = {
  by: "cc-by", "by-sa": "cc-by-sa", "by-nc": "cc-by-nc", "by-nc-sa": "cc-by-nc-sa", "by-nc-nd": "cc-by-nc-nd", "by-nd": "other",
};
const ARXIV_LICENSE_NAMES: Readonly<Record<string, string>> = {
  "nonexclusive-distrib/1.0": "arXiv non-exclusive license to distribute",
  "assumed-1991-2003": "arXiv assumed license (1991–2003)",
};

/**
 * Classifies a version's `license_url`. Only exact, unported CC license URLs (optionally with a trailing slash)
 * count as CC; anything unrecognized is `other`, and null is `unknown`. Both of those load from arXiv.
 */
export function classifyLicense(licenseUrl: string | null): PaperLicense {
  if (licenseUrl === null) return { url: null, kind: "unknown", name: null };
  const cc = CC_LICENSE.exec(licenseUrl);
  if (cc) return { url: licenseUrl, kind: CC_KINDS[cc[1]] ?? "other", name: `CC ${cc[1].toUpperCase()} ${cc[2]}` };
  const cc0 = CC0_LICENSE.exec(licenseUrl);
  if (cc0) return { url: licenseUrl, kind: "cc0", name: `CC0 ${cc0[1]}` };
  const arxiv = ARXIV_LICENSE.exec(licenseUrl);
  if (arxiv) return { url: licenseUrl, kind: "arxiv", name: ARXIV_LICENSE_NAMES[arxiv[1]] ?? "arXiv license" };
  return { url: licenseUrl, kind: "other", name: null };
}

/** G1: whether the stored copy of a version with this license may be served (by {@link storedPdfPath}'s route). */
export function allowsStoredDelivery(license: PaperLicense): boolean {
  return STORED_DELIVERY_LICENSES.has(license.kind);
}

/** The canonical arXiv PDF the viewer loads in `arxiv` mode. */
export function arxivPdfViewUrl(arxivId: string, version: number): string {
  return `https://arxiv.org/pdf/${ArxivIdSchema.parse(arxivId)}v${ArxivVersionSchema.parse(version)}`;
}

/** The same-origin route that serves a version's stored PDF bytes (`stored` delivery's `url`). */
export function storedPdfPath(paperVersionId: string): string {
  return `/api/research/papers/${UuidSchema.parse(paperVersionId)}/pdf/file`;
}

const versionRow = z.object({
  paper_id: UuidSchema, version: ArxivVersionSchema, title: z.string().min(1), authors: z.array(z.string().min(1)),
  license_url: z.string().min(1).nullable(), status: PaperVersionStatusSchema,
});
const paperRow = z.object({ arxiv_id: ArxivIdSchema });

const versionNotFound = () => new WorkspaceError("PAPER_VERSION_NOT_FOUND", "This paper could not be found.", 404);

type DeliveryFacts = { pdf: StoredSource; license: PaperLicense; attribution: PaperPdfDelivery["attribution"]; arxivPdfUrl: string };

/**
 * What delivery needs to know about one of the caller's versions. The library check comes first, so any version
 * outside the caller's library (including malformed IDs) is a 404 before anything about it is read. A version with
 * no stored PDF is a 409: `PDF_UNAVAILABLE` when arXiv withdrew it, otherwise `PDF_NOT_READY`.
 */
async function loadDeliveryFacts(db: Db, userId: string, paperVersionId: string): Promise<DeliveryFacts> {
  if (!UuidSchema.safeParse(paperVersionId).success) throw versionNotFound();
  await requirePaperScope(db, userId, [paperVersionId]);

  const { data, error } = await db.rows(
    "select paper_id, version, title, authors, license_url, status from public.paper_versions where id = $1",
    [paperVersionId],
  );
  if (error) throw error;
  if (!data[0]) throw versionNotFound();
  const version = versionRow.parse(data[0]);
  const paper = await db.rows("select arxiv_id from public.papers where id = $1", [version.paper_id]);
  if (paper.error) throw paper.error;
  if (!paper.data[0]) throw versionNotFound();
  const arxivId = paperRow.parse(paper.data[0]).arxiv_id;

  const pdf = await findSourceFile(db, paperVersionId, "pdf");
  if (!pdf) {
    throw version.status === "unavailable"
      ? new WorkspaceError("PDF_UNAVAILABLE", "arXiv has no full text for this version.", 409)
      : new WorkspaceError("PDF_NOT_READY", "This paper's PDF isn't ready yet. Try again shortly.", 409);
  }
  return {
    pdf,
    license: classifyLicense(version.license_url),
    attribution: {
      title: version.title, authors: version.authors, arxivId, version: version.version,
      absUrl: `https://arxiv.org/abs/${arxivId}v${version.version}`,
    },
    arxivPdfUrl: arxivPdfViewUrl(arxivId, version.version),
  };
}

/**
 * `GET /api/research/papers/{pvId}/pdf`: how the viewer loads the version's PDF. `stored` (G1 licenses only) points at
 * {@link storedPdfPath}, which serves the stored bytes to the same caller; everything else loads from arxiv.org.
 */
export async function getPaperPdfDelivery(db: Db, userId: string, paperVersionId: string): Promise<RouteResult<PaperPdfDelivery>> {
  const { pdf, license, attribution, arxivPdfUrl } = await loadDeliveryFacts(db, userId, paperVersionId);
  const common = { sha256: pdf.sha256, byteSize: pdf.byteSize, license, attribution };
  const stored = allowsStoredDelivery(license);
  return {
    status: 200,
    body: PaperPdfDeliverySchema.parse({ delivery: stored ? "stored" : "arxiv", url: stored ? storedPdfPath(paperVersionId) : arxivPdfUrl, ...common }),
  };
}

/**
 * `GET /api/research/papers/{pvId}/pdf/file`: the stored PDF's bytes, after the same checks as
 * {@link getPaperPdfDelivery}. A version whose license does not allow serving the stored copy is a 403
 * (`STORED_PDF_NOT_ALLOWED`; the viewer loads it from arxiv.org instead). A recorded PDF missing from the file store
 * is an internal error.
 */
export async function readStoredPaperPdf(db: Db, files: FileStore, userId: string, paperVersionId: string): Promise<Uint8Array> {
  const { pdf, license } = await loadDeliveryFacts(db, userId, paperVersionId);
  if (!allowsStoredDelivery(license)) {
    throw new WorkspaceError("STORED_PDF_NOT_ALLOWED", "This paper's license doesn't allow serving a stored copy; it loads from arXiv.", 403);
  }
  const bytes = await files.get(sourceFileKey(pdf.storagePath));
  if (!bytes) throw new Error("The stored PDF is missing from the file store.");
  return bytes;
}

/** The stored-PDF response: the bytes inline, never cached, with the delivery headers (§10.1, §11.1). */
export function storedPdfResponse(bytes: Uint8Array): Response {
  return new Response(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), {
    status: 200,
    headers: {
      ...PDF_DELIVERY_HEADERS,
      "Content-Type": "application/pdf",
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
