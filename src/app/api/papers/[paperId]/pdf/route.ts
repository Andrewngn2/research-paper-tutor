import { requireApiUser } from "../../../../../lib/required-auth";
import { readOriginalPdf } from "../../../../../lib/paper-workspaces-store";
import { workspaceErrorResponse } from "../../../../../lib/paper-workspaces-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ paperId: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const pdf = await readOriginalPdf(auth.userId, (await context.params).paperId);
    return new Response(new Blob([pdf.slice()], { type: "application/pdf" }), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": "inline", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error: unknown) { return workspaceErrorResponse(error); }
}
