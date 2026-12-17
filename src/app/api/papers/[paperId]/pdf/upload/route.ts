import { requireApiUser } from "../../../../../../lib/required-auth";
import { saveOriginalPdf } from "../../../../../../lib/paper-workspaces-store";
import { workspaceErrorResponse, workspaceJson } from "../../../../../../lib/paper-workspaces-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ paperId: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try { return workspaceJson(await saveOriginalPdf(auth.userId, (await context.params).paperId, request)); }
  catch (error: unknown) { return workspaceErrorResponse(error); }
}
