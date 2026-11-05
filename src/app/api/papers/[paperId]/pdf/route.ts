import { requireApiUser } from "../../../../../lib/required-auth";
import { originalPdfDownloadUrl } from "../../../../../lib/paper-workspaces-store";
import { workspaceErrorResponse } from "../../../../../lib/paper-workspaces-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ paperId: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const url = await originalPdfDownloadUrl(auth.userId, (await context.params).paperId);
    return new Response(null, { status: 307, headers: { Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
  } catch (error: unknown) { return workspaceErrorResponse(error); }
}
