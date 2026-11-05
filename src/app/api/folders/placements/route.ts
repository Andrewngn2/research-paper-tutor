import { requireApiUser } from "../../../../lib/required-auth";
import { readWorkspaceJson, workspaceJson } from "../../../../lib/paper-workspaces-http";
import { folderErrorResponse, placePaper } from "../../../../lib/paper-folders-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Files a saved paper in a folder, or unfiles it when folderId is null. */
export async function PUT(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try { return workspaceJson(await placePaper(auth.userId, await readWorkspaceJson(request, 4096))); }
  catch (error: unknown) { return folderErrorResponse(error); }
}
