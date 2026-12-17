/**
 * Storing and finding document builds (T0046; plan §5.4 `build_pdf` idempotency, §9.1). Server-only: functions take
 * the database as a parameter (as `papers-store.ts` does) so tests can pass a test database.
 *
 * A build is stored in one transaction by the SQL function `insert_document_build` (migration
 * `20261118120000_document_builds.sql`): the build row, every page and every element, or nothing. Builds are
 * immutable and unique on `(paper_version_id, builder_version, pdf_source_id)`; storing again returns the stored
 * build (`created: false`), and a stored build still in `building`/`failed` is replaced.
 */
import type { Db } from "../db.ts";
import { z } from "zod";
import {
  BuildQualitySchema, DocumentContentSchema, ExtractorVersionSchema, UuidSchema,
  type BuildQuality, type DocumentElement, type DocumentPage, type ElementRelation,
} from "../research/contracts.ts";

export const BuildStatusSchema = z.enum(["building", "ready", "failed", "retired"]);
export type BuildStatus = z.infer<typeof BuildStatusSchema>;
const BuilderVersionSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

export const DocumentBuildInputSchema = z.strictObject({
  paperVersionId: UuidSchema,
  pdfSourceId: UuidSchema,
  builderVersion: BuilderVersionSchema,
  extractorVersion: ExtractorVersionSchema,
  quality: BuildQualitySchema,
});
export type DocumentBuildInput = z.infer<typeof DocumentBuildInputSchema> & {
  pages: DocumentPage[];
  elements: DocumentElement[];
  relations: ElementRelation[];
};

export type StoredBuild = { buildId: string; status: BuildStatus; created: boolean };
const storedRow = z.object({ build_id: UuidSchema, status: BuildStatusSchema, created: z.boolean() });

/**
 * Validates the build against the contracts (every span and line box inside its page text, IDs encoding ordinals,
 * section paths naming headings, ...) and stores it in one transaction. Throws a `ZodError` for invalid content
 * before any request, and the database error when the database rejects it.
 */
export async function storeDocumentBuild(db: Db, input: DocumentBuildInput): Promise<StoredBuild> {
  const header = DocumentBuildInputSchema.parse({
    paperVersionId: input.paperVersionId, pdfSourceId: input.pdfSourceId, builderVersion: input.builderVersion,
    extractorVersion: input.extractorVersion, quality: input.quality,
  });
  const content = DocumentContentSchema.parse({ pages: input.pages, elements: input.elements, relations: input.relations });
  if (header.quality.pageCount !== content.pages.length) throw new RangeError("quality.pageCount must equal the number of pages.");
  const { data, error } = await db.rpc("insert_document_build", {
    p_paper_version_id: header.paperVersionId, p_pdf_source_id: header.pdfSourceId, p_builder_version: header.builderVersion,
    p_extractor_version: header.extractorVersion, p_quality: header.quality, p_pages: content.pages,
    p_elements: content.elements, p_relations: content.relations,
  });
  if (error) throw error;
  const row = z.array(storedRow).length(1).parse(data)[0];
  return { buildId: row.build_id, status: row.status, created: row.created };
}

export type BuildSummary = { buildId: string; status: BuildStatus; extractorVersion: string; quality: BuildQuality };
const summaryRow = z.object({ id: UuidSchema, status: BuildStatusSchema, extractor_version: ExtractorVersionSchema, quality: BuildQualitySchema });

/** The stored build for this version, builder version and PDF source, or null. */
export async function findDocumentBuild(
  db: Db, paperVersionId: string, builderVersion: string, pdfSourceId: string,
): Promise<BuildSummary | null> {
  const { data, error } = await db.rows(
    `select id, status, extractor_version, quality from public.document_builds
     where paper_version_id = $1 and builder_version = $2 and pdf_source_id = $3`,
    [UuidSchema.parse(paperVersionId), BuilderVersionSchema.parse(builderVersion), UuidSchema.parse(pdfSourceId)],
  );
  if (error) throw error;
  if (!data[0]) return null;
  const row = summaryRow.parse(data[0]);
  return { buildId: row.id, status: row.status, extractorVersion: row.extractor_version, quality: row.quality };
}
