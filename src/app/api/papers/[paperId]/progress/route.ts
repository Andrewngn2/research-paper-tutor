import { requireApiUser } from "../../../../../lib/required-auth";
import { saveWorkspaceProgress } from "../../../../../lib/paper-workspaces-store";
import { readWorkspaceJson, workspaceErrorResponse, workspaceJson } from "../../../../../lib/paper-workspaces-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PUT(request: Request, context: { params: Promise<{ paperId: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try { return workspaceJson(await saveWorkspaceProgress(auth.userId, (await context.params).paperId, await readWorkspaceJson(request, 2 * 1024 * 1024))); }
  catch (error: unknown) { return workspaceErrorResponse(error); }
}
