/**
 * The source steps (T0045; plan §5.1, §5.3–5.4, §9.1): `download_pdf`, `download_html` and `store`.
 *
 * **How bytes pass between steps.** Each step may run in a different serverless invocation, and nothing but the
 * database and the bucket survives between them, so bytes are never handed from one step to the next. Each download
 * step stores what it downloaded before it completes: it uploads the verified bytes to the private `paper-sources`
 * bucket at their content-addressed path and records the `source_files` row. The `store` step then checks that the
 * recorded PDF object is really in the bucket and hands the job on to `build_pdf` (T0046), which reads the PDF back
 * from the bucket by its row. `readable` (§10.2: a PDF row exists) therefore becomes true when the PDF is stored,
 * which is at the end of `download_pdf`; `progress.pdfStored` is set by `store` once the object is confirmed.
 *
 * **Content addressing.** An object lives at `sha256/<first two hex>/<sha256>.<ext>` and is uploaded with
 * `upsert: false`; "already exists" counts as success, because the same path can only hold the same bytes. So one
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
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ArxivIdSchema, ArxivVersionSchema, Sha256Schema, UuidSchema } from "../research/contracts.ts";
import { ArxivError, createArxivDownloader, createArxivRequestGate, type RequestGate } from "./arxiv-fetch.ts";
import { IngestionStepError, type StepContext, type StepHandler, type StepResult } from "./jobs.ts";
import { stepFailureForError } from "./resolve.ts";

export const PAPER_SOURCES_BUCKET = "paper-sources";
/** §5.4; equals the `source_files.byte_size` check and the bucket's file size limit (50 MiB). */
export const MAX_PDF_BYTES = 52_428_800;
/** §5.4. */
export const MAX_HTML_BYTES = 15 * 1024 * 1024;
/** Per-request timeouts, covering the whole body read (a 50 MB PDF needs more than the metadata default of 15 s). */
export const PDF_REQUEST_TIMEOUT_MS = 60_000;
export const HTML_REQUEST_TIMEOUT_MS = 30_000;
/** The step stops this long before the invocation's deadline, so its result can still be recorded. */
const DEADLINE_MARGIN_MS = 10_000;

export type SourceKind = "pdf" | "html";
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

/** `sha256/<first two hex>/<sha256>.<ext>` in bucket `paper-sources`, as the `source_files.storage_path` check requires. */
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
export async function findSourceFile(client: SupabaseClient, paperVersionId: string, kind: SourceKind): Promise<StoredSource | null> {
  const { data, error } = await client.from("source_files").select("sha256,byte_size,storage_path")
    .eq("paper_version_id", UuidSchema.parse(paperVersionId)).eq("kind", kind).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = sourceRow.parse(data);
  if (row.storage_path !== sourceStoragePath(row.sha256, kind)) throw new Error("A source_files row has an unexpected storage path.");
  return { sha256: row.sha256, byteSize: row.byte_size, storagePath: row.storage_path };
}

/** Supabase Storage reports an existing object with `upsert: false` as 409 (in the body's statusCode or the status). */
function isAlreadyExists(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  return ("status" in error && error.status === 409)
    || ("statusCode" in error && error.statusCode === "409")
    || ("code" in error && error.code === "Duplicate");
}

/** storage-js reports a missing object to `exists()` as a 400 or 404 error. */
function isMissingObject(error: unknown): boolean {
  return typeof error === "object" && error !== null && "status" in error && (error.status === 400 || error.status === 404);
}

/**
 * Uploads the bytes to their content-addressed path, never overwriting. Returns whether this call created the
 * object; an existing object at that path holds the same bytes, so it counts as success.
 */
export async function putSourceObject(client: SupabaseClient, path: string, bytes: Uint8Array, kind: SourceKind): Promise<"uploaded" | "existed"> {
  const { error } = await client.storage.from(PAPER_SOURCES_BUCKET).upload(path, bytes, { contentType: CONTENT_TYPES[kind], upsert: false });
  if (!error) return "uploaded";
  if (isAlreadyExists(error)) return "existed";
  throw error;
}

/**
 * Stores verified bytes for a version: the object first, then the row (insert-if-absent on `(version, kind)`).
 * Returns the row that is stored afterward, which is an earlier run's row if one won.
 */
export async function storeSource(
  client: SupabaseClient, paperVersionId: string, kind: SourceKind, bytes: Uint8Array, fetchedUrl: string,
): Promise<StoredSource & { object: "uploaded" | "existed" }> {
  const sha256 = sha256Hex(bytes);
  const storagePath = sourceStoragePath(sha256, kind);
  const object = await putSourceObject(client, storagePath, bytes, kind);
  const { error } = await client.from("source_files").upsert(
    { paper_version_id: paperVersionId, kind, sha256, byte_size: bytes.byteLength, storage_path: storagePath, fetched_url: fetchedUrl },
    { onConflict: "paper_version_id,kind", ignoreDuplicates: true },
  );
  if (error) throw error;
  const stored = await findSourceFile(client, paperVersionId, kind);
  if (!stored) throw new Error("The source_files row was not stored.");
  return { ...stored, object };
}

// ---------------------------------------------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------------------------------------------

