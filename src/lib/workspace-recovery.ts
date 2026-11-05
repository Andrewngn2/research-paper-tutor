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

export function generationRecoveryKey(userId: string, paperId: string, sectionId: string, kind: "guide" | "questions"): string {
  return `paper-generation:v1:${userId}:${paperId}:${sectionId}:${kind}`;
}

export function readPendingGeneration(raw: string | null): PendingGeneration | null {
  try {
    const parsed = PendingGenerationSchema.safeParse(raw ? JSON.parse(raw) : null);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
