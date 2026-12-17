import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiUser } from "./required-auth";
import { usageErrorResponse } from "./ai-usage";
import { toPublicGeminiError, toPublicGuideError } from "./gemini-errors";
import { GenerationCacheError, GenerationRequestSchema, type GenerationKind } from "./generation-cache";
import { getOrGenerateSavedArtifact, getSavedGenerationHistory, getSavedGuides } from "./generation-cache-store";
import { SavedGuidesQuerySchema } from "./saved-guides";
import { WorkspaceError } from "./paper-workspaces-http";

const HEADERS = { "Cache-Control": "private, no-store" };
const MAX_REQUEST_LENGTH = 220_000;
const HistoryQuerySchema = z.object({
  paperId: z.string().regex(/^[a-f0-9]{64}$/),
  sectionId: z.string().min(1).max(120),
  beforeVersion: z.coerce.number().int().positive().max(2_147_483_647).optional(),
  artifactId: z.string().uuid().optional(),
}).strict();

function failure(error: unknown, kind: GenerationKind): NextResponse {
  if (error instanceof GenerationCacheError || error instanceof WorkspaceError) {
    return NextResponse.json({ code: error.code, error: error.message, ...(error instanceof GenerationCacheError && error.recoveryToken ? { recoveryToken: error.recoveryToken } : {}) }, {
      status: error.status,
      headers: { ...HEADERS, ...(error.code === "GENERATION_IN_PROGRESS" ? { "Retry-After": "3" } : {}) },
    });
  }
  // Usage limits (T0021) are enforced inside each provider call and map to 429/503 here.
  const usageResponse = usageErrorResponse(error);
  if (usageResponse) return usageResponse;
  const publicError = kind === "guide" ? toPublicGuideError(error) : toPublicGeminiError(error);
  return NextResponse.json({ code: publicError.code, error: publicError.message }, { status: publicError.status, headers: HEADERS });
}

export async function generationGet(request: Request, kind: GenerationKind): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  const query = HistoryQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return NextResponse.json({ code: "INVALID_GENERATION_REQUEST", error: "Choose a saved paper section." }, { status: 400, headers: HEADERS });
  try {
    const { paperId, sectionId, beforeVersion, artifactId } = query.data;
    return NextResponse.json(await getSavedGenerationHistory(identity.userId, paperId, sectionId, kind, { beforeVersion, artifactId }), { headers: HEADERS });
  } catch (error: unknown) {
    return failure(error, kind);
  }
}

/** One request for many saved guides of a paper (T0126): the course page's previews and the paper summary. */
export async function savedGuidesGet(request: Request): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  const query = SavedGuidesQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return NextResponse.json({ code: "INVALID_GENERATION_REQUEST", error: "Choose up to 50 saved lessons of one paper." }, { status: 400, headers: HEADERS });
  try {
    return NextResponse.json({ artifacts: await getSavedGuides(identity.userId, query.data.paperId, query.data.ids) }, { headers: HEADERS });
  } catch (error: unknown) {
    return failure(error, "guide");
  }
}

export async function generationPost(request: Request, kind: GenerationKind): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  let body: unknown;
  try {
    const contentLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_LENGTH) throw new Error("Request too large");
    const raw = await request.text();
    if (raw.length > MAX_REQUEST_LENGTH) throw new Error("Request too large");
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ code: "INVALID_GENERATION_REQUEST", error: "Choose a saved paper section and try again." }, { status: 400, headers: HEADERS });
  }
  const parsed = GenerationRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ code: "INVALID_GENERATION_REQUEST", error: "Save the paper before requesting a guide or questions." }, { status: 400, headers: HEADERS });
  try {
    return NextResponse.json(await getOrGenerateSavedArtifact(identity.userId, kind, parsed.data), { headers: HEADERS });
  } catch (error: unknown) {
    return failure(error, kind);
  }
}
