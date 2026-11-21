/**
 * Ingestion progress in the research workspace (T0053; plan §5.4, §10.2): the polling cadence and the words shown
 * for a job's status. Pure, so the cadence and labels are testable.
 */
import type { IngestionStatus, IngestionStep, PaperVersionSummary } from "../../lib/research/contracts.ts";

/** Plan §5.4: poll every 2 s, then every 5 s once 30 s have passed. */
export const FAST_POLL_MS = 2_000;
export const SLOW_POLL_MS = 5_000;
export const FAST_POLL_WINDOW_MS = 30_000;

/** The delay before the next status poll, `elapsedMs` after polling started. A failed poll waits the slow delay. */
export function pollDelayMs(elapsedMs: number, lastPollFailed = false): number {
  if (lastPollFailed) return SLOW_POLL_MS;
  return elapsedMs < FAST_POLL_WINDOW_MS ? FAST_POLL_MS : SLOW_POLL_MS;
}

/** A job that will not change again without a new submission. */
export function isJobFinished(status: Pick<IngestionStatus, "status">): boolean {
  return status.status === "succeeded" || status.status === "failed" || status.status === "dead";
}

/** Polling can stop: the paper is askable, or the job is finished. */
export function shouldStopPolling(status: IngestionStatus): boolean {
  return status.askable || isJobFinished(status);
}

const STEP_LABELS: Record<IngestionStep, string> = {
  resolve: "Looking up the paper on arXiv",
  download_pdf: "Downloading the PDF from arXiv",
  download_html: "Downloading the HTML version from arXiv",
  store: "Storing the PDF",
  build_pdf: "Reading the PDF's pages",
  build_html: "Reading the HTML version",
  align: "Matching the HTML to the PDF",
  chunk: "Splitting the paper into passages",
  embed: "Indexing passages for search",
  validate: "Checking the search index",
  publish: "Publishing the search index",
};

export function ingestionStepLabel(step: IngestionStep): string {
  return STEP_LABELS[step];
}

/** One line describing where the job is, for a polite live region. */
export function ingestionStatusText(status: IngestionStatus): string {
  if (status.status === "failed" || status.status === "dead") return status.error?.error ?? "This paper couldn't be processed.";
  if (status.askable) return "Ready for questions.";
  if (status.status === "succeeded") return "Processing finished.";
  const label = ingestionStepLabel(status.step);
  const { progress } = status;
  const total = progress.total ?? progress.chunks;
  let detail = "";
  if (status.step === "embed" && progress.embedded !== undefined && total !== undefined && total > 0) detail = `: ${Math.min(progress.embedded, total)} of ${total}`;
  else if (status.step === "build_pdf" && progress.pages !== undefined) detail = `: ${progress.pages} pages`;
  return `${status.status === "queued" ? "Waiting: " : ""}${label}${detail}…`;
}

/** 0–1 for a progress bar, or null when the job gives no count. */
export function ingestionFraction(status: IngestionStatus): number | null {
  if (status.askable || status.status === "succeeded") return 1;
  const total = status.progress.total ?? status.progress.chunks;
  if (status.step !== "embed" || status.progress.embedded === undefined || total === undefined || total === 0) return null;
  return Math.min(1, status.progress.embedded / total);
}

export type Readiness = Pick<PaperVersionSummary, "readable" | "askable">;

/** The readable/askable state in words (§10.2: the viewer may open while indexing; questions wait for the index). */
export function readinessText(readiness: Readiness): string {
  if (readiness.askable) return "Ready to read and ask about";
  if (readiness.readable) return "Readable; questions open when indexing finishes";
  return "Processing";
}

/** A library row's status in words. */
export function paperStatusText(paper: PaperVersionSummary): string {
  if (paper.status === "failed") return "Processing failed";
  if (paper.status === "unavailable") return "Unavailable on arXiv";
  return readinessText(paper);
}
