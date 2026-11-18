import { after } from "next/server";
import { runIngestionJob } from "../../../../lib/ingestion/steps";
import { readWorkspaceJson } from "../../../../lib/paper-workspaces-http";
import { requireApiUser } from "../../../../lib/required-auth";
import { MAX_SUBMIT_BODY_BYTES, getLibraryPage, researchErrorResponse, researchJson, submitPaper } from "../../../../lib/research/submission";
import { createSupabaseAdminClient } from "../../../../lib/supabase-admin";

/**
 * T0044 (plan §5.2, §5.4, §10): submit an arXiv paper to the research library, and list the caller's library.
 * A submission answers at once (200 already processed, 202 queued) and runs the job's steps after the response.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Work scheduled with after() counts toward this; runSteps claims a step only with more than 60 s left.
export const maxDuration = 300;
const DURATION_MS = 300_000;

export async function GET(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const result = await getLibraryPage(createSupabaseAdminClient(), auth.userId, new URL(request.url).searchParams.get("cursor"));
    return researchJson(result.status, result.body);
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const body = await readWorkspaceJson(request, MAX_SUBMIT_BODY_BYTES);
    const client = createSupabaseAdminClient();
    const result = await submitPaper(client, auth.userId, body);
    const jobId = result.runJobId;
    if (jobId) after(() => runIngestionJob(client, jobId, startedAt + DURATION_MS, process.env));
    return researchJson(result.status, result.body);
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}
