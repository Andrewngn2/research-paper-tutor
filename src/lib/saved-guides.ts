/** Saved lesson guides fetched by id in one request (T0126), for the course page's previews and the paper summary. */
import { z } from "zod";
import { GuideArtifactSchema } from "./generation-cache.ts";
import { PaperIdSchema } from "./paper-workspaces.ts";

export const MAX_SAVED_GUIDE_IDS = 50;

export const SavedGuidesQuerySchema = z.object({
  paperId: PaperIdSchema,
  ids: z.string().transform((value) => [...new Set(value.split(","))])
    .pipe(z.array(z.string().uuid()).min(1).max(MAX_SAVED_GUIDE_IDS)),
}).strict();

export const SavedGuidesResponseSchema = z.object({ artifacts: z.array(GuideArtifactSchema) }).strict();

/** The request URLs for these guide ids: distinct ids, at most 50 per request (usually one request). */
export function savedGuidesUrls(paperId: string, ids: readonly string[]): string[] {
  const distinct = [...new Set(ids)];
  const urls: string[] = [];
  for (let offset = 0; offset < distinct.length; offset += MAX_SAVED_GUIDE_IDS) {
    const query = new URLSearchParams({ paperId, ids: distinct.slice(offset, offset + MAX_SAVED_GUIDE_IDS).join(",") });
    urls.push(`/api/guides/previews?${query}`);
  }
  return urls;
}
