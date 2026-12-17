import { requireApiUser } from "../../../../../lib/required-auth";
import { getMessage } from "../../../../../lib/research/conversations-store";
import { researchErrorResponse, researchJson } from "../../../../../lib/research/submission";
import { getDb } from "../../../../../lib/db";

/** T0051 (plan §8.7, §10): one of the caller's messages in its current state, for a reload after a lost stream; 404 otherwise. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const result = await getMessage(getDb(), auth.userId, (await context.params).id);
    return researchJson(result.status, result.body);
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}
