/**
 * The `resolve` ingestion step (T0044; plan §5.1–5.2, §5.4): find the exact arXiv version a job is for, store its
 * CC0 metadata and per-version license, add it to every waiting account's library, and hand the job on to
 * `download_pdf`.
 *
 * Network: two gated requests to export.arxiv.org per run, the Atom export API (`id_list=<id>[vN]`, which resolves
 * an unversioned ID to the latest version) and the version-exact abstract page (the API carries no license; the page
 * shows the license of that version and marks withdrawals).
 *
 * Idempotent: the version row is get-or-create on `(paper_id, version)`; library items and request copies are
 * insert-if-absent; the only job write outside the runner (re-keying, below) is fenced by the lease token.
 *
 * Unversioned ("latest") jobs converge with explicit ones (§5.2 "race after resolve"). Once a latest job knows its
 * version N it re-keys itself to the `vN` pipeline key, so later explicit `vN` submissions join it. If an active
 * `vN` job already exists, the latest job merges into it instead: its waiting accounts are attached to that job and
 * it ends as `succeeded` with the resolved version recorded.
 */
import { z } from "zod";
import type { Db } from "../db.ts";
import { parseArxivMetadata } from "../arxiv-parsers.ts";
import { parseArxivUrl } from "../arxiv-url.ts";
import { ResearchPaperMetadataSchema } from "../research-paper.ts";
import { ArxivIdSchema, ArxivVersionSchema, UuidSchema } from "../research/contracts.ts";
import { PaperVersionInputSchema, addLibraryItem, upsertPaperVersion } from "../research/papers-store.ts";
import {
  ARXIV_METADATA_LIMIT_BYTES, ArxivError, arxivAbsPageUrl, arxivApiQueryUrl, createArxivDownloader, createArxivRequestGate,
  parseArxivAbsPage, type RequestGate,
} from "./arxiv-fetch.ts";
import { IngestionStepError, type StepContext, type StepFailure, type StepHandler, type StepResult } from "./jobs.ts";

/** Pipeline-key components (§9.2): '<arxiv_id>|v<N or latest>|doc-v1|chunk-v1|<space>'. */
export const DOCUMENT_BUILDER_VERSION = "doc-v1";
export const CHUNKER_VERSION = "chunk-v1";
/** The embedding space decided in ADR/§6.3 (G4). */
export const EMBEDDING_SPACE = "gemini-embedding-2@768";
/** Bounds the request fan-out of one shared job. */
export const MAX_JOB_REQUESTERS = 1000;
/** The step stops this long before the invocation's deadline, so its result can still be recorded. */
const DEADLINE_MARGIN_MS = 10_000;

export function pipelineKeyFor(arxivId: string, version: number | null): string {
  const versionPart = version === null ? "latest" : `v${ArxivVersionSchema.parse(version)}`;
  return `${ArxivIdSchema.parse(arxivId)}|${versionPart}|${DOCUMENT_BUILDER_VERSION}|${CHUNKER_VERSION}|${EMBEDDING_SPACE}`;
}

/** What arXiv says about one exact version. */
export type ResolvedArxivVersion = {
  arxivId: string;
  version: number;
  title: string;
  authors: string[];
  abstract: string;
  categories: string[];
  publishedAt: string | null;
  /** The Atom `<updated>` of this version entry: when this version was submitted. */
  updatedAt: string | null;
  sourceUrl: string;
  licenseUrl: string | null;
  withdrawn: boolean;
};

type Download = ReturnType<typeof createArxivDownloader>;
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const notFound = () => new IngestionStepError({ outcome: "failed", code: "NOT_FOUND" }, "arXiv has no metadata for that paper and version.");

/**
 * Two gated requests: the export API for metadata and the exact version number, then the version's abstract page
 * for its license and withdrawal state. `version: null` asks for the latest version.
 */
