import { requireApiUser, requireVerifiedApiUser } from "../../../../lib/required-auth";
import { readWorkspaceJson, workspaceJson } from "../../../../lib/paper-workspaces-http";
import { deleteFolder, folderErrorResponse, updateFolder } from "../../../../lib/paper-folders-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ folderId: string }> };

export async function PATCH(request: Request, context: Context): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const { folderId } = await context.params;
    return workspaceJson(await updateFolder(auth.userId, folderId, await readWorkspaceJson(request, 4096)));
  } catch (error: unknown) { return folderErrorResponse(error); }
}

export async function DELETE(_request: Request, context: Context): Promise<Response> {
  const auth = await requireVerifiedApiUser();
  if ("response" in auth) return auth.response;
  try {
    const { folderId } = await context.params;
    await deleteFolder(auth.userId, folderId);
    return workspaceJson({ deleted: true });
  } catch (error: unknown) { return folderErrorResponse(error); }
}
