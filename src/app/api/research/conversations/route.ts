import { readWorkspaceJson } from "../../../../lib/paper-workspaces-http";
import { requireApiUser } from "../../../../lib/required-auth";
import { MAX_CONVERSATION_BODY_BYTES, createConversation, listConversations } from "../../../../lib/research/conversations-store";
import { researchErrorResponse, researchJson } from "../../../../lib/research/submission";
import { createSupabaseAdminClient } from "../../../../lib/supabase-admin";

/**
 * T0051 (plan §9.3, §10): create a conversation over 1 to 5 papers of the caller's library (201; 404 when any is not
 * in it), and list the caller's conversations, most recently active first, optionally for one paper version.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const params = new URL(request.url).searchParams;
    const result = await listConversations(createSupabaseAdminClient(), auth.userId, {
      paperVersionId: params.get("paperVersionId"), cursor: params.get("cursor"),
    });
    return researchJson(result.status, result.body);
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const body = await readWorkspaceJson(request, MAX_CONVERSATION_BODY_BYTES);
    const result = await createConversation(createSupabaseAdminClient(), auth.userId, body);
    return researchJson(result.status, result.body);
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}
