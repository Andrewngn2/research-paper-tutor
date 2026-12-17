/**
 * Paper submission, the research library, and ingestion status (T0044; plan §5.2, §5.4, §9.5, §10–10.2).
 *
 * The route files stay thin: they verify the account with `requireApiUser()`, pass the database and the
 * verified account ID here, and send the returned status and body with `Cache-Control: private, no-store`. Every
 * read is scoped to the caller: a job only through `ingestion_job_requests` (§9.5), a paper version only through
 * `library_items` (§8.6). Anything else, including malformed IDs, is a 404 so callers cannot probe for other
 * accounts' rows.
 */
import type { Db } from "../db.ts";
import { z } from "zod";
import { normalizeArxivInput, parseArxivUrl } from "../arxiv-url.ts";
import { WorkspaceError } from "../paper-workspaces-http.ts";
import { enqueueIngestionJob, getIngestionJobForUser, type IngestionJob } from "../ingestion/jobs.ts";
import { pipelineKeyFor } from "../ingestion/resolve.ts";
import {
  ApiErrorSchema, IngestionJobRefSchema, IngestionStatusSchema, LibraryPageResponseSchema, PaperSubmissionSchema, PaperSubmitRequestSchema,
  PaperVersionDetailSchema, PaperVersionStatusSchema, UuidSchema,
  type ApiError, type IngestionJobRef, type IngestionStatus, type IngestionStep, type LibraryPageResponse, type PaperSubmission,
  type PaperVersionDetail, type PaperVersionSummary,
} from "./contracts.ts";
import { addLibraryItem, hasLibraryItem, listLibrary, paperVersionSummaryFromRow, requirePaperScope, upsertPaper } from "./papers-store.ts";

/** The submit body is `{"input": "<≤500 characters>"}`. */
export const MAX_SUBMIT_BODY_BYTES = 2048;
/** An unversioned submission reuses the known latest version for this long (§5.2). */
export const METADATA_FRESH_MS = 24 * 60 * 60 * 1000;
/** Per-account soft limit on new ingestion requests (plan T0044 scope), counted over a rolling day. */
export const MAX_INGESTION_REQUESTS_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVE_STATUSES = ["queued", "running"] as const;

export type RouteResult<T> = { status: number; body: T; headers?: Record<string, string> };

const notFound = (code: string, message: string) => new WorkspaceError(code, message, 404);
const versionNotFound = () => notFound("PAPER_VERSION_NOT_FOUND", "This paper could not be found.");

export class RetryableLimitError extends WorkspaceError {
  readonly retryAfterSeconds: number;

  constructor(code: string, message: string, retryAfterSeconds: number) {
    super(code, message, 429);
    this.name = "RetryableLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * The error body for a thrown error. Known errors keep their code and status; anything else (a database outage, an
 * unconfigured server) is a 503 with a generic message, so internal details never reach the browser.
 */
export function researchErrorResult(error: unknown): RouteResult<ApiError> {
  if (error instanceof WorkspaceError) {
    // readWorkspaceJson's codes are worded for saved work; these routes use their own.
    if (error.code === "WORKSPACE_TOO_LARGE") return { status: 413, body: { code: "REQUEST_TOO_LARGE", error: "The request is too large." } };
    if (error.code === "INVALID_WORKSPACE") return { status: 400, body: { code: "INVALID_REQUEST", error: "The request could not be read." } };
    const retry = error instanceof RetryableLimitError ? { retryAfterSeconds: error.retryAfterSeconds } : {};
    return {
      status: error.status,
      body: ApiErrorSchema.parse({ code: error.code, error: error.message, ...retry }),
      ...(error instanceof RetryableLimitError ? { headers: { "Retry-After": String(error.retryAfterSeconds) } } : {}),
    };
  }
  // Logged on the server only (T0141: on a local install the terminal is where the owner looks).
  console.warn(JSON.stringify({ event: "research_unavailable", error: describeError(error) }));
  return { status: 503, body: { code: "RESEARCH_UNAVAILABLE", error: "The research library is temporarily unavailable. Try again later." } };
}

function describeError(error: unknown): Record<string, unknown> {
  if (typeof error !== "object" || error === null) return { value: String(error) };
  const { name, code, message } = error as { name?: unknown; code?: unknown; message?: unknown };
  return { name, code, message };
}

/** A route response: JSON, never cached (§10). */
export function researchJson(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...headers, "Cache-Control": "private, no-store" } });
}

