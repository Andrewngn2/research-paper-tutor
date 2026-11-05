import { requireApiUser } from "../../../../../../lib/required-auth";
import { completeOriginalPdfUpload } from "../../../../../../lib/paper-workspaces-store";
import { readWorkspaceJson, workspaceErrorResponse, workspaceJson } from "../../../../../../lib/paper-workspaces-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ paperId: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try { return workspaceJson(await completeOriginalPdfUpload(auth.userId, (await context.params).paperId, await readWorkspaceJson(request, 4096))); }
  catch (error: unknown) { return workspaceErrorResponse(error); }
}
