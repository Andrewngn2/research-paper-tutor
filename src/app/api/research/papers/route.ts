import { startIngestionJob } from "../../../../lib/ingestion/local-runner";
import { readWorkspaceJson } from "../../../../lib/paper-workspaces-http";
import { requireApiUser } from "../../../../lib/required-auth";
import { MAX_SUBMIT_BODY_BYTES, getLibraryPage, researchErrorResponse, researchJson, submitPaper } from "../../../../lib/research/submission";
import { getDb } from "../../../../lib/db";

/**
 * T0044 (plan §5.2, §5.4, §10): submit an arXiv paper to the research library, and list the caller's library.
 * A submission answers at once (200 already processed, 202 queued); the job's steps run in this server process
 * (T0141, `local-runner.ts`).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const result = await getLibraryPage(getDb(), auth.userId, new URL(request.url).searchParams.get("cursor"));
    return researchJson(result.status, result.body);
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const body = await readWorkspaceJson(request, MAX_SUBMIT_BODY_BYTES);
    const db = getDb();
    const result = await submitPaper(db, auth.userId, body);
    const jobId = result.runJobId;
    if (jobId) startIngestionJob(jobId);
    return researchJson(result.status, result.body);
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}