/** The response for a thrown error (see {@link researchErrorResult}). */
export function researchErrorResponse(error: unknown): Response {
  const result = researchErrorResult(error);
  return researchJson(result.status, result.body, result.headers);
}

// ---------------------------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------------------------

const versionRow = z.object({
  id: UuidSchema, paper_id: UuidSchema, version: z.int().positive(), title: z.string(), status: PaperVersionStatusSchema,
  active_index_version_id: UuidSchema.nullable(),
});
const versionDetailRow = versionRow.extend({
  authors: z.array(z.string()), abstract: z.string(), categories: z.array(z.string()), license_url: z.string().nullable(),
  submitted_at: z.string().nullable(),
});
const paperRow = z.object({ arxiv_id: z.string(), latest_known_version: z.int().positive().nullable() });

type VersionFacts = { summary: PaperVersionSummary; detail: z.infer<typeof versionDetailRow>; paper: z.infer<typeof paperRow> };

/** One shared version with its paper and PDF state. Not authorization: callers check the library first. */
async function loadVersion(db: Db, paperVersionId: string): Promise<VersionFacts> {
  const { data, error } = await db.rows(
    `select id, paper_id, version, title, status, active_index_version_id, authors, abstract, categories, license_url, submitted_at
     from public.paper_versions where id = $1`,
    [paperVersionId],
  );
  if (error) throw error;
  if (!data[0]) throw versionNotFound();
  const detail = versionDetailRow.parse(data[0]);
  const [paperResult, pdfResult] = await Promise.all([
    db.rows("select arxiv_id, latest_known_version from public.papers where id = $1", [detail.paper_id]),
    db.rows("select id from public.source_files where paper_version_id = $1 and kind = 'pdf' limit 1", [paperVersionId]),
  ]);
  if (paperResult.error) throw paperResult.error;
  if (pdfResult.error) throw pdfResult.error;
  if (!paperResult.data[0]) throw versionNotFound();
  const paper = paperRow.parse(paperResult.data[0]);
  const summary = paperVersionSummaryFromRow(detail.id, {
    arxiv_id: paper.arxiv_id, version: detail.version, title: detail.title, status: detail.status,
    has_pdf: pdfResult.data.length > 0, active_index_version_id: detail.active_index_version_id,
  });
  return { summary, detail, paper };
}

const jobRefRow = z.object({ id: UuidSchema, status: z.enum(ACTIVE_STATUSES), step: z.string() });

/** The caller's active job for a version, if any (for example the job a merged "latest" job continues in). */
async function activeJobForVersion(db: Db, userId: string, paperVersionId: string): Promise<IngestionJobRef | null> {
  const { data, error } = await db.rows(
    `select id, status, step from public.ingestion_jobs
     where paper_version_id = $1 and status = any ($2::text[])
     order by created_at asc limit 10`,
    [paperVersionId, [...ACTIVE_STATUSES]],
  );
  if (error) throw error;
  const jobs = z.array(jobRefRow).parse(data);
  if (jobs.length === 0) return null;
  const attached = await db.rows(
    "select job_id from public.ingestion_job_requests where user_id = $1 and job_id = any ($2::uuid[])",
    [userId, jobs.map((job) => job.id)],
  );
  if (attached.error) throw attached.error;
  const ids = new Set(z.array(z.object({ job_id: z.string() })).parse(attached.data).map((row) => row.job_id));
  const job = jobs.find((candidate) => ids.has(candidate.id));
  return job ? jobRef(job) : null;
}

function jobRef(job: { id: string; status: string; step: string }): IngestionJobRef {
  return IngestionJobRefSchema.parse({ id: job.id, status: job.status, step: job.step });
}

