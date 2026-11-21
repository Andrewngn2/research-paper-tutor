import { after } from "next/server";
import { kickIngestionJob } from "../../../../../lib/ingestion/jobs";
import { RUNNABLE_STEPS } from "../../../../../lib/ingestion/steps";
import { requireApiUser } from "../../../../../lib/required-auth";
import { getIngestionStatus, researchErrorResponse, researchJson, shouldKickJob } from "../../../../../lib/research/submission";
import { createSupabaseAdminClient } from "../../../../../lib/supabase-admin";

/**
 * T0044 (plan §5.4, §9.5, §10.1): an ingestion job's status, only for an account attached to it (404 otherwise).
 * A poll also kicks a job that is due and unleased, so a crash or a lost hand-off resumes on the next poll.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await requireApiUser();
  if ("response" in auth) return auth.response;
  try {
    const result = await getIngestionStatus(createSupabaseAdminClient(), auth.userId, (await context.params).id);
    const job = result.job;
    if (shouldKickJob(job, RUNNABLE_STEPS, Date.now())) {
      after(async () => {
        const kick = await kickIngestionJob(job.id, { env: process.env });
        console.warn(JSON.stringify({ event: "ingestion_status_kick", jobId: job.id, kick }));
      });
    }
    return researchJson(result.status, result.body);
  } catch (error: unknown) {
    return researchErrorResponse(error);
  }
}
