/**
 * The `build_pdf` step (T0046; plan §5.4, §5.6): reads the stored PDF back from the private `paper-sources` bucket,
 * checks it against its `source_files` row, builds the PDF layer and the PDF-only elements, stores the build in one
 * transaction, and hands the job on to `chunk` (T0047). `build_html` and `align` are Phase 2, so Phase 1 skips them;
 * until T0047 ships, the job waits at `chunk` unclaimed (T0043 decision 3).
 *
 * Idempotent (§5.4): a ready build for `(version, PDF_BUILDER_VERSION, PDF source)` is reused without downloading
 * or parsing; storing again returns the stored build; a leftover `building` build is replaced by the SQL function.
 *
 * Failures:
 * - pdf.js cannot open the bytes (not a PDF, truncated, encrypted with a user password) → `failed: PDF_UNPARSEABLE`;
 * - over a §5.4 limit (bytes, pages, page-text characters, elements, 5 s per page, 120 s in total) →
 *   `failed: LIMIT_EXCEEDED`;
 * - no text on any page (a scanned paper; OCR is a non-goal) → `failed: NO_TEXT`;
 * - the stored object differs from its row's SHA-256 → `dead: SOURCE_HASH_MISMATCH`; the object is missing →
 *   `dead: SOURCE_OBJECT_MISSING` (both need an operator, as in T0045's `store`);
 * - storage or database errors, and running out of invocation time → retry with backoff.
 * The PDF stays readable after a failure, if delivery allows (§5.4).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { Sha256Schema, UuidSchema, type BuildQuality, type DocumentPage } from "../research/contracts.ts";
import { findDocumentBuild, storeDocumentBuild } from "../document/build-store.ts";
import { PDF_LAYER_LIMITS, PdfLayerDeadlineError, PdfLayerError, extractPdfLayer, type PdfLayerLimits } from "../document/pdf-layer.ts";
import { ElementLimitError, MAX_ELEMENTS, PDF_BUILDER_VERSION, buildPdfStructure } from "../document/pdf-structure.ts";
import { IngestionStepError, type StepContext, type StepHandler, type StepResult } from "./jobs.ts";
import { stepFailureForError } from "./resolve.ts";
import { MAX_PDF_BYTES, PAPER_SOURCES_BUCKET, sha256Hex, sourceStoragePath } from "./sources.ts";

/** The Phase 1 step after `build_pdf` (§5.4: `build_html` and `align` are Phase 2). */
export const NEXT_STEP_AFTER_BUILD_PDF = "chunk";
/** The step stops this long before the invocation's deadline, so the build can still be stored and recorded. */
const DEADLINE_MARGIN_MS = 20_000;

type PdfSource = { id: string; sha256: string; byteSize: number; storagePath: string };
const pdfSourceRow = z.object({
  id: UuidSchema, sha256: Sha256Schema, byte_size: z.int().min(1).max(MAX_PDF_BYTES), storage_path: z.string().min(1).max(100),
});

async function loadPdfSource(client: SupabaseClient, paperVersionId: string): Promise<PdfSource | null> {
  const { data, error } = await client.from("source_files").select("id,sha256,byte_size,storage_path")
    .eq("paper_version_id", paperVersionId).eq("kind", "pdf").maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = pdfSourceRow.parse(data);
  if (row.storage_path !== sourceStoragePath(row.sha256, "pdf")) throw new IngestionStepError({ outcome: "dead", code: "SOURCE_PATH_INVALID" });
  return { id: row.id, sha256: row.sha256, byteSize: row.byte_size, storagePath: row.storage_path };
}

/** Supabase Storage answers `download()` of a missing object with HTTP 400 and body `statusCode: "404"`. */
function isMissingObject(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  return ("status" in error && error.status === 404) || ("statusCode" in error && error.statusCode === "404");
}

async function downloadPdf(client: SupabaseClient, source: PdfSource): Promise<Uint8Array> {
  const { data, error } = await client.storage.from(PAPER_SOURCES_BUCKET).download(source.storagePath);
  if (error) {
    if (isMissingObject(error)) throw new IngestionStepError({ outcome: "dead", code: "SOURCE_OBJECT_MISSING" });
    throw error;
  }
  return new Uint8Array(await data.arrayBuffer());
}

