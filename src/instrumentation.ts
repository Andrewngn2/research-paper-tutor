/**
 * Runs once when the Next.js server starts (T0141). On the Node.js runtime it starts the ingestion scheduler, which
 * resumes jobs a previous run left unfinished and then sweeps for due jobs every 10 minutes.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startIngestionScheduler } = await import("./lib/ingestion/local-runner");
  startIngestionScheduler();
}
