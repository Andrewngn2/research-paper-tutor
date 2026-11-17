import { z } from "zod";
import { WorkspaceProgressSchema, type WorkspaceProgress } from "./paper-workspaces.ts";

export const WorkspaceRecoverySchema = z.object({
  userId: z.string().uuid(),
  paperId: z.string().min(1),
  baseRevision: z.number().int().nonnegative(),
  progress: WorkspaceProgressSchema,
}).strict();

export type WorkspaceRecovery = z.infer<typeof WorkspaceRecoverySchema>;

export function workspaceRecoveryKey(userId: string, paperId: string): string {
  return `paper-workspace:v1:${userId}:${paperId}`;
}

/** Never apply another account's drafts, or silently overwrite a newer remote revision. */
export function readWorkspaceRecovery(
  raw: string | null, userId: string, paperId: string, remoteRevision: number,
): { progress: WorkspaceProgress; conflict: boolean } | null {
  if (!raw) return null;
  try {
    const result = WorkspaceRecoverySchema.safeParse(JSON.parse(raw));
    if (!result.success || result.data.userId !== userId || result.data.paperId !== paperId) return null;
    return { progress: result.data.progress, conflict: result.data.baseRevision !== remoteRevision };
  } catch {
    return null;
  }
}

export const PendingGenerationSchema = z.object({
  requestId: z.string().uuid(),
  regenerate: z.boolean(),
  recoveryToken: z.string().max(200_000).optional(),
}).strict();
export type PendingGeneration = z.infer<typeof PendingGenerationSchema>;

/** The start of every generation-recovery key for one account's paper, used to clear them when it is deleted (T0079). */
export function generationRecoveryPrefix(userId: string, paperId: string): string {
  return `paper-generation:v1:${userId}:${paperId}:`;
}

export function generationRecoveryKey(userId: string, paperId: string, sectionId: string, kind: "guide" | "questions"): string {
  return `${generationRecoveryPrefix(userId, paperId)}${sectionId}:${kind}`;
}

export function readPendingGeneration(raw: string | null): PendingGeneration | null {
  try {
    const parsed = PendingGenerationSchema.safeParse(raw ? JSON.parse(raw) : null);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// The same request ID is retried only while the server may still finish or recover it.
// Any other failure is recorded server-side as final for that ID, so a retry needs a new one.
const RETAINED_GENERATION_CODES = new Set(["GENERATION_IN_PROGRESS", "GENERATION_INTERRUPTED"]);

export function shouldRetainPendingGeneration(failure: { code: string | undefined; hasRecoveryToken: boolean }): boolean {
  return failure.hasRecoveryToken || (failure.code !== undefined && RETAINED_GENERATION_CODES.has(failure.code));
}
