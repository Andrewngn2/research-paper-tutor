import "server-only";
import { z } from "zod";
import { getAppSecret } from "./app-secret";
import { getDb } from "./db";
import { loadOwnedPaperForLesson, loadOwnedPaperRecord, loadOwnedPaperSection } from "./paper-workspaces-store";
import { generateSectionGuide, generateSectionQuestions, getGeminiModelId, type GuideFigureInput } from "./gemini";
import { createArxivDownloader } from "./ingestion/arxiv-fetch";
import { withArxivRequestLease } from "./arxiv-request-gate";
import { collectLessonFigures } from "./lesson-figure-fetch";
import { createLessonFigureStore } from "./lesson-figure-store";
import type { FigureSectionMember } from "./lesson-figures";
import {
  GenerationArtifactSchema, GenerationCacheError, persistGeneratedContent, runCachedGeneration, unsuitableSectionReason,
  type GeneratedContent, type GenerationArtifact, type GenerationClaim, type GenerationHistory, type GuideArtifact,
  type GenerationKind, type GenerationRequest,
} from "./generation-cache";
import { GENERATION_VERSIONS, generationFingerprint, readGenerationRecovery, signGenerationRecovery } from "./generation-cache-identity";

const artifactRowSchema = z.object({
  id: z.string().uuid(), section_id: z.string(), kind: z.string(), version: z.number(),
  created_at: z.string(), model: z.string(), prompt_version: z.string(), schema_version: z.string(), content: z.unknown(),
});
const ARTIFACT_COLUMNS = "id, section_id, kind, version, created_at, model, prompt_version, schema_version, content";

function storageError(): GenerationCacheError {
  return new GenerationCacheError("GENERATION_STORAGE_UNAVAILABLE", "Saved learning materials are temporarily unavailable. Try again; no new generation will start until storage is available.");
}

function artifactFromRow(value: unknown): GenerationArtifact {
  const row = artifactRowSchema.parse(value);
  return GenerationArtifactSchema.parse({
    id: row.id, sectionId: row.section_id, kind: row.kind, version: row.version,
    createdAt: row.created_at, model: row.model, promptVersion: row.prompt_version,
    schemaVersion: row.schema_version, content: row.content,
  });
}

async function complete(userId: string, artifactId: string, leaseToken: string, content: GeneratedContent): Promise<GenerationArtifact> {
  const { data, error } = await getDb().rpc("complete_paper_generation", {
    p_user_id: userId, p_id: artifactId, p_lease_token: leaseToken, p_content: content,
  });
  if (error) throw storageError();
  return artifactFromRow(data);
}

/** Saved, ready guides of one owned paper by id, in one query (T0126). Ids that are not this user's guides are left out. */
export async function getSavedGuides(userId: string, paperId: string, ids: readonly string[]): Promise<GuideArtifact[]> {
  await loadOwnedPaperRecord(userId, paperId);
  const { data, error } = await getDb().rows(
    `select ${ARTIFACT_COLUMNS} from public.paper_generation_versions
     where user_id = $1 and paper_id = $2 and kind = 'guide' and status = 'ready' and id = any ($3::uuid[])`,
    [userId, paperId, [...ids]],
  );
  if (error) throw storageError();
  return data.map(artifactFromRow).filter((artifact): artifact is GuideArtifact => artifact.kind === "guide");
}

export async function getSavedGenerationHistory(
  userId: string, paperId: string, sectionId: string, kind: GenerationKind,
  options: { beforeVersion?: number; artifactId?: string } = {},
): Promise<GenerationHistory> {
  await loadOwnedPaperSection(userId, paperId, sectionId);
  // $5: one artifact by id; else $6: versions below it (null for the newest page).
  const { data, error } = await getDb().rows(
    `select ${ARTIFACT_COLUMNS} from public.paper_generation_versions
     where user_id = $1 and paper_id = $2 and section_id = $3 and kind = $4 and status = 'ready'
       and ($5::uuid is null or id = $5::uuid)
       and ($6::int is null or version < $6::int)
     order by version desc limit $7`,
    [userId, paperId, sectionId, kind, options.artifactId ?? null, options.artifactId ? null : options.beforeVersion ?? null, options.artifactId ? 1 : 51],
  );
  if (error) throw storageError();
  const rows = data.map(artifactFromRow);
  const artifacts = rows.slice(0, 50);
  return { artifacts, nextBeforeVersion: rows.length > 50 ? artifacts[artifacts.length - 1].version : null };
}

const LessonSuitabilitySchema = z.object({ beginner: z.object({ suitable: z.boolean() }).passthrough() }).passthrough();