export async function fetchArxivVersion(download: Download, arxivId: string, version: number | null, signal: AbortSignal): Promise<ResolvedArxivVersion> {
  const requestedId = version === null ? ArxivIdSchema.parse(arxivId) : `${ArxivIdSchema.parse(arxivId)}v${ArxivVersionSchema.parse(version)}`;
  const requested = parseArxivUrl(`https://arxiv.org/abs/${requestedId}`);
  let xml: string;
  try {
    xml = decode(await download(arxivApiQueryUrl(requestedId), ARXIV_METADATA_LIMIT_BYTES, signal));
  } catch (error: unknown) {
    if (error instanceof ArxivError && error.code === "NOT_AVAILABLE") throw notFound();
    throw error;
  }
  let metadata;
  try {
    metadata = ResearchPaperMetadataSchema.parse(parseArxivMetadata(xml, requested));
  } catch {
    // No entry, an API error entry, a version mismatch, or incomplete metadata.
    throw notFound();
  }
  const resolvedVersion = Number((metadata.version ?? "").slice(1));
  if (!Number.isInteger(resolvedVersion) || resolvedVersion < 1 || metadata.arxivId !== requested.id) throw notFound();
  const versionedId = `${requested.id}v${resolvedVersion}`;

  const page = decode(await download(arxivAbsPageUrl(versionedId), ARXIV_METADATA_LIMIT_BYTES, signal));
  let facts;
  try {
    facts = parseArxivAbsPage(page, versionedId);
  } catch {
    throw new IngestionStepError({ outcome: "retry", code: "ARXIV_INVALID_RESPONSE" }, "The abstract page did not match the version.");
  }
  return {
    arxivId: requested.id, version: resolvedVersion, title: metadata.title, authors: metadata.authors, abstract: metadata.abstract,
    categories: metadata.categories, publishedAt: metadata.publishedAt ?? null, updatedAt: metadata.updatedAt ?? null,
    sourceUrl: `https://arxiv.org/abs/${versionedId}`, licenseUrl: facts.licenseUrl, withdrawn: facts.withdrawn,
  };
}

/** How an arXiv failure is recorded on the job (§5.4: 429/Retry-After → next attempt from the header; 404 → failed). */
export function stepFailureForError(error: unknown, now: number): StepFailure {
  if (error instanceof IngestionStepError) return error.failure;
  if (error instanceof ArxivError) {
    const retryAt = new Date(now + error.retryAfterMs).toISOString();
    switch (error.code) {
      case "RATE_LIMITED":
      case "RETRY_LATER":
        return { outcome: "retry", code: "ARXIV_RATE_LIMITED", retryAt };
      case "GATE_BUSY":
        return { outcome: "retry", code: "ARXIV_GATE_BUSY" };
      case "GATE_UNAVAILABLE":
        return { outcome: "retry", code: "ARXIV_GATE_UNAVAILABLE" };
      case "ACCESS_DENIED":
        return { outcome: "retry", code: "ARXIV_ACCESS_DENIED" };
      case "TOO_LARGE":
        return { outcome: "failed", code: "ARXIV_RESPONSE_TOO_LARGE" };
      default:
        return { outcome: "retry", code: "ARXIV_UNAVAILABLE" };
    }
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return { outcome: "retry", code: "STEP_TIMEOUT" };
  return { outcome: "retry", code: "STEP_ERROR" };
}

async function readPaperArxivId(db: Db, paperId: string): Promise<string> {
  const { data, error } = await db.rows("select arxiv_id from public.papers where id = $1", [paperId]);
  if (error) throw error;
  const parsed = ArxivIdSchema.safeParse(z.object({ arxiv_id: z.unknown() }).nullable().parse(data[0] ?? null)?.arxiv_id);
  if (!parsed.success) throw new IngestionStepError({ outcome: "dead", code: "PAPER_MISSING" });
  return parsed.data;
}

/** Records what this resolution taught about the paper's latest version, never lowering it (§5.2). */
async function recordLatestVersion(db: Db, paperId: string, version: number, checkedLatest: boolean, now: number): Promise<void> {
  const { error } = checkedLatest
    ? await db.execute(
      `update public.papers set latest_known_version = $2, metadata_checked_at = $3
       where id = $1 and (latest_known_version is null or latest_known_version <= $2)`,
      [paperId, version, new Date(now).toISOString()],
    )
    : await db.execute(
      "update public.papers set latest_known_version = $2 where id = $1 and (latest_known_version is null or latest_known_version < $2)",
      [paperId, version],
    );
  if (error) throw error;
}

async function markUnavailable(db: Db, paperVersionId: string): Promise<void> {
  const { error } = await db.execute("update public.paper_versions set status = 'unavailable' where id = $1 and status = 'pending'", [paperVersionId]);
  if (error) throw error;
}

async function listRequesters(db: Db, jobId: string): Promise<string[]> {
  const { data, error } = await db.rows("select user_id from public.ingestion_job_requests where job_id = $1 limit $2", [jobId, MAX_JOB_REQUESTERS]);
  if (error) throw error;
  return z.array(z.object({ user_id: UuidSchema })).parse(data).map((row) => row.user_id);
}

async function addToLibraries(db: Db, userIds: readonly string[], paperVersionId: string): Promise<void> {
  for (let start = 0; start < userIds.length; start += 10) {
    await Promise.all(userIds.slice(start, start + 10).map((userId) => addLibraryItem(db, userId, paperVersionId)));
  }
}

const UNIQUE_VIOLATION = "23505";

/**
 * Re-keys a latest job to its resolved `vN` key (fenced by the lease token). Returns null when the job now owns
 * that key, or the ID of the active job that already owns it (merge).
 */
async function rekeyOrFindSurvivor(db: Db, context: StepContext, pipelineKey: string): Promise<string | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await db.rows(
      `update public.ingestion_jobs set pipeline_key = $2, updated_at = $3
       where id = $1 and status = 'running' and lease_token = $4
       returning id`,
      [context.job.id, pipelineKey, new Date().toISOString(), context.leaseToken],
    );
    if (!error) {
      if (data.length !== 1) throw new IngestionStepError({ outcome: "retry", code: "LEASE_LOST" });
      return null;
    }
    if (error.code !== UNIQUE_VIOLATION) throw error;
    const survivor = await db.rows("select id from public.ingestion_jobs where pipeline_key = $1 and status in ('queued', 'running')", [pipelineKey]);
    if (survivor.error) throw survivor.error;
    const survivorId = z.array(z.object({ id: UuidSchema })).max(1).parse(survivor.data)[0]?.id;
    if (survivorId !== undefined) return survivorId;
    // The other job finished between the two statements; the key is free again.
  }
  throw new IngestionStepError({ outcome: "retry", code: "PIPELINE_KEY_BUSY" });
}

