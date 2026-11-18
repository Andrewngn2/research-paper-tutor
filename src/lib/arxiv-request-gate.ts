import "server-only";
import { createSupabaseAdminClient } from "./supabase-admin";
import { createArxivRequestGate, type RequestGate } from "./ingestion/arxiv-fetch";

/** The global arXiv request gate on a fresh service-role client per request (the gate itself is in arxiv-fetch.ts). */
export const withArxivRequestLease: RequestGate = async (operation, signal) => createArxivRequestGate(createSupabaseAdminClient())(operation, signal);
