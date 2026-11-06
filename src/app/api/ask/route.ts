import { NextResponse } from "next/server";

import { usageErrorResponse } from "../../../lib/ai-usage";
import { answerReaderQuestion } from "../../../lib/gemini";
import { toPublicReaderQuestionError } from "../../../lib/gemini-errors";
import { WorkspaceError } from "../../../lib/paper-workspaces-http";
import { loadOwnedPaperSection } from "../../../lib/paper-workspaces-store";
import { ReaderQuestionRequestSchema, selectionInSection } from "../../../lib/reader-questions";
import { requireApiUser } from "../../../lib/required-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const MAX_REQUEST_LENGTH = 8_192;
const NO_STORE = { "Cache-Control": "no-store" } as const;

function tooLarge(): NextResponse {
  return NextResponse.json({ code: "INVALID_READER_QUESTION", error: "The question is too large. Ask a shorter question or highlight less text." }, { status: 413, headers: NO_STORE });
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
    return NextResponse.json({ code: "INVALID_READER_QUESTION", error: "Ask a valid question and try again." }, { status: 400, headers: NO_STORE });
  }

  const parsed = ReaderQuestionRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_READER_QUESTION", error: "Type a question of up to 500 characters and try again." }, { status: 400, headers: NO_STORE });
  }
  const { paperId, sectionId, question, selection, context } = parsed.data;

  try {
    const section = await loadOwnedPaperSection(identity.userId, paperId, sectionId);
    if (selection !== null && !selectionInSection(selection, section.content)) {
      return NextResponse.json({ code: "SELECTION_NOT_IN_SECTION", error: "The highlighted text is not part of this section. Highlight text in the section and try again." }, { status: 400, headers: NO_STORE });
    }
    const answer = await answerReaderQuestion({ section, question, selection, context }, identity.userId);
    return NextResponse.json({ answer }, { headers: NO_STORE });
  } catch (error: unknown) {
    if (error instanceof WorkspaceError) {
      return NextResponse.json({ code: error.code, error: error.message }, { status: error.status, headers: NO_STORE });
    }
    const usageResponse = usageErrorResponse(error);
    if (usageResponse) return usageResponse;
    const publicError = toPublicReaderQuestionError(error);
    return NextResponse.json({ code: publicError.code, error: publicError.message }, { status: publicError.status, headers: NO_STORE });
  }
}
