import { NextResponse } from "next/server";
import {
  MAX_SWEEP_JOBS, isConfiguredSecret, kickIngestionJob, listDueIngestionJobs, verifyCronAuthorization, type DueJob, type KickResult,
} from "../../../../../lib/ingestion/jobs";
import { createSupabaseAdminClient } from "../../../../../lib/supabase-admin";

/**
 * T0043 (plan §5.4): the daily Vercel Cron sweep (see vercel.json). It kicks every ingestion job that is due and
 * unleased or whose lease expired, so a job whose hand-off was lost still finishes within a day. Vercel Cron calls
 * it with `Authorization: Bearer <CRON_SECRET>`; without a configured secret it refuses every request.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const noStore = { "Cache-Control": "private, no-store" };
const reply = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status, headers: noStore });

export async function GET(request: Request): Promise<NextResponse> {
  const secret = process.env["CRON_SECRET"];
  if (!isConfiguredSecret(secret)) {
    return reply(503, { code: "CRON_NOT_CONFIGURED", error: "The ingestion sweep is not configured." });
  }
  if (!verifyCronAuthorization(request.headers.get("authorization"), secret)) {
    return reply(401, { code: "UNAUTHORIZED", error: "This request is not authorized." });
  }

  let due: DueJob[];
  try {
    due = await listDueIngestionJobs(createSupabaseAdminClient(), MAX_SWEEP_JOBS);
  } catch (error: unknown) {
    console.warn(JSON.stringify({ event: "ingestion_sweep_failed", error: error instanceof Error ? error.name : "unknown" }));
    return reply(503, { code: "DATABASE_UNAVAILABLE", error: "The ingestion sweep could not read jobs." });
  }

  const results = await Promise.all(due.map((job) => kickIngestionJob(job.jobId, { env: process.env })));
  const counts: Record<KickResult, number> = { kicked: 0, not_configured: 0, rejected: 0, unreachable: 0 };
  for (const result of results) counts[result] += 1;
  const summary = { due: due.length, staleLeases: due.filter((job) => job.staleLease).length, ...counts };
  console.warn(JSON.stringify({ event: "ingestion_sweep", ...summary }));
  return reply(200, summary);
}
