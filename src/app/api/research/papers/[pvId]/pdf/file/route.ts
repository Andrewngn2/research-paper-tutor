import { requireApiUser } from "../../../../../../../lib/required-auth";
import { readStoredPaperPdf, storedPdfResponse } from "../../../../../../../lib/research/pdf-delivery";
import { researchErrorResponse } from "../../../../../../../lib/research/submission";
import { getDb } from "../../../../../../../lib/db";
import { getFileStore } from "../../../../../../../lib/file-store";

/**
 * T0138 (replacing T0045's signed Storage URL): the stored PDF's bytes, inline and never cached, after the same checks
 * as `../route.ts`: 404 unless the version is in the caller's library, 409 while no PDF is stored, and 403 unless the
 * version's license allows serving the stored copy (G1).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ pvId: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    return storedPdfResponse(await readStoredPaperPdf(getDb(), getFileStore(), auth.userId, (await context.params).pvId));
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}