function failureFor(error: unknown, now: number): IngestionStepError {
  if (error instanceof IngestionStepError) return error;
  if (error instanceof PdfLayerError) return new IngestionStepError({ outcome: "failed", code: error.code });
  if (error instanceof ElementLimitError) return new IngestionStepError({ outcome: "failed", code: "LIMIT_EXCEEDED" });
  if (error instanceof PdfLayerDeadlineError) return new IngestionStepError({ outcome: "retry", code: "STEP_TIMEOUT" });
  return new IngestionStepError(stepFailureForError(error, now));
}

export type BuildPdfStepDependencies = {
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
  /** Overrides for tests; production uses the §5.4 limits. */
  limits?: Partial<PdfLayerLimits & { maxElements: number }>;
};

const defaultLog = (event: Record<string, unknown>) => console.warn(JSON.stringify(event));

export function createBuildPdfStep(dependencies: BuildPdfStepDependencies = {}): StepHandler {
  const now = dependencies.now ?? Date.now;
  const log = dependencies.log ?? defaultLog;
  const limits = { ...PDF_LAYER_LIMITS, maxElements: MAX_ELEMENTS, ...dependencies.limits };
  return async (context: StepContext): Promise<StepResult> => {
    const { client, job } = context;
    try {
      const paperVersionId = job.paperVersionId;
      if (!paperVersionId) throw new IngestionStepError({ outcome: "dead", code: "VERSION_MISSING" });
      const source = await loadPdfSource(client, paperVersionId);
      // Cannot happen after `store`, but a row could be removed by hand; fetch it again, as `store` does.
      if (!source) return { nextStep: "download_pdf" };

      const existing = await findDocumentBuild(client, paperVersionId, PDF_BUILDER_VERSION, source.id);
      if (existing && (existing.status === "ready" || existing.status === "retired")) {
        log({ event: "ingestion_build_reused", jobId: job.id, buildId: existing.buildId, status: existing.status });
        return { nextStep: NEXT_STEP_AFTER_BUILD_PDF, progress: { pages: existing.quality.pageCount, elements: existing.quality.stats?.["elements"] ?? 0 } };
      }

      if (source.byteSize > limits.maxBytes) throw new IngestionStepError({ outcome: "failed", code: "LIMIT_EXCEEDED" });
      const startedAt = now();
      const bytes = await downloadPdf(client, source);
      if (bytes.byteLength !== source.byteSize || sha256Hex(bytes) !== source.sha256) {
        throw new IngestionStepError({ outcome: "dead", code: "SOURCE_HASH_MISMATCH" });
      }
      const layer = await extractPdfLayer(bytes, { limits, now, deadline: context.deadline - DEADLINE_MARGIN_MS });
      const parsedAt = now();
      const structure = buildPdfStructure(layer.pages, { maxElements: limits.maxElements });
      const quality: BuildQuality = { pageCount: layer.pages.length, warnings: structure.warnings, stats: structure.stats };
      const pages: DocumentPage[] = layer.pages.map((page) => ({
        page: page.page, viewBox: page.viewBox, rotation: page.rotation, text: page.text, lineBoxes: page.lineBoxes,
      }));
      const stored = await storeDocumentBuild(client, {
        paperVersionId, pdfSourceId: source.id, builderVersion: PDF_BUILDER_VERSION, extractorVersion: layer.extractorVersion,
        quality, pages, elements: structure.elements, relations: [],
      });
      log({
        event: "ingestion_build_stored", jobId: job.id, buildId: stored.buildId, created: stored.created,
        pages: pages.length, elements: structure.elements.length, chars: layer.stats.chars, warnings: structure.warnings.length,
        parseMs: parsedAt - startedAt, totalMs: now() - startedAt,
      });
      return { nextStep: NEXT_STEP_AFTER_BUILD_PDF, progress: { pages: pages.length, elements: structure.elements.length } };
    } catch (error: unknown) {
      const failure = failureFor(error, now());
      if (failure.failure.outcome !== "retry") log({ event: "ingestion_build_failed", jobId: job.id, code: failure.failure.code, reason: error instanceof PdfLayerError ? error.reason : undefined });
      throw failure;
    }
  };
}
