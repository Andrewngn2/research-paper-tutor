import { NextResponse } from "next/server";

import { usageErrorResponse } from "../../../lib/ai-usage";
import { toPublicGuideError } from "../../../lib/gemini-errors";
import { generateSectionGuide } from "../../../lib/gemini";
import { SectionGuideRequestSchema } from "../../../lib/guides";
import { requireApiUser } from "../../../lib/required-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
const MAX_REQUEST_LENGTH = 160_000;

export async function POST(request: Request): Promise<NextResponse> {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_LENGTH) {
    return NextResponse.json({ code: "INVALID_SECTION", error: "The selected section is too large. Choose a shorter section and try again." }, { status: 413, headers: { "Cache-Control": "no-store" } });
  }

  let body: unknown;
  try {
    const requestText = await request.text();
    if (requestText.length > MAX_REQUEST_LENGTH) {
      return NextResponse.json({ code: "INVALID_SECTION", error: "The selected section is too large. Choose a shorter section and try again." }, { status: 413, headers: { "Cache-Control": "no-store" } });
    }
    body = JSON.parse(requestText);
  } catch {
    return NextResponse.json({ code: "INVALID_SECTION", error: "Select a valid paper section and try again." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const parsedSection = SectionGuideRequestSchema.safeParse(body);
  if (!parsedSection.success) {
    return NextResponse.json({ code: "INVALID_SECTION", error: "The selected section is empty or too long to generate a guide." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const guide = await generateSectionGuide(parsedSection.data, identity.userId);
    return NextResponse.json(guide, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    const usageResponse = usageErrorResponse(error);
    if (usageResponse) return usageResponse;
    const publicError = toPublicGuideError(error);
    return NextResponse.json({ code: publicError.code, error: publicError.message }, { status: publicError.status, headers: { "Cache-Control": "no-store" } });
  }
}
