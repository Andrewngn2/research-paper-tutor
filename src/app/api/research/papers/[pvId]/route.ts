import { requireApiUser } from "../../../../../lib/required-auth";
import { getPaperVersionDetail, researchErrorResponse, researchJson } from "../../../../../lib/research/submission";
import { createSupabaseAdminClient } from "../../../../../lib/supabase-admin";

/** T0044 (plan §10): one paper version in the caller's library; 404 for any other version. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ pvId: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const result = await getPaperVersionDetail(createSupabaseAdminClient(), auth.userId, (await context.params).pvId);
    return researchJson(result.status, result.body);
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}
