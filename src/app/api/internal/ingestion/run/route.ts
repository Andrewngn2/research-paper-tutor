import { after, NextResponse } from "next/server";
import {
  INGESTION_SIGNATURE_HEADER, isConfiguredSecret, kickIngestionJob, parseRunRequest, runSteps, verifyIngestionRunSignature,
} from "../../../../../lib/ingestion/jobs";
import { INGESTION_STEP_HANDLERS } from "../../../../../lib/ingestion/steps";
import { createSupabaseAdminClient } from "../../../../../lib/supabase-admin";

/**
 * T0043 (plan §5.4): continues an ingestion job in a fresh invocation. Called by the job runner's own hand-off and
 * by the daily sweep, never by a browser. The caller proves it holds `INGESTION_HMAC_SECRET` by signing the job ID;
 * the route answers 202 at once and runs the steps after the response with `after()`.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The Hobby plan's Fluid compute maximum; work scheduled with after() counts toward it.
export const maxDuration = 300;
const DURATION_MS = 300_000;

const noStore = { "Cache-Control": "private, no-store" };
const reply = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status, headers: noStore });

export async function POST(request: Request): Promise<NextResponse> {
  const startedAt = Date.now();
  const secret = process.env["INGESTION_HMAC_SECRET"];
  if (!isConfiguredSecret(secret)) {
    return reply(503, { code: "INGESTION_NOT_CONFIGURED", error: "Ingestion runs are not configured." });
  }

  const jobId = parseRunRequest(await request.text());
  if (!jobId || !verifyIngestionRunSignature(jobId, request.headers.get(INGESTION_SIGNATURE_HEADER), secret)) {
    return reply(401, { code: "INVALID_SIGNATURE", error: "This request is not authorized." });
  }

  after(async () => {
    try {
      const result = await runSteps(createSupabaseAdminClient(), jobId, INGESTION_STEP_HANDLERS, { deadline: startedAt + DURATION_MS });
      const kick = result.outcome === "handoff" ? await kickIngestionJob(jobId, { env: process.env }) : null;
      console.warn(JSON.stringify({
        event: "ingestion_run", jobId, outcome: result.outcome, stepsCompleted: result.stepsCompleted, kick, durationMs: Date.now() - startedAt,
      }));
    } catch (error: unknown) {
      // The lease expires on its own, so the next poll or sweep retries the step.
      console.warn(JSON.stringify({ event: "ingestion_run_failed", jobId, error: error instanceof Error ? error.name : "unknown" }));
    }
  });
  return reply(202, { accepted: true });
}
