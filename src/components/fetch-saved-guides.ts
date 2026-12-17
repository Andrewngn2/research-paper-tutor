import type { GuideArtifact } from "../lib/generation-cache";
import { SavedGuidesResponseSchema, savedGuidesUrls } from "../lib/saved-guides";
import { readApiResponse } from "./use-paper-workspace";

/**
 * Saved guides of one paper by id, in one request per 50 ids (T0126). Ids the server does not return (not saved, or not
 * this user's) are absent from the map. A 401 sends the learner to log in, as every workspace request does.
 */
export async function fetchSavedGuides(paperId: string, ids: readonly string[], signal?: AbortSignal): Promise<Map<string, GuideArtifact>> {
  const responses = await Promise.all(savedGuidesUrls(paperId, ids).map(async (url) => (
    SavedGuidesResponseSchema.parse(await readApiResponse(await fetch(url, { cache: "no-store", signal })))
  )));
  return new Map(responses.flatMap(({ artifacts }) => artifacts.map((artifact) => [artifact.id, artifact] as const)));
}
