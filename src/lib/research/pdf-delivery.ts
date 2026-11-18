/**
 * License-based PDF delivery to the viewer (T0045; plan §5.3, §10.1, §11.1, Approval Gate G1).
 *
 * G1 as accepted: stored copies are served, through short-lived signed URLs and never publicly, only for versions
 * whose license is CC BY, CC BY-SA, CC BY-NC* (BY-NC, BY-NC-SA, BY-NC-ND) or CC0. Every other version (arXiv's
 * default license, any other license, and a null `license_url`, which means "unknown" and is treated as the most
 * restrictive) loads from `https://arxiv.org/pdf/<id>vN`, which T0039 measured to load cross-origin in pdf.js.
 *
 * NC licenses are allowed only while the product charges no money (the owner's G2/G3 condition); see the Known
 * Issues entry for this ticket before the product starts charging.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { findSourceFile, PAPER_SOURCES_BUCKET } from "../ingestion/sources.ts";
import { WorkspaceError } from "../paper-workspaces-http.ts";
import {
  ArxivIdSchema, ArxivVersionSchema, PaperPdfDeliverySchema, PaperVersionStatusSchema, UuidSchema,
  type LicenseKind, type PaperPdfDelivery,
} from "./contracts.ts";
import { requirePaperScope } from "./papers-store.ts";
import type { RouteResult } from "./submission.ts";

/** §5.3: the lifetime of a signed URL for a stored copy. */
export const PDF_SIGNED_URL_SECONDS = 300;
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

/** G1: whether the stored copy of a version with this license may be served (through a signed URL). */
export function allowsStoredDelivery(license: PaperLicense): boolean {
  return STORED_DELIVERY_LICENSES.has(license.kind);
}

/** The canonical arXiv PDF the viewer loads in `arxiv` mode. */
export function arxivPdfViewUrl(arxivId: string, version: number): string {
  return `https://arxiv.org/pdf/${ArxivIdSchema.parse(arxivId)}v${ArxivVersionSchema.parse(version)}`;
}

const versionRow = z.object({
  paper_id: UuidSchema, version: ArxivVersionSchema, title: z.string().min(1), authors: z.array(z.string().min(1)),
  license_url: z.string().min(1).nullable(), status: PaperVersionStatusSchema,
});

const versionNotFound = () => new WorkspaceError("PAPER_VERSION_NOT_FOUND", "This paper could not be found.", 404);

export type PdfDeliveryOptions = { now?: () => number };

/**
 * `GET /api/research/papers/{pvId}/pdf`. The library check comes first, so any version outside the caller's library
 * (including malformed IDs) is a 404 before anything about it is read. A version with no stored PDF is a 409:
 * `PDF_UNAVAILABLE` when arXiv withdrew it, otherwise `PDF_NOT_READY`.
 */
export async function getPaperPdfDelivery(
  client: SupabaseClient, userId: string, paperVersionId: string, options: PdfDeliveryOptions = {},
): Promise<RouteResult<PaperPdfDelivery>> {
  if (!UuidSchema.safeParse(paperVersionId).success) throw versionNotFound();
  await requirePaperScope(client, userId, [paperVersionId]);

  const { data, error } = await client.from("paper_versions").select("paper_id,version,title,authors,license_url,status")
    .eq("id", paperVersionId).maybeSingle();
  if (error) throw error;
  if (!data) throw versionNotFound();
  const version = versionRow.parse(data);
  const paper = await client.from("papers").select("arxiv_id").eq("id", version.paper_id).maybeSingle();
  if (paper.error) throw paper.error;
  if (!paper.data) throw versionNotFound();
  const arxivId = ArxivIdSchema.parse(paper.data["arxiv_id"]);

  const pdf = await findSourceFile(client, paperVersionId, "pdf");
  if (!pdf) {
    throw version.status === "unavailable"
      ? new WorkspaceError("PDF_UNAVAILABLE", "arXiv has no full text for this version.", 409)
      : new WorkspaceError("PDF_NOT_READY", "This paper's PDF isn't ready yet. Try again shortly.", 409);
  }

  const license = classifyLicense(version.license_url);
  const attribution = {
    title: version.title, authors: version.authors, arxivId, version: version.version,
    absUrl: `https://arxiv.org/abs/${arxivId}v${version.version}`,
  };
  const common = { sha256: pdf.sha256, byteSize: pdf.byteSize, license, attribution };
  if (!allowsStoredDelivery(license)) {
    return { status: 200, body: PaperPdfDeliverySchema.parse({ delivery: "arxiv", url: arxivPdfViewUrl(arxivId, version.version), expiresAt: null, ...common }) };
  }
  const now = (options.now ?? Date.now)();
  const signed = await client.storage.from(PAPER_SOURCES_BUCKET).createSignedUrl(pdf.storagePath, PDF_SIGNED_URL_SECONDS);
  if (signed.error) throw signed.error;
  return {
    status: 200,
    body: PaperPdfDeliverySchema.parse({
      delivery: "stored", url: signed.data.signedUrl, expiresAt: new Date(now + PDF_SIGNED_URL_SECONDS * 1000).toISOString(), ...common,
    }),
  };
}
