import { NextResponse } from "next/server";

import { usageErrorResponse } from "../../../lib/ai-usage";
import { generatePaperOrientation } from "../../../lib/gemini";
import { toPublicOrientationError } from "../../../lib/gemini-errors";
import { PaperOrientationRequestSchema, selectOrientationSource, type SavedPaperOrientation } from "../../../lib/paper-orientation";
import { WorkspaceError } from "../../../lib/paper-workspaces-http";
import { loadOwnedLearningPaper } from "../../../lib/paper-workspaces-store";
import { requireApiUser } from "../../../lib/required-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const MAX_REQUEST_LENGTH = 1_024;
const NO_STORE = { "Cache-Control": "no-store" } as const;

function invalidRequest(status: number): NextResponse {
  return NextResponse.json({ code: "INVALID_ORIENTATION_REQUEST", error: "Reload the paper and try again." }, { status, headers: NO_STORE });
}

/**
 * Generates the "Before you read" orientation for one saved paper. The client stores the result in the workspace
 * progress; without `regenerate`, an orientation already saved with the paper is returned without an AI call.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_LENGTH) return invalidRequest(413);

  let body: unknown;
  try {
    const requestText = await request.text();
    if (new TextEncoder().encode(requestText).byteLength > MAX_REQUEST_LENGTH) return invalidRequest(413);
    body = JSON.parse(requestText);
  } catch {
    return invalidRequest(400);
  }
  const parsed = PaperOrientationRequestSchema.safeParse(body);
  if (!parsed.success) return invalidRequest(400);
  const { paperId, regenerate } = parsed.data;

  try {
    const paper = await loadOwnedLearningPaper(identity.userId, paperId);
    if (!regenerate && paper.progress.orientation) {
      return NextResponse.json({ orientation: paper.progress.orientation }, { headers: NO_STORE });
    }
    const excerpts = selectOrientationSource(paper.sections);
    if (!excerpts) {
      return NextResponse.json({ code: "ORIENTATION_UNAVAILABLE", error: "This paper has no readable abstract or introduction to orient you with." }, { status: 400, headers: NO_STORE });
    }
    const content = await generatePaperOrientation(excerpts, identity.userId);
    const orientation: SavedPaperOrientation = { generatedAt: new Date().toISOString(), sourceSectionIds: excerpts.map(({ sectionId }) => sectionId), content };
    return NextResponse.json({ orientation }, { headers: NO_STORE });
  } catch (error: unknown) {
    if (error instanceof WorkspaceError) {
      return NextResponse.json({ code: error.code, error: error.message }, { status: error.status, headers: NO_STORE });
    }
    const usageResponse = usageErrorResponse(error);
    if (usageResponse) return usageResponse;
    const publicError = toPublicOrientationError(error);
    return NextResponse.json({ code: publicError.code, error: publicError.message }, { status: publicError.status, headers: NO_STORE });
  }
}
