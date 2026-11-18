import { requireApiUser } from "../../../../../lib/required-auth";
import { getConversationDetail } from "../../../../../lib/research/conversations-store";
import { researchErrorResponse, researchJson } from "../../../../../lib/research/submission";
import { createSupabaseAdminClient } from "../../../../../lib/supabase-admin";

/** T0051 (plan §10): one of the caller's conversations with its latest 30 messages; 404 for any other ID. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const result = await getConversationDetail(createSupabaseAdminClient(), auth.userId, (await context.params).id);
    return researchJson(result.status, result.body);
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}
