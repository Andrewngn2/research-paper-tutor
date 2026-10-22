import { NextResponse } from "next/server";

import { usageErrorResponse } from "../../../lib/ai-usage";
import { toPublicGeminiError } from "../../../lib/gemini-errors";
import { generateSectionQuestions } from "../../../lib/gemini";
import { SelectedSectionSchema } from "../../../lib/questions";
import { requireApiUser } from "../../../lib/required-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;
const MAX_REQUEST_LENGTH = 160_000;

export async function POST(request: Request): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_LENGTH) {
    return NextResponse.json(
      { code: "INVALID_SECTION", error: "The selected section is too large. Choose a shorter section and try again." },
      { status: 413, headers: { "Cache-Control": "no-store" } },
    );
  }

  let body: unknown;
  try {
    const requestText = await request.text();
    if (requestText.length > MAX_REQUEST_LENGTH) {
      return NextResponse.json(
        { code: "INVALID_SECTION", error: "The selected section is too large. Choose a shorter section and try again." },
        { status: 413, headers: { "Cache-Control": "no-store" } },
      );
    }
    body = JSON.parse(requestText);
  } catch {
    return NextResponse.json(
      { code: "INVALID_SECTION", error: "Select a valid paper section and try again." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const parsedSection = SelectedSectionSchema.safeParse(body);
  if (!parsedSection.success) {
    return NextResponse.json(
      { code: "INVALID_SECTION", error: "The selected section is empty or too long to generate questions." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const questionSet = await generateSectionQuestions(parsedSection.data, identity.userId);
    return NextResponse.json(questionSet, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    const usageResponse = usageErrorResponse(error);
    if (usageResponse) return usageResponse;
    const publicError = toPublicGeminiError(error);
    return NextResponse.json(
      { code: publicError.code, error: publicError.message },
      { status: publicError.status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
