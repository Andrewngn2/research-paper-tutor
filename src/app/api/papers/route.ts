import { requireApiUser } from "../../../lib/required-auth";
import { createPaperWorkspace, listPaperWorkspaces } from "../../../lib/paper-workspaces-store";
import { readWorkspaceJson, workspaceErrorResponse, workspaceJson } from "../../../lib/paper-workspaces-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try { return workspaceJson(await listPaperWorkspaces(auth.userId, new URL(request.url).searchParams.get("cursor"))); }
  catch (error: unknown) { return workspaceErrorResponse(error); }
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const result = await createPaperWorkspace(auth.userId, await readWorkspaceJson(request, 3 * 1024 * 1024));
    return workspaceJson(result, result.duplicate ? 200 : 201);
  } catch (error: unknown) { return workspaceErrorResponse(error); }
}
