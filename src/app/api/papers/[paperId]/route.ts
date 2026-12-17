import { isSameOriginRequest } from "../../../../lib/claim-origin";
import { deleteOwnedPaper } from "../../../../lib/paper-deletion";
import { requireApiUser, requireVerifiedApiUser } from "../../../../lib/required-auth";
import { loadOwnedPaper } from "../../../../lib/paper-workspaces-store";
import { workspaceErrorResponse, workspaceJson } from "../../../../lib/paper-workspaces-http";
import { getDb } from "../../../../lib/db";
import { getFileStore } from "../../../../lib/file-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ paperId: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try { return workspaceJson({ paper: await loadOwnedPaper(auth.userId, (await context.params).paperId) }); }
  catch (error: unknown) { return workspaceErrorResponse(error); }
}

/** T0079: permanently deletes one of the account's saved papers with its generated material, attempts and stored PDF. */
export async function DELETE(request: Request, context: { params: Promise<{ paperId: string }> }): Promise<Response> {
  const auth = await requireVerifiedApiUser();
  if ("response" in auth) return auth.response;
  if (!isSameOriginRequest(request.headers.get("origin"), request.url, request.headers.get("host"))) {
    return workspaceJson({ code: "DELETE_ORIGIN_REQUIRED", error: "Open the paper in the dashboard and try deleting again." }, 403);
  }
  try {
    await deleteOwnedPaper(getDb(), getFileStore(), auth.userId, (await context.params).paperId);
    return workspaceJson({ deleted: true });
  } catch (error: unknown) { return workspaceErrorResponse(error); }
}
