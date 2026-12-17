/**
 * The source steps (T0045; plan §5.1, §5.3–5.4, §9.1): `download_pdf`, `download_html` and `store`.
 *
 * **How bytes pass between steps.** Each step may run in a different serverless invocation, and nothing but the
 * database and the file store survives between them, so bytes are never handed from one step to the next. Each
 * download step stores what it downloaded before it completes: it writes the verified bytes to the private
 * `paper-sources` area of the file store (T0138; Supabase Storage before) at their content-addressed path and records
 * the `source_files` row. The `store` step then checks that the recorded PDF object is really stored and hands the job
 * on to `build_pdf` (T0046), which reads the PDF back by its row. `readable` (§10.2: a PDF row exists) therefore becomes true when the PDF is stored,
 * which is at the end of `download_pdf`; `progress.pdfStored` is set by `store` once the object is confirmed.
 *
 * **Content addressing.** An object lives at `sha256/<first two hex>/<sha256>.<ext>` and is written without
 * overwriting; "already exists" counts as success, because the same path can only hold the same bytes. So one
 * object serves every version, account and job that needs those bytes, and a duplicate run after a lost lease
 * neither overwrites nor duplicates anything. Rows are insert-if-absent on `(paper_version_id, kind)`; the first
 * stored row wins and later runs report it.
 *
 * **Network.** One gated request per download step (the global ≥3 s arXiv gate, §5.1), to canonical URLs that need
 * no redirect (`redirect: "error"`): `https://export.arxiv.org/pdf/<id>vN` and `https://arxiv.org/html/<id>vN`.
 * Bodies are read with a size bound (PDF ≤50 MB, HTML ≤15 MB) and a per-request timeout.
 *
 * **HTML is optional enrichment.** A missing (404/410), oversized or failed conversion is recorded as "HTML
 * unavailable" (no `html` row, plus a log line) and the job continues. Transient HTML failures are retried, but on
 * the step's last attempt they too become "unavailable" instead of failing the job.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Db } from "../db.ts";
import { FileExistsError, getFileStore, type FileStore } from "../file-store.ts";
import { ArxivIdSchema, ArxivVersionSchema, Sha256Schema, UuidSchema } from "../research/contracts.ts";
import { ArxivError, createArxivDownloader, createArxivRequestGate, type RequestGate } from "./arxiv-fetch.ts";
import { IngestionStepError, type StepContext, type StepHandler, type StepResult } from "./jobs.ts";
import { stepFailureForError } from "./resolve.ts";

/** The file-store area for stored sources: an object lives at `paper-sources/<storage_path>`. */
export const PAPER_SOURCES_BUCKET = "paper-sources";
/** §5.4; equals the `source_files.byte_size` check and the size limit enforced on every stored source (50 MiB). */
export const MAX_PDF_BYTES = 52_428_800;
/** §5.4. */
export const MAX_HTML_BYTES = 15 * 1024 * 1024;
/** Per-request timeouts, covering the whole body read (a 50 MB PDF needs more than the metadata default of 15 s). */
export const PDF_REQUEST_TIMEOUT_MS = 60_000;
export const HTML_REQUEST_TIMEOUT_MS = 30_000;
/** The step stops this long before the invocation's deadline, so its result can still be recorded. */
const DEADLINE_MARGIN_MS = 10_000;

export type SourceKind = "pdf" | "html";
/** The only content types stored sources may have (what the old `paper-sources` bucket allowed). */
const CONTENT_TYPES: Readonly<Record<SourceKind, string>> = { pdf: "application/pdf", html: "text/html" };

const versionedId = (arxivId: string, version: number) => `${ArxivIdSchema.parse(arxivId)}v${ArxivVersionSchema.parse(version)}`;

/** The canonical, non-redirecting PDF URL on the programmatic host (§5.1). */
export function arxivPdfDownloadUrl(arxivId: string, version: number): string {
  return `https://export.arxiv.org/pdf/${versionedId(arxivId, version)}`;
}

