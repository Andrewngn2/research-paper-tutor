import { requireApiUser } from "../../../lib/required-auth";
import { readWorkspaceJson, workspaceJson } from "../../../lib/paper-workspaces-http";
import { createFolder, folderErrorResponse, listFolderLibrary } from "../../../lib/paper-folders-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try { return workspaceJson(await listFolderLibrary(auth.userId)); }
  catch (error: unknown) { return folderErrorResponse(error); }
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try { return workspaceJson(await createFolder(auth.userId, await readWorkspaceJson(request, 4096)), 201); }
  catch (error: unknown) { return folderErrorResponse(error); }
}
