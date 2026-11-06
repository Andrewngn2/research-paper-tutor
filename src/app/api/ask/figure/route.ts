import { NextResponse } from "next/server";

import { usageErrorResponse } from "../../../../lib/ai-usage";
import { FIGURE_IMAGE_MAX_BASE64, FigureQuestionRequestSchema, formatMegabytes, FIGURE_IMAGE_MAX_BYTES, inspectPngBase64 } from "../../../../lib/figure-questions";
import { answerFigureQuestion } from "../../../../lib/gemini";
import { toPublicReaderQuestionError } from "../../../../lib/gemini-errors";
import { WorkspaceError } from "../../../../lib/paper-workspaces-http";
import { loadOwnedPaperSection } from "../../../../lib/paper-workspaces-store";
import { requireApiUser } from "../../../../lib/required-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
/** The largest allowed image in base64 plus room for the question and identifiers. */
const MAX_REQUEST_LENGTH = FIGURE_IMAGE_MAX_BASE64 + 8_192;
const NO_STORE = { "Cache-Control": "no-store" } as const;

function tooLarge(): NextResponse {
  return NextResponse.json({ code: "IMAGE_TOO_LARGE", error: `The selected region is too large to send (the limit is ${formatMegabytes(FIGURE_IMAGE_MAX_BYTES)}). Draw a smaller box.` }, { status: 413, headers: NO_STORE });
}

function invalid(code: string, error: string, status = 400): NextResponse {
  return NextResponse.json({ code, error }, { status, headers: NO_STORE });
}

export async function POST(request: Request): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_LENGTH) return tooLarge();

  let body: unknown;
  try {
    const requestText = await request.text();
    if (new TextEncoder().encode(requestText).byteLength > MAX_REQUEST_LENGTH) return tooLarge();
    body = JSON.parse(requestText);
  } catch {
    return invalid("INVALID_FIGURE_QUESTION", "Ask a valid question about the selected region and try again.");
  }

  const parsed = FigureQuestionRequestSchema.safeParse(body);
  if (!parsed.success) {
    const imageTooLong = parsed.error.issues.some((issue) => issue.path[0] === "image" && issue.code === "too_big");
    if (imageTooLong) return tooLarge();
    return invalid("INVALID_FIGURE_QUESTION", "Type a question of up to 500 characters about the selected region and try again.");
  }
  const { paperId, sectionId, question, page, image } = parsed.data;
  const imageCheck = inspectPngBase64(image);
  if (!imageCheck.ok) return invalid(imageCheck.code, imageCheck.message, imageCheck.code === "IMAGE_TOO_LARGE" ? 413 : 400);

  try {
    const section = await loadOwnedPaperSection(identity.userId, paperId, sectionId);
    const answer = await answerFigureQuestion({ section, question, page, imageBase64: image }, identity.userId);
    return NextResponse.json({ answer }, { headers: NO_STORE });
  } catch (error: unknown) {
    if (error instanceof WorkspaceError) return invalid(error.code, error.message, error.status);
    const usageResponse = usageErrorResponse(error);
    if (usageResponse) return usageResponse;
    const publicError = toPublicReaderQuestionError(error);
    return invalid(publicError.code, publicError.message, publicError.status);
  }
}