/** The version-exact LaTeXML HTML (§5.1). HTML exists only on arxiv.org; ar5iv is not used. */
export function arxivHtmlUrl(arxivId: string, version: number): string {
  return `https://arxiv.org/html/${versionedId(arxivId, version)}`;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** `sha256/<first two hex>/<sha256>.<ext>` in the `paper-sources` area, as the `source_files.storage_path` check requires. */
export function sourceStoragePath(sha256: string, kind: SourceKind): string {
  const hash = Sha256Schema.parse(sha256);
  return `sha256/${hash.slice(0, 2)}/${hash}.${kind}`;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

export function startsWithPdfMagic(bytes: Uint8Array): boolean {
  return bytes.length >= PDF_MAGIC.length && PDF_MAGIC.every((byte, index) => bytes[index] === byte);
}

export type HtmlUnavailableReason = "not_found" | "too_large" | "not_latexml" | "conversion_failed" | "gave_up";

/**
 * Why a downloaded arXiv HTML page is not a usable LaTeXML conversion, or null when it is. arXiv's converted pages
 * carry LaTeXML's generator comment and the `ltx_document` class; a conversion that aborted says so in the page.
 */
export function htmlConversionProblem(bytes: Uint8Array): HtmlUnavailableReason | null {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (!/Generated by LaTeXML/i.test(text) && !/class="[^"]*\bltx_document\b/.test(text)) return "not_latexml";
  if (/Conversion to HTML had a Fatal error/i.test(text)) return "conversion_failed";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------------------------------------------

export type StoredSource = { sha256: string; byteSize: number; storagePath: string };

const sourceRow = z.object({
  sha256: Sha256Schema, byte_size: z.int().min(1).max(MAX_PDF_BYTES), storage_path: z.string().min(1).max(100),
});

/** The version's stored source of this kind, or null. */
export async function findSourceFile(db: Db, paperVersionId: string, kind: SourceKind): Promise<StoredSource | null> {
  const { data, error } = await db.rows(
    "select sha256, byte_size, storage_path from public.source_files where paper_version_id = $1 and kind = $2",
    [UuidSchema.parse(paperVersionId), kind],
  );
  if (error) throw error;
  if (!data[0]) return null;
  const row = sourceRow.parse(data[0]);
  if (row.storage_path !== sourceStoragePath(row.sha256, kind)) throw new Error("A source_files row has an unexpected storage path.");
  return { sha256: row.sha256, byteSize: row.byte_size, storagePath: row.storage_path };
}

/** The file-store key of a stored source's `storage_path`. */
export function sourceFileKey(storagePath: string): string {
  return `${PAPER_SOURCES_BUCKET}/${storagePath}`;
}

/**
 * Writes the bytes to their content-addressed path, never overwriting, within the 50 MiB limit and only as PDF or
 * HTML. Returns whether this call created the object; an existing object at that path holds the same bytes, so it
 * counts as success.
 */
export async function putSourceObject(files: FileStore, path: string, bytes: Uint8Array, kind: SourceKind): Promise<"uploaded" | "existed"> {
  if (!Object.hasOwn(CONTENT_TYPES, kind)) throw new Error("Only PDF and HTML sources can be stored.");
  try {
    await files.put(sourceFileKey(path), bytes, { maxBytes: MAX_PDF_BYTES });
    return "uploaded";
  } catch (error: unknown) {
    if (error instanceof FileExistsError) return "existed";
    throw error;
  }
}

/**
 * Stores verified bytes for a version: the object first, then the row (insert-if-absent on `(version, kind)`).
 * Returns the row that is stored afterward, which is an earlier run's row if one won.
 */
export async function storeSource(
  db: Db, files: FileStore, paperVersionId: string, kind: SourceKind, bytes: Uint8Array, fetchedUrl: string,
): Promise<StoredSource & { object: "uploaded" | "existed" }> {
  const sha256 = sha256Hex(bytes);
  const storagePath = sourceStoragePath(sha256, kind);
  const object = await putSourceObject(files, storagePath, bytes, kind);
  const { error } = await db.execute(
    `insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (paper_version_id, kind) do nothing`,
    [paperVersionId, kind, sha256, bytes.byteLength, storagePath, fetchedUrl],
  );
  if (error) throw error;
  const stored = await findSourceFile(db, paperVersionId, kind);
  if (!stored) throw new Error("The source_files row was not stored.");
  return { ...stored, object };
}

// ---------------------------------------------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------------------------------------------

type VersionRef = { paperVersionId: string; arxivId: string; version: number };

async function loadVersionRef(db: Db, paperVersionId: string | null): Promise<VersionRef> {
  if (!paperVersionId) throw new IngestionStepError({ outcome: "dead", code: "VERSION_MISSING" });
  const { data, error } = await db.rows("select paper_id, version from public.paper_versions where id = $1", [paperVersionId]);
  if (error) throw error;
  const version = z.object({ paper_id: UuidSchema, version: ArxivVersionSchema }).nullable().parse(data[0] ?? null);
  if (!version) throw new IngestionStepError({ outcome: "dead", code: "VERSION_MISSING" });
  const paper = await db.rows("select arxiv_id from public.papers where id = $1", [version.paper_id]);
  if (paper.error) throw paper.error;
  const arxivId = ArxivIdSchema.safeParse(z.object({ arxiv_id: z.unknown() }).nullable().parse(paper.data[0] ?? null)?.arxiv_id);
  if (!arxivId.success) throw new IngestionStepError({ outcome: "dead", code: "PAPER_MISSING" });
  return { paperVersionId, arxivId: arxivId.data, version: version.version };
}

export type SourceStepDependencies = {
  fetch?: typeof fetch;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  /** The arXiv request gate for this run's database. Defaults to the global Postgres gate. */
  gate?: (db: Db) => RequestGate;
  log?: (event: Record<string, unknown>) => void;
  /** Where sources are stored. Defaults to the app's file store ({@link getFileStore}). */
  files?: FileStore;
};

const filesFor = (dependencies: Pick<SourceStepDependencies, "files">): FileStore => dependencies.files ?? getFileStore();

function downloaderFor(dependencies: SourceStepDependencies, db: Db, requestTimeoutMs: number) {
  const gate = (dependencies.gate ?? ((value: Db) => createArxivRequestGate(value)))(db);
  return createArxivDownloader({ fetch: dependencies.fetch, sleep: dependencies.sleep, now: dependencies.now, gate, requestTimeoutMs });
}

function stepSignal(context: StepContext, now: () => number): AbortSignal {
  return AbortSignal.timeout(Math.max(1000, context.deadline - now() - DEADLINE_MARGIN_MS));
}

const defaultLog = (event: Record<string, unknown>) => console.warn(JSON.stringify(event));

/**
 * `download_pdf`: skipped when the version already has a PDF row. Otherwise one gated GET of the canonical PDF URL,
 * bounded to 50 MB, a `%PDF-` check and SHA-256, then the content-addressed object and the row. Failures: 404/410 →
 * `failed: PDF_NOT_AVAILABLE`; over 50 MB → `failed: PDF_TOO_LARGE`; not a PDF → `failed: NOT_A_PDF`; anything
 * transient → retry with backoff (429 waits for Retry-After).
 */
export function createDownloadPdfStep(dependencies: SourceStepDependencies = {}): StepHandler {
  const now = dependencies.now ?? Date.now;
  const log = dependencies.log ?? defaultLog;
  return async (context: StepContext): Promise<StepResult> => {
    const { db, job } = context;
    try {
      const ref = await loadVersionRef(db, job.paperVersionId);
      if (await findSourceFile(db, ref.paperVersionId, "pdf")) return { nextStep: "download_html" };
      const url = arxivPdfDownloadUrl(ref.arxivId, ref.version);
      const download = downloaderFor(dependencies, db, PDF_REQUEST_TIMEOUT_MS);
      let bytes: Uint8Array;
      try {
        bytes = await download(url, MAX_PDF_BYTES, stepSignal(context, now));
      } catch (error: unknown) {
        if (error instanceof ArxivError && error.code === "NOT_AVAILABLE") throw new IngestionStepError({ outcome: "failed", code: "PDF_NOT_AVAILABLE" });
        if (error instanceof ArxivError && error.code === "TOO_LARGE") throw new IngestionStepError({ outcome: "failed", code: "PDF_TOO_LARGE" });
        throw error;
      }
      if (!startsWithPdfMagic(bytes)) throw new IngestionStepError({ outcome: "failed", code: "NOT_A_PDF" });
      const stored = await storeSource(db, filesFor(dependencies), ref.paperVersionId, "pdf", bytes, url);
      log({ event: "ingestion_source_stored", jobId: job.id, kind: "pdf", object: stored.object, byteSize: stored.byteSize });
      return { nextStep: "download_html" };
    } catch (error: unknown) {
      throw error instanceof IngestionStepError ? error : new IngestionStepError(stepFailureForError(error, now()));
    }
  };
}

/**
 * `download_html`: skipped when the version already has an HTML row. Otherwise one gated GET of the version-exact
 * HTML, bounded to 15 MB, a LaTeXML check, then the content-addressed object and the row. HTML is non-fatal: a
 * 404/410, an oversized page or a failed conversion records "HTML unavailable" and continues to `store`; transient
 * failures are retried until the step's last attempt, which also continues without HTML.
 */
export function createDownloadHtmlStep(dependencies: SourceStepDependencies = {}): StepHandler {
  const now = dependencies.now ?? Date.now;
  const log = dependencies.log ?? defaultLog;
  return async (context: StepContext): Promise<StepResult> => {
    const { db, job } = context;
    const unavailable = (reason: HtmlUnavailableReason): StepResult => {
      log({ event: "ingestion_html_unavailable", jobId: job.id, reason });
      return { nextStep: "store" };
    };
    try {
      const ref = await loadVersionRef(db, job.paperVersionId);
      if (await findSourceFile(db, ref.paperVersionId, "html")) return { nextStep: "store" };
      const url = arxivHtmlUrl(ref.arxivId, ref.version);
      const download = downloaderFor(dependencies, db, HTML_REQUEST_TIMEOUT_MS);
      let bytes: Uint8Array;
      try {
        bytes = await download(url, MAX_HTML_BYTES, stepSignal(context, now));
      } catch (error: unknown) {
        if (error instanceof ArxivError && error.code === "NOT_AVAILABLE") return unavailable("not_found");
        if (error instanceof ArxivError && error.code === "TOO_LARGE") return unavailable("too_large");
        throw error;
      }
      const problem = htmlConversionProblem(bytes);
      if (problem) return unavailable(problem);
      const stored = await storeSource(db, filesFor(dependencies), ref.paperVersionId, "html", bytes, url);
      log({ event: "ingestion_source_stored", jobId: job.id, kind: "html", object: stored.object, byteSize: stored.byteSize });
      return { nextStep: "store" };
    } catch (error: unknown) {
      const failure = error instanceof IngestionStepError ? error.failure : stepFailureForError(error, now());
      // A bug (dead) still stops the job; anything else on the last attempt gives up on HTML only.
      if (failure.outcome !== "dead" && job.attempts >= job.maxAttempts) return unavailable("gave_up");
      throw new IngestionStepError(failure);
    }
  };
}

/**
 * Whether the object is stored. `false` only when the file is missing; every other failure (an invalid key, an
 * unreadable folder) throws, so the step retries instead of calling the object missing (T0121).
 */
async function objectExists(files: FileStore, path: string): Promise<boolean> {
  return files.exists(sourceFileKey(path));
}

/**
 * `store`: confirms the stored PDF before the build reads it. With no PDF row (it cannot be missing after
 * `download_pdf`, but a row could be removed by hand) the job goes back to `download_pdf`; a PDF row whose object is
 * missing from the file store is `dead: SOURCE_OBJECT_MISSING`, because the row is immutable and needs an operator. The
 * HTML object is not checked: HTML stays optional, and its build step (Phase 2) treats a problem as non-fatal. On
 * success it sets `progress.pdfStored` and hands on to `build_pdf` (T0046).
 */
export function createStoreStep(dependencies: Pick<SourceStepDependencies, "now" | "files"> = {}): StepHandler {
  const now = dependencies.now ?? Date.now;
  return async (context: StepContext): Promise<StepResult> => {
    const { db, job } = context;
    try {
      const ref = await loadVersionRef(db, job.paperVersionId);
      const pdf = await findSourceFile(db, ref.paperVersionId, "pdf");
      if (!pdf) return { nextStep: "download_pdf" };
      if (!(await objectExists(filesFor(dependencies), pdf.storagePath))) throw new IngestionStepError({ outcome: "dead", code: "SOURCE_OBJECT_MISSING" });
      return { nextStep: "build_pdf", progress: { pdfStored: true } };
    } catch (error: unknown) {
      throw error instanceof IngestionStepError ? error : new IngestionStepError(stepFailureForError(error, now()));
    }
  };
}