type VersionRef = { paperVersionId: string; arxivId: string; version: number };

async function loadVersionRef(client: SupabaseClient, paperVersionId: string | null): Promise<VersionRef> {
  if (!paperVersionId) throw new IngestionStepError({ outcome: "dead", code: "VERSION_MISSING" });
  const { data, error } = await client.from("paper_versions").select("paper_id,version").eq("id", paperVersionId).maybeSingle();
  if (error) throw error;
  const version = z.object({ paper_id: UuidSchema, version: ArxivVersionSchema }).nullable().parse(data);
  if (!version) throw new IngestionStepError({ outcome: "dead", code: "VERSION_MISSING" });
  const paper = await client.from("papers").select("arxiv_id").eq("id", version.paper_id).maybeSingle();
  if (paper.error) throw paper.error;
  const arxivId = ArxivIdSchema.safeParse(paper.data?.["arxiv_id"]);
  if (!arxivId.success) throw new IngestionStepError({ outcome: "dead", code: "PAPER_MISSING" });
  return { paperVersionId, arxivId: arxivId.data, version: version.version };
}

export type SourceStepDependencies = {
  fetch?: typeof fetch;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  /** The arXiv request gate for this run's service-role client. Defaults to the global Postgres gate. */
  gate?: (client: SupabaseClient) => RequestGate;
  log?: (event: Record<string, unknown>) => void;
};

function downloaderFor(dependencies: SourceStepDependencies, client: SupabaseClient, requestTimeoutMs: number) {
  const gate = (dependencies.gate ?? ((value: SupabaseClient) => createArxivRequestGate(value)))(client);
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
    const { client, job } = context;
    try {
      const ref = await loadVersionRef(client, job.paperVersionId);
      if (await findSourceFile(client, ref.paperVersionId, "pdf")) return { nextStep: "download_html" };
      const url = arxivPdfDownloadUrl(ref.arxivId, ref.version);
      const download = downloaderFor(dependencies, client, PDF_REQUEST_TIMEOUT_MS);
      let bytes: Uint8Array;
      try {
        bytes = await download(url, MAX_PDF_BYTES, stepSignal(context, now));
      } catch (error: unknown) {
        if (error instanceof ArxivError && error.code === "NOT_AVAILABLE") throw new IngestionStepError({ outcome: "failed", code: "PDF_NOT_AVAILABLE" });
        if (error instanceof ArxivError && error.code === "TOO_LARGE") throw new IngestionStepError({ outcome: "failed", code: "PDF_TOO_LARGE" });
        throw error;
      }
      if (!startsWithPdfMagic(bytes)) throw new IngestionStepError({ outcome: "failed", code: "NOT_A_PDF" });
      const stored = await storeSource(client, ref.paperVersionId, "pdf", bytes, url);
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
    const { client, job } = context;
    const unavailable = (reason: HtmlUnavailableReason): StepResult => {
      log({ event: "ingestion_html_unavailable", jobId: job.id, reason });
      return { nextStep: "store" };
    };
    try {
      const ref = await loadVersionRef(client, job.paperVersionId);
      if (await findSourceFile(client, ref.paperVersionId, "html")) return { nextStep: "store" };
      const url = arxivHtmlUrl(ref.arxivId, ref.version);
      const download = downloaderFor(dependencies, client, HTML_REQUEST_TIMEOUT_MS);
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
      const stored = await storeSource(client, ref.paperVersionId, "html", bytes, url);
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

/** Whether the object is in the bucket. Errors other than "missing" are thrown (and retried by the step). */
async function objectExists(client: SupabaseClient, path: string): Promise<boolean> {
  const { data, error } = await client.storage.from(PAPER_SOURCES_BUCKET).exists(path);
  if (data) return true;
  if (error && !isMissingObject(error)) throw error;
  return false;
}

/**
 * `store`: confirms the stored PDF before the build reads it. With no PDF row (it cannot be missing after
 * `download_pdf`, but a row could be removed by hand) the job goes back to `download_pdf`; a PDF row whose object is
 * missing from the bucket is `dead: SOURCE_OBJECT_MISSING`, because the row is immutable and needs an operator. The
 * HTML object is not checked: HTML stays optional, and its build step (Phase 2) treats a problem as non-fatal. On
 * success it sets `progress.pdfStored` and hands on to `build_pdf` (T0046).
 */
export function createStoreStep(dependencies: Pick<SourceStepDependencies, "now"> = {}): StepHandler {
  const now = dependencies.now ?? Date.now;
  return async (context: StepContext): Promise<StepResult> => {
    const { client, job } = context;
    try {
      const ref = await loadVersionRef(client, job.paperVersionId);
      const pdf = await findSourceFile(client, ref.paperVersionId, "pdf");
      if (!pdf) return { nextStep: "download_pdf" };
      if (!(await objectExists(client, pdf.storagePath))) throw new IngestionStepError({ outcome: "dead", code: "SOURCE_OBJECT_MISSING" });
      return { nextStep: "build_pdf", progress: { pdfStored: true } };
    } catch (error: unknown) {
      throw error instanceof IngestionStepError ? error : new IngestionStepError(stepFailureForError(error, now()));
    }
  };
}
