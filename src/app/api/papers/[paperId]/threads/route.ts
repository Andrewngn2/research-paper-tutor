import { loadPaperThreads } from "../../../../../lib/paper-threads-store";
import { PaperThreadsSchema } from "../../../../../lib/paper-threads";
import { workspaceErrorResponse } from "../../../../../lib/paper-workspaces-http";
import { requireApiUser } from "../../../../../lib/required-auth";
import { createSupabaseAdminClient } from "../../../../../lib/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** T0083: the signed-in user's lesson questions and research chats for one saved paper, for the sidebar dropdown. */
export async function GET(_request: Request, context: { params: Promise<{ paperId: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const threads = await loadPaperThreads(createSupabaseAdminClient(), auth.userId, (await context.params).paperId, process.env);
    return Response.json(PaperThreadsSchema.parse(threads), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error: unknown) { return workspaceErrorResponse(error); }
}
