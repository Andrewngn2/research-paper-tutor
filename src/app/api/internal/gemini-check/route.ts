import { NextResponse } from "next/server";

import { toPublicGeminiError } from "../../../../lib/gemini-errors";
import { verifyGeminiConnection } from "../../../../lib/gemini";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(): Promise<NextResponse> {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  try {
    await verifyGeminiConnection();
    return NextResponse.json(
      { ok: true, message: "The controlled Gemini request succeeded." },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error: unknown) {
    const publicError = toPublicGeminiError(error);
    return NextResponse.json(
      { error: publicError.message, code: publicError.code },
      { status: publicError.status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
