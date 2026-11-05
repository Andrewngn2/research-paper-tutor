import "server-only";
import { setTimeout as delay } from "node:timers/promises";
import { createSupabaseAdminClient } from "./supabase-admin";
import { ArxivError, type RequestGate } from "./arxiv-ingestion";

export const withArxivRequestLease: RequestGate = async (operation, signal) => {
  const client = createSupabaseAdminClient();
  const token = crypto.randomUUID();
  const deadline = Date.now() + 12_000;
  while (true) {
    signal.throwIfAborted();
    const { data, error } = await client.rpc("acquire_arxiv_request", { p_token: token }).abortSignal(AbortSignal.any([signal, AbortSignal.timeout(5000)]));
    if (error) throw new ArxivError("GATE_UNAVAILABLE", "arXiv retrieval is temporarily unavailable. Try again later or upload a PDF.", 503);
    if (data === true) break;
    if (Date.now() >= deadline) throw new ArxivError("GATE_BUSY", "arXiv retrieval is busy or cooling down. Please try again later.", 429);
    await delay(500, undefined, { signal });
  }
  let pause = 3000;
  try { signal.throwIfAborted(); return await operation(); }
  catch (error) { if (error instanceof ArxivError) pause = Math.max(pause, error.retryAfterMs); throw error; }
  finally {
    // Cleanup deliberately uses its own deadline after user cancellation.
    const { error } = await client.rpc("release_arxiv_request", { p_token: token, p_pause_ms: pause }).abortSignal(AbortSignal.timeout(5000));
    if (error) console.warn(JSON.stringify({ event: "arxiv_lease_release_failed" }));
  }
};
