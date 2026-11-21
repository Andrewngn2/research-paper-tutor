/**
 * The `validate` and `publish` steps (T0048; plan §5.4, §9.1, §10.2). Both are database checks and one transaction
 * each; the rules live in SQL (migration `20261118140000_embeddings_index.sql`) so they hold for every writer.
 *
 * `validate` runs `validate_index_version`: counts, provenance, element (and so page) coverage and embedding
 * completeness. A complete version becomes `validating` (its embeddings are frozen) and the job moves to `publish`;
 * an incomplete one becomes `failed` and so does the job (`failed: INDEX_INCOMPLETE`, §5.4). A later job reopens a
 * failed version at `embed` and embeds only what is missing.
 *
 * `publish` runs `publish_index_version` with compare-and-set on the paper version's active pointer: the version
 * becomes `ready`, `paper_versions.active_index_version_id`/`active_build_id` point at it, the paper version becomes
 * `ready`, and the previous index version is retired, all at once. Only then is the paper askable (§10.2). A
 * duplicate run finds it already active; a run for a version that was since replaced finds it superseded; both end
 * the job as succeeded. A pointer that changed between reading and publishing (another publisher) is re-read and
 * tried again; the trigger refuses an incomplete version even here (`failed: INDEX_INCOMPLETE`).
 */
import { findIndexVersion, publishIndexVersion, readActiveIndexVersion, validateIndexVersion } from "../retrieval/index-store.ts";
import { findIndexTarget, isDatabaseRejection } from "./embed.ts";
import { IngestionStepError, type StepContext, type StepHandler, type StepResult } from "./jobs.ts";
import { stepFailureForError } from "./resolve.ts";

/** Compare-and-set rounds per publish run before the step retries with backoff. */
export const MAX_PUBLISH_ROUNDS = 3;

type StepDependencies = { now?: () => number; log?: (event: Record<string, unknown>) => void };
const defaultLog = (event: Record<string, unknown>) => console.warn(JSON.stringify(event));

function rethrow(error: unknown, now: number, onRejection: () => IngestionStepError | null): never {
  if (error instanceof IngestionStepError) throw error;
  const rejected = isDatabaseRejection(error) ? onRejection() : null;
  throw rejected ?? new IngestionStepError(stepFailureForError(error, now));
}

export function createValidateStep(dependencies: StepDependencies = {}): StepHandler {
  const now = dependencies.now ?? Date.now;
  const log = dependencies.log ?? defaultLog;
  return async ({ client, job }: StepContext): Promise<StepResult> => {
    try {
      if (!job.paperVersionId) throw new IngestionStepError({ outcome: "dead", code: "VERSION_MISSING" });
      const target = await findIndexTarget(client, job.paperVersionId);
      if (!target) return { nextStep: "chunk" };
      const index = await findIndexVersion(client, target.chunkSetId);
      if (!index || index.status === "failed") return { nextStep: "embed" };
      if (index.status !== "building") return { nextStep: "publish" };

      const result = await validateIndexVersion(client, index.indexVersionId);
      log({
        event: "ingestion_index_validated", jobId: job.id, indexVersionId: index.indexVersionId, status: result.status,
        problemCount: result.problemCount, problems: result.problems.slice(0, 5), pageCount: result.pageCount, pagesCovered: result.pagesCovered,
      });
      if (result.status === "failed") throw new IngestionStepError({ outcome: "failed", code: "INDEX_INCOMPLETE" });
      if (result.status === "building") return { nextStep: "embed" };
      return { nextStep: "publish" };
    } catch (error: unknown) {
      rethrow(error, now(), () => null);
    }
  };
}

export function createPublishStep(dependencies: StepDependencies = {}): StepHandler {
  const now = dependencies.now ?? Date.now;
  const log = dependencies.log ?? defaultLog;
  return async ({ client, job }: StepContext): Promise<StepResult> => {
    try {
      const paperVersionId = job.paperVersionId;
      if (!paperVersionId) throw new IngestionStepError({ outcome: "dead", code: "VERSION_MISSING" });
      const target = await findIndexTarget(client, paperVersionId);
      if (!target) return { nextStep: "chunk" };
      const index = await findIndexVersion(client, target.chunkSetId);
      if (!index) return { nextStep: "embed" };

      for (let round = 1; round <= MAX_PUBLISH_ROUNDS; round += 1) {
        const expected = await readActiveIndexVersion(client, paperVersionId);
        const result = await publishIndexVersion(client, index.indexVersionId, expected);
        log({ event: "ingestion_index_publish", jobId: job.id, indexVersionId: index.indexVersionId, state: result.state, previous: result.previousIndexVersionId, round });
        if (result.state === "published" || result.state === "already_active" || result.state === "superseded") return { nextStep: null };
        if (result.state === "not_validated") return { nextStep: "validate" };
      }
      throw new IngestionStepError({ outcome: "retry", code: "PUBLISH_CONFLICT" });
    } catch (error: unknown) {
      // The trigger refused to mark the version ready: something is missing after all.
      rethrow(error, now(), () => new IngestionStepError({ outcome: "failed", code: "INDEX_INCOMPLETE" }));
    }
  };
}
