import { requireApiUser, requireVerifiedApiUser } from "../../../lib/required-auth";
import { readWorkspaceJson, workspaceJson } from "../../../lib/paper-workspaces-http";
import { deleteFlag, flagErrorResponse, listFlags, saveFlag } from "../../../lib/content-flags-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The signed-in user's flags for one section: `?paperId=…&sectionId=…`. */
export async function GET(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const params = new URL(request.url).searchParams;
    return workspaceJson({ flags: await listFlags(auth.userId, { paperId: params.get("paperId"), sectionId: params.get("sectionId") }) });
  } catch (error: unknown) { return flagErrorResponse(error); }
}

/** Creates or edits the user's one flag on an item. */
export async function PUT(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try { return workspaceJson(await saveFlag(auth.userId, await readWorkspaceJson(request, 4096))); }
  catch (error: unknown) { return flagErrorResponse(error); }
}

/** Removes the user's flag on an item, if any. */
export async function DELETE(request: Request): Promise<Response> {
  const auth = await requireVerifiedApiUser();
  if ("response" in auth) return auth.response;
  try {
    await deleteFlag(auth.userId, await readWorkspaceJson(request, 4096));
    return workspaceJson({ deleted: true });
  } catch (error: unknown) { return flagErrorResponse(error); }
}