async function attachRequesters(db: Db, jobId: string, userIds: readonly string[]): Promise<void> {
  if (userIds.length === 0) return;
  const { error } = await db.execute(
    `insert into public.ingestion_job_requests (job_id, user_id)
     select $1::uuid, user_id from unnest($2::uuid[]) as requester(user_id)
     on conflict (job_id, user_id) do nothing`,
    [jobId, userIds],
  );
  if (error) throw error;
}

export type ResolveStepDependencies = {
  fetch?: typeof fetch;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  /** The arXiv request gate for this run's database. Defaults to the global Postgres gate. */
  gate?: (db: Db) => RequestGate;
};

export function createResolveStep(dependencies: ResolveStepDependencies = {}): StepHandler {
  const now = dependencies.now ?? Date.now;
  const gateFor = dependencies.gate ?? ((db: Db) => createArxivRequestGate(db));

  return async (context: StepContext): Promise<StepResult> => {
    const { db, job } = context;
    const download = createArxivDownloader({ fetch: dependencies.fetch, sleep: dependencies.sleep, now, gate: gateFor(db) });
    const signal = AbortSignal.timeout(Math.max(1000, context.deadline - now() - DEADLINE_MARGIN_MS));
    try {
      const arxivId = await readPaperArxivId(db, job.paperId);
      const resolved = await fetchArxivVersion(download, arxivId, job.requestedVersion, signal);
      const input = PaperVersionInputSchema.safeParse({
        arxivId: resolved.arxivId, version: resolved.version, title: resolved.title, authors: resolved.authors,
        abstract: resolved.abstract, categories: resolved.categories, licenseUrl: resolved.licenseUrl,
        submittedAt: resolved.updatedAt,
        metadata: {
          source: "arxiv_api", sourceUrl: resolved.sourceUrl, publishedAt: resolved.publishedAt, updatedAt: resolved.updatedAt,
          withdrawn: resolved.withdrawn,
        },
      });
      if (!input.success) throw new IngestionStepError({ outcome: "failed", code: "INVALID_METADATA" });
      const stored = await upsertPaperVersion(db, input.data);
      if (stored.paperId !== job.paperId) throw new IngestionStepError({ outcome: "dead", code: "PAPER_MISMATCH" });
      const paperVersionId = stored.summary.id;
      if (resolved.withdrawn) await markUnavailable(db, paperVersionId);
      await recordLatestVersion(db, job.paperId, resolved.version, job.requestedVersion === null, now());

      const survivor = job.requestedVersion === null && !resolved.withdrawn
        ? await rekeyOrFindSurvivor(db, context, pipelineKeyFor(resolved.arxivId, resolved.version))
        : null;
      const requesters = await listRequesters(db, job.id);
      if (survivor) await attachRequesters(db, survivor, requesters);
      await addToLibraries(db, requesters, paperVersionId);
      // A withdrawn version has no full text to process, and a merged job's work continues in the survivor.
      return { nextStep: resolved.withdrawn || survivor ? null : "download_pdf", paperVersionId };
    } catch (error: unknown) {
      throw error instanceof IngestionStepError ? error : new IngestionStepError(stepFailureForError(error, now()));
    }
  };
}
