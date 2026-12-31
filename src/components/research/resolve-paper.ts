import type { IngestionStatus } from "../../lib/research/contracts";
import { isJobFinished } from "./ingestion-view";
import { DOCUMENT_VISIBILITY, INGESTION_POLL_LIMIT_MS, pollUntil } from "./polling";
import { ResearchRequestError, fetchIngestion, submitPaper } from "./research-api";

export type ResolvedPaper = { paperVersionId: string } | { error: string };

/**
 * Submits an arXiv paper to the research workspace and waits until arXiv names its version. The paper page shows the
 * rest of the progress. Throws a request or abort error; a paper that can't be found resolves to its message.
 */
export async function resolveResearchPaper(value: string, signal: AbortSignal, onStatus: (status: IngestionStatus) => void): Promise<ResolvedPaper> {
  const submission = await submitPaper(value, signal);
  if (submission.paperVersion) return { paperVersionId: submission.paperVersion.id };
  const job = submission.job;
  if (!job) throw new ResearchRequestError(200, { code: "UNEXPECTED_RESPONSE", error: "The server did not return a job for this paper." });
  const status = await pollUntil({
    poll: (pollSignal) => fetchIngestion(job.id, pollSignal),
    isDone: (current) => current.paperVersionId !== null || isJobFinished(current),
    onValue: onStatus,
    retryOnError: (pollError) => !(pollError instanceof ResearchRequestError && pollError.status === 404),
    signal,
    // T0131: no polls from a hidden tab, and a time limit instead of polling forever.
    limitMs: INGESTION_POLL_LIMIT_MS,
    visibility: DOCUMENT_VISIBILITY,
  });
  if (status?.paperVersionId) return { paperVersionId: status.paperVersionId };
  if (status === null) return { error: "arXiv is taking longer than usual to answer. Try again in a few minutes; the request is kept." };
  return { error: status.error?.error ?? "This paper couldn't be found on arXiv." };
}
