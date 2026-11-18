import { after } from "next/server";
import { readWorkspaceJson } from "../../../../../../lib/paper-workspaces-http";
import { requireApiUser } from "../../../../../../lib/required-auth";
import { MAX_ASK_BODY_BYTES, startAsk } from "../../../../../../lib/research/ask";
import { getMessageHistory } from "../../../../../../lib/research/conversations-store";
import { generateResearchAnswer } from "../../../../../../lib/research/gemini-research";
import { researchErrorResponse, researchJson } from "../../../../../../lib/research/submission";
import { defaultSearchDependencies } from "../../../../../../lib/retrieval/search";
import { getGeminiModelId } from "../../../../../../lib/gemini";
import { createSupabaseAdminClient } from "../../../../../../lib/supabase-admin";

/**
 * T0051 (plan §4.4, §8.7, §10–10.2): a conversation's message history (GET, 30 per page, `?before=<ordinal>`) and
 * asking a question (POST). The POST answers with an NDJSON stream once the question is accepted; refusals before
 * that are JSON (400, 404, 409 `PAPER_NOT_READY`, 409 `REQUEST_ID_REUSED`, 413). A repeated `requestId` replays the
 * stored message without an AI call. See `src/lib/research/ask.ts`.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// ask.ts stops the answer at ASK_DEADLINE_MS (100 s) and leases the message for MESSAGE_LEASE_SECONDS (180 s).
export const maxDuration = 120;

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const before = new URL(request.url).searchParams.get("before");
    const result = await getMessageHistory(createSupabaseAdminClient(), auth.userId, (await context.params).id, before);
    return researchJson(result.status, result.body);
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  const { userId } = auth;
  try {
    const body = await readWorkspaceJson(request, MAX_ASK_BODY_BYTES);
    const client = createSupabaseAdminClient();
    const started = await startAsk({
      client,
      search: defaultSearchDependencies(client, process.env),
      answer: (input) => generateResearchAnswer(input, userId),
      model: getGeminiModelId(),
    }, { userId, conversationId: (await context.params).id, body, signal: request.signal });
    // Keeps the function alive until the message is persisted, even if the client goes away.
    after(() => started.done);
    return started.response;
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}
