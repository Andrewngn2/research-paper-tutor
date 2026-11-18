import { requireApiUser } from "../../../../../../lib/required-auth";
import { PDF_DELIVERY_HEADERS, getPaperPdfDelivery } from "../../../../../../lib/research/pdf-delivery";
import { researchErrorResponse, researchJson } from "../../../../../../lib/research/submission";
import { createSupabaseAdminClient } from "../../../../../../lib/supabase-admin";

/**
 * T0045 (plan §5.3, §10.1, G1): how the viewer loads a version's PDF. 404 unless the version is in the caller's
 * library. A stored copy is offered only through a 300 s signed URL and only for CC BY / BY-SA / BY-NC* / CC0
 * versions; every other version (including an unknown license) loads from arxiv.org.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ pvId: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const result = await getPaperPdfDelivery(createSupabaseAdminClient(), auth.userId, (await context.params).pvId);
    return researchJson(result.status, result.body, { ...PDF_DELIVERY_HEADERS });
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}
