import { startIngestionJob } from "../../../../../lib/ingestion/local-runner";
import { RUNNABLE_STEPS } from "../../../../../lib/ingestion/steps";
import { requireApiUser } from "../../../../../lib/required-auth";
import { getIngestionStatus, researchErrorResponse, researchJson, shouldKickJob } from "../../../../../lib/research/submission";
import { getDb } from "../../../../../lib/db";

/**
 * T0044 (plan §5.4, §9.5, §10.1): an ingestion job's status, only for an account attached to it (404 otherwise).
 * A poll also starts a job that is due and unleased (T0141: in this process), so a crash resumes on the next poll.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const result = await getIngestionStatus(getDb(), auth.userId, (await context.params).id);
    const job = result.job;
    if (shouldKickJob(job, RUNNABLE_STEPS, Date.now())) {
      startIngestionJob(job.id);
    }
    return researchJson(result.status, result.body);
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}