/** `GET /api/research/papers/{pvId}`: 404 unless the version is in the caller's library. */
export async function getPaperVersionDetail(db: Db, userId: string, paperVersionId: string): Promise<RouteResult<PaperVersionDetail>> {
  if (!UuidSchema.safeParse(paperVersionId).success) throw versionNotFound();
  await requirePaperScope(db, userId, [paperVersionId]);
  const { summary, detail, paper } = await loadVersion(db, paperVersionId);
  const latestKnownVersion = paper.latest_known_version;
  return {
    status: 200,
    body: PaperVersionDetailSchema.parse({
      paperVersion: summary, authors: detail.authors, abstract: detail.abstract, categories: detail.categories,
      licenseUrl: detail.license_url, submittedAt: detail.submitted_at, latestKnownVersion,
      newerVersionAvailable: latestKnownVersion !== null && latestKnownVersion > summary.version,
      job: await activeJobForVersion(db, userId, paperVersionId),
    }),
  };
}

/** `GET /api/research/papers?cursor=`: one page of the caller's library (20 per page, newest first). */
export async function getLibraryPage(db: Db, userId: string, cursor: string | null): Promise<RouteResult<LibraryPageResponse>> {
  const page = await listLibrary(db, userId, cursor);
  return {
    status: 200,
    body: LibraryPageResponseSchema.parse({
      items: page.items.map((item) => ({ paperVersion: item.paper, addedAt: item.addedAt, lastOpenedAt: item.lastOpenedAt })),
      nextCursor: page.nextCursor,
    }),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Ingestion status
// ---------------------------------------------------------------------------------------------------------------

/** Safe messages for the job error codes the steps record. */
const JOB_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  NOT_FOUND: "arXiv has no paper with that identifier and version. Check the link and try again.",
  INVALID_METADATA: "arXiv's metadata for this paper could not be used.",
  ARXIV_RESPONSE_TOO_LARGE: "arXiv's response for this paper was too large.",
  ARXIV_RATE_LIMITED: "arXiv is limiting requests right now. Try again later.",
  ARXIV_ACCESS_DENIED: "arXiv declined the request. Try again later.",
  LEASE_EXPIRED: "Processing stopped unexpectedly. Try again later.",
  PDF_NOT_AVAILABLE: "arXiv has no PDF for this paper version.",
  PDF_TOO_LARGE: "This paper's PDF is larger than 50 MB, the most this app can process.",
  NOT_A_PDF: "arXiv did not return a PDF for this paper version.",
  PDF_UNPARSEABLE: "This paper's PDF could not be read, so it can't be searched or asked about.",
  LIMIT_EXCEEDED: "This paper is larger than this app can process (at most 300 pages).",
  NO_TEXT: "This paper's PDF has no selectable text (it may be scanned), so it can't be searched or asked about.",
  INDEX_INCOMPLETE: "This paper's search index could not be completed. Try again later.",
};
const GENERIC_JOB_ERROR = "This paper couldn't be processed. Try again later.";

export function jobErrorFor(job: Pick<IngestionJob, "status" | "lastErrorCode">): ApiError | null {
  if (job.status !== "failed" && job.status !== "dead") return null;
  const code = job.lastErrorCode ?? "INGESTION_FAILED";
  return { code, error: JOB_ERROR_MESSAGES[code] ?? GENERIC_JOB_ERROR };
}

/** Whether a status poll should kick the job (§5.4 point 3): active, due, unleased (or stale), with a runnable step. */
export function shouldKickJob(job: IngestionJob, runnableSteps: ReadonlySet<IngestionStep>, now: number): boolean {
  if (job.status !== "queued" && job.status !== "running") return false;
  if (!runnableSteps.has(job.step)) return false;
  if (Date.parse(job.nextAttemptAt) > now) return false;
  return job.leaseExpiresAt === null || Date.parse(job.leaseExpiresAt) < now;
}

/** The job's creation time as ISO 8601, or nothing when the stored value doesn't parse. */
function startedAtOf(createdAt: string): { startedAt?: string } {
  const time = Date.parse(createdAt);
  return Number.isNaN(time) ? {} : { startedAt: new Date(time).toISOString() };
}

export type IngestionStatusResult = RouteResult<IngestionStatus> & { job: IngestionJob };

/**
 * `GET /api/research/ingestions/{id}`: 404 unless the caller is attached to the job. Once the job knows its version,
 * the caller's library is checked with a read, and the item added only when missing: the resolve step adds it for
 * every requester, so this covers only an account that attached after resolve listed them. A poll therefore writes
 * at most once per account, not on every poll (T0131).
 */
export async function getIngestionStatus(db: Db, userId: string, jobId: string): Promise<IngestionStatusResult> {
  const job = UuidSchema.safeParse(jobId).success ? await getIngestionJobForUser(db, userId, jobId) : null;
  if (!job) throw notFound("INGESTION_NOT_FOUND", "This paper request could not be found.");
  let readable = false;
  let askable = false;
  if (job.paperVersionId) {
    const [inLibrary, { summary }] = await Promise.all([hasLibraryItem(db, userId, job.paperVersionId), loadVersion(db, job.paperVersionId)]);
    if (!inLibrary) await addLibraryItem(db, userId, job.paperVersionId);
    readable = summary.readable;
    askable = summary.askable;
  }
  return {
    status: 200,
    job,
    body: IngestionStatusSchema.parse({
      id: job.id, status: job.status, step: job.step, progress: job.progress, paperVersionId: job.paperVersionId,
      readable, askable, error: jobErrorFor(job), ...startedAtOf(job.createdAt),
    }),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Submission
// ---------------------------------------------------------------------------------------------------------------

export type SubmitResult = RouteResult<PaperSubmission> & {
  /** The job to run after the response (`after(() => runSteps(...))`), when one is active. */
  runJobId: string | null;
};
export type SubmitOptions = { now?: () => number };

const knownVersionRow = z.object({ id: UuidSchema, status: PaperVersionStatusSchema });

/** Parses the body into an arXiv ID and an optional version number. */
export function parseSubmission(body: unknown): { arxivId: string; version: number | null } {
  const parsed = PaperSubmitRequestSchema.safeParse(body);
  if (!parsed.success) throw new WorkspaceError("INVALID_REQUEST", "Send an arXiv link or identifier as input.", 400);
  let reference;
  try {
    reference = parseArxivUrl(normalizeArxivInput(parsed.data.input));
  } catch {
    throw new WorkspaceError("INVALID_ARXIV_INPUT", "Enter an arXiv link or identifier, such as https://arxiv.org/abs/2401.12345.", 400);
  }
  return { arxivId: reference.id, version: reference.version ? Number(reference.version.slice(1)) : null };
}

async function freshLatestVersion(db: Db, paperId: string, now: number): Promise<number | null> {
  const { data, error } = await db.rows("select latest_known_version, metadata_checked_at from public.papers where id = $1", [paperId]);
  if (error) throw error;
  const row = z.object({ latest_known_version: z.int().positive().nullable(), metadata_checked_at: z.string().nullable() }).nullable().parse(data[0] ?? null);
  if (!row?.latest_known_version || !row.metadata_checked_at) return null;
  const checkedAt = Date.parse(row.metadata_checked_at);
  return Number.isFinite(checkedAt) && now - checkedAt < METADATA_FRESH_MS ? row.latest_known_version : null;
}

async function findStoredVersion(db: Db, paperId: string, version: number): Promise<z.infer<typeof knownVersionRow> | null> {
  const { data, error } = await db.rows("select id, status from public.paper_versions where paper_id = $1 and version = $2", [paperId, version]);
  if (error) throw error;
  return data[0] ? knownVersionRow.parse(data[0]) : null;
}

/**
 * The per-account soft limit. Joining a job the account is already attached to is always allowed, so a repeated
 * submission stays idempotent. Not atomic with the enqueue: concurrent submissions can pass it together, which is
 * acceptable for a soft limit.
 */
async function checkIngestionLimit(db: Db, userId: string, pipelineKey: string, now: number): Promise<void> {
  const since = new Date(now - DAY_MS).toISOString();
  const recent = await db.rows(
    "select count(*)::int as count from public.ingestion_job_requests where user_id = $1 and created_at >= $2",
    [userId, since],
  );
  if (recent.error) throw recent.error;
  if (z.array(z.object({ count: z.int() })).length(1).parse(recent.data)[0].count < MAX_INGESTION_REQUESTS_PER_DAY) return;

  const attached = await db.rows(
    `select r.job_id from public.ingestion_jobs j
       join public.ingestion_job_requests r on r.job_id = j.id and r.user_id = $2
     where j.pipeline_key = $1 and j.status = any ($3::text[])`,
    [pipelineKey, userId, [...ACTIVE_STATUSES]],
  );
  if (attached.error) throw attached.error;
  if (attached.data.length > 0) return;
  const oldest = await db.rows(
    "select created_at from public.ingestion_job_requests where user_id = $1 and created_at >= $2 order by created_at asc limit 1",
    [userId, since],
  );
  if (oldest.error) throw oldest.error;
  const oldestAt = Date.parse(z.array(z.object({ created_at: z.string() })).max(1).parse(oldest.data)[0]?.created_at ?? "");
  const retryAfterSeconds = Number.isFinite(oldestAt) ? Math.max(1, Math.ceil((oldestAt + DAY_MS - now) / 1000)) : 3600;
  throw new RetryableLimitError("INGESTION_LIMIT_REACHED", "You've added the most papers allowed for today. Try again later.", retryAfterSeconds);
}

/**
 * `POST /api/research/papers` (§5.2, §10.1). Idempotent per account and resolved version:
 * - an explicit `vN` (or an unversioned input whose latest version was checked within a day) that is already stored
 *   is added to the library at once: 200 with no job when it is final (ready, failed or unavailable), otherwise 202
 *   with the version's job, which starts after `resolve`;
 * - anything else enqueues a job at `resolve` (202, `paperVersion: null`); the resolve step adds the version to the
 *   library of every account waiting on the job.
 * Duplicate and concurrent submissions converge on one job per pipeline key and one row per paper and version.
 */
export async function submitPaper(db: Db, userId: string, body: unknown, options: SubmitOptions = {}): Promise<SubmitResult> {
  const now = (options.now ?? Date.now)();
  if (!UuidSchema.safeParse(userId).success) throw new WorkspaceError("AUTH_REQUIRED", "Log in to continue.", 401);
  const requested = parseSubmission(body);
  const paperId = await upsertPaper(db, requested.arxivId);
  const version = requested.version ?? await freshLatestVersion(db, paperId, now);
  const stored = version === null ? null : await findStoredVersion(db, paperId, version);

  if (stored && stored.status !== "pending") {
    await addLibraryItem(db, userId, stored.id);
    const summary = (await loadVersion(db, stored.id)).summary;
    return { status: 200, body: PaperSubmissionSchema.parse({ paperVersion: summary, paper: { arxivId: requested.arxivId }, job: null }), runJobId: null };
  }

  const pipelineKey = pipelineKeyFor(requested.arxivId, version);
  await checkIngestionLimit(db, userId, pipelineKey, now);
  let summary: PaperVersionSummary | null = null;
  if (stored) {
    await addLibraryItem(db, userId, stored.id);
    summary = (await loadVersion(db, stored.id)).summary;
  }
  const enqueued = await enqueueIngestionJob(db, {
    userId, paperId, pipelineKey, requestedVersion: version, paperVersionId: stored?.id ?? null,
    firstStep: stored ? "download_pdf" : "resolve",
  });
  let job: IngestionJobRef = jobRef({ id: enqueued.jobId, status: enqueued.status, step: enqueued.step });
  if (!summary && !enqueued.created) {
    // Joining a job that may already have resolved its version.
    const existing = await getIngestionJobForUser(db, userId, enqueued.jobId);
    if (existing) job = jobRef(existing);
    if (existing?.paperVersionId) {
      await addLibraryItem(db, userId, existing.paperVersionId);
      summary = (await loadVersion(db, existing.paperVersionId)).summary;
    }
  }
  const active = job.status === "queued" || job.status === "running";
  return {
    status: 202,
    body: PaperSubmissionSchema.parse({ paperVersion: summary, paper: { arxivId: requested.arxivId }, job }),
    runJobId: active ? job.id : null,
  };
}
