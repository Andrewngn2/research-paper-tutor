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
import type { SupabaseClient } from "@supabase/supabase-js";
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

async function readPaperArxivId(client: SupabaseClient, paperId: string): Promise<string> {
  const { data, error } = await client.from("papers").select("arxiv_id").eq("id", paperId).maybeSingle();
  if (error) throw error;
  const parsed = ArxivIdSchema.safeParse(data?.["arxiv_id"]);
  if (!parsed.success) throw new IngestionStepError({ outcome: "dead", code: "PAPER_MISSING" });
  return parsed.data;
}

/** Records what this resolution taught about the paper's latest version, never lowering it (§5.2). */
async function recordLatestVersion(client: SupabaseClient, paperId: string, version: number, checkedLatest: boolean, now: number): Promise<void> {
  const update = checkedLatest
    ? client.from("papers").update({ latest_known_version: version, metadata_checked_at: new Date(now).toISOString() })
      .eq("id", paperId).or(`latest_known_version.is.null,latest_known_version.lte.${version}`)
    : client.from("papers").update({ latest_known_version: version })
      .eq("id", paperId).or(`latest_known_version.is.null,latest_known_version.lt.${version}`);
  const { error } = await update;
  if (error) throw error;
}

async function markUnavailable(client: SupabaseClient, paperVersionId: string): Promise<void> {
  const { error } = await client.from("paper_versions").update({ status: "unavailable" }).eq("id", paperVersionId).eq("status", "pending");
  if (error) throw error;
}

async function listRequesters(client: SupabaseClient, jobId: string): Promise<string[]> {
  const { data, error } = await client.from("ingestion_job_requests").select("user_id").eq("job_id", jobId).limit(MAX_JOB_REQUESTERS);
  if (error) throw error;
  return (data ?? []).map((row) => UuidSchema.parse(row["user_id"]));
}

async function addToLibraries(client: SupabaseClient, userIds: readonly string[], paperVersionId: string): Promise<void> {
  for (let start = 0; start < userIds.length; start += 10) {
    await Promise.all(userIds.slice(start, start + 10).map((userId) => addLibraryItem(client, userId, paperVersionId)));
  }
}

const UNIQUE_VIOLATION = "23505";

/**
 * Re-keys a latest job to its resolved `vN` key (fenced by the lease token). Returns null when the job now owns
 * that key, or the ID of the active job that already owns it (merge).
 */
async function rekeyOrFindSurvivor(client: SupabaseClient, context: StepContext, pipelineKey: string): Promise<string | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await client.from("ingestion_jobs")
      .update({ pipeline_key: pipelineKey, updated_at: new Date().toISOString() })
      .eq("id", context.job.id).eq("status", "running").eq("lease_token", context.leaseToken)
      .select("id");
    if (!error) {
      if ((data ?? []).length !== 1) throw new IngestionStepError({ outcome: "retry", code: "LEASE_LOST" });
      return null;
    }
    if (error.code !== UNIQUE_VIOLATION) throw error;
    const survivor = await client.from("ingestion_jobs").select("id")
      .eq("pipeline_key", pipelineKey).in("status", ["queued", "running"]).maybeSingle();
    if (survivor.error) throw survivor.error;
    const survivorId = survivor.data?.["id"];
    if (typeof survivorId === "string") return UuidSchema.parse(survivorId);
    // The other job finished between the two statements; the key is free again.
  }
  throw new IngestionStepError({ outcome: "retry", code: "PIPELINE_KEY_BUSY" });
}

async function attachRequesters(client: SupabaseClient, jobId: string, userIds: readonly string[]): Promise<void> {
  if (userIds.length === 0) return;
  const { error } = await client.from("ingestion_job_requests")
    .upsert(userIds.map((userId) => ({ job_id: jobId, user_id: userId })), { onConflict: "job_id,user_id", ignoreDuplicates: true });
  if (error) throw error;
}

export type ResolveStepDependencies = {
  fetch?: typeof fetch;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  /** The arXiv request gate for this run's service-role client. Defaults to the global Postgres gate. */
  gate?: (client: SupabaseClient) => RequestGate;
};

export function createResolveStep(dependencies: ResolveStepDependencies = {}): StepHandler {
  const now = dependencies.now ?? Date.now;
  const gateFor = dependencies.gate ?? ((client: SupabaseClient) => createArxivRequestGate(client));

  return async (context: StepContext): Promise<StepResult> => {
    const { client, job } = context;
    const download = createArxivDownloader({ fetch: dependencies.fetch, sleep: dependencies.sleep, now, gate: gateFor(client) });
    const signal = AbortSignal.timeout(Math.max(1000, context.deadline - now() - DEADLINE_MARGIN_MS));
    try {
      const arxivId = await readPaperArxivId(client, job.paperId);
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
      const stored = await upsertPaperVersion(client, input.data);
      if (stored.paperId !== job.paperId) throw new IngestionStepError({ outcome: "dead", code: "PAPER_MISMATCH" });
      const paperVersionId = stored.summary.id;
      if (resolved.withdrawn) await markUnavailable(client, paperVersionId);
      await recordLatestVersion(client, job.paperId, resolved.version, job.requestedVersion === null, now());

      const survivor = job.requestedVersion === null && !resolved.withdrawn
        ? await rekeyOrFindSurvivor(client, context, pipelineKeyFor(resolved.arxivId, resolved.version))
        : null;
      const requesters = await listRequesters(client, job.id);
      if (survivor) await attachRequesters(client, survivor, requesters);
      await addToLibraries(client, requesters, paperVersionId);
      // A withdrawn version has no full text to process, and a merged job's work continues in the survivor.
      return { nextStep: resolved.withdrawn || survivor ? null : "download_pdf", paperVersionId };
    } catch (error: unknown) {
      throw error instanceof IngestionStepError ? error : new IngestionStepError(stepFailureForError(error, now()));
    }
  };
}