/** Whether the unit's latest saved lesson found anything to teach; null when it has no lesson (or an older shape). */
async function latestLessonSuitability(userId: string, paperId: string, sectionId: string): Promise<{ suitable: boolean } | null> {
  const { data, error } = await getDb().rows(
    `select content from public.paper_generation_versions
     where user_id = $1 and paper_id = $2 and section_id = $3 and kind = 'guide' and status = 'ready'
     order by version desc limit 1`,
    [userId, paperId, sectionId],
  );
  if (error) throw storageError();
  const parsed = LessonSuitabilitySchema.safeParse((data[0] as { content?: unknown } | undefined)?.content);
  return parsed.success ? { suitable: parsed.data.beginner.suitable } : null;
}

/**
 * A new lesson's figures from the paper's arXiv HTML; none for other papers. Never throws. The first lesson of a paper
 * stores its figures and images, so later lessons make no arXiv request (T0129).
 */
async function lessonFigures(versionedId: string | null, members: FigureSectionMember[]): Promise<GuideFigureInput | null> {
  if (!versionedId) return null;
  return collectLessonFigures({ versionedId, members }, { download: createArxivDownloader({ gate: withArxivRequestLease }), store: createLessonFigureStore() });
}

export async function getOrGenerateSavedArtifact(userId: string, kind: GenerationKind, request: GenerationRequest) {
  const { section, versionedId, members } = await loadOwnedPaperForLesson(userId, request.paperId, request.sectionId);
  // Decided before any AI call: too short for either kind, or (for questions) a lesson that found nothing to teach (F159).
  const latestLesson = kind === "questions" ? await latestLessonSuitability(userId, request.paperId, request.sectionId) : null;
  const unsuitable = unsuitableSectionReason(kind, section.content, latestLesson);
  if (unsuitable) throw new GenerationCacheError("SECTION_NOT_SUITABLE", unsuitable, 422);
  const recovery = (artifactId: string, leaseToken: string, content: GeneratedContent) => signGenerationRecovery({
    userId, paperId: request.paperId, sectionId: request.sectionId, requestId: request.requestId,
    kind, artifactId, leaseToken, content, issuedAt: Date.now(),
  }, getAppSecret());
  const save = (artifactId: string, leaseToken: string, content: GeneratedContent) => complete(userId, artifactId, leaseToken, content);

  if (request.recoveryToken) {
    const saved = readGenerationRecovery(request.recoveryToken, getAppSecret());
    if (saved.userId !== userId || saved.paperId !== request.paperId || saved.sectionId !== request.sectionId || saved.requestId !== request.requestId || saved.kind !== kind) {
      throw new GenerationCacheError("GENERATION_RECOVERY_INVALID", "This recovery belongs to a different saved result or account.", 403);
    }
    const artifact = await persistGeneratedContent({ complete: save, recovery }, saved.artifactId, saved.leaseToken, saved.content);
    return { artifact, reused: true };
  }

  const model = getGeminiModelId();
  const versions = GENERATION_VERSIONS[kind];
  return runCachedGeneration({
    claim: async (): Promise<GenerationClaim> => {
      const { data, error } = await getDb().rpc("claim_paper_generation", {
        p_user_id: userId, p_paper_id: request.paperId, p_section_id: request.sectionId,
        p_kind: kind, p_fingerprint: generationFingerprint(kind, section, model),
        p_request_id: request.requestId, p_regenerate: request.regenerate,
        p_model: model, p_prompt_version: versions.promptVersion, p_schema_version: versions.schemaVersion,
      });
      if (error) throw storageError();
      const claimed = z.discriminatedUnion("status", [
        z.object({ status: z.literal("claimed"), artifactId: z.string().uuid(), leaseToken: z.string().uuid() }),
        z.object({ status: z.literal("ready"), row: z.unknown() }),
        z.object({ status: z.enum(["busy", "interrupted", "failed", "mismatch"]) }),
      ]).safeParse(data);
      if (!claimed.success) throw storageError();
      if (claimed.data.status === "ready") return { status: "ready", artifact: artifactFromRow(claimed.data.row) };
      return claimed.data;
    },
    // Runs only after a fresh claim, so a cached lesson never fetches figures; the figures are collected before the AI call is reserved.
    generate: async () => kind === "guide"
      ? generateSectionGuide(section, userId, await lessonFigures(versionedId, members))
      : generateSectionQuestions(section, userId),
    complete: save,
    recovery,
    fail: async (artifactId, leaseToken) => {
      const { error } = await getDb().rpc("fail_paper_generation", { p_user_id: userId, p_id: artifactId, p_lease_token: leaseToken });
      if (error) throw storageError();
    },
  });
}
