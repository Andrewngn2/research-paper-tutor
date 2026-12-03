/**
 * Ingestion progress in the research workspace (T0053, T0133; plan §5.4, §10.2): the polling cadence and the words shown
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

/**
 * The pipeline as a reader sees it (T0133): five stages, each one or more job steps. Weights are each step's rough
 * share of a run's wall time, so the bar moves at a steady pace: reading pages and indexing passages dominate, and
 * indexing is the one step that reports a count (`embedded` of `total`). The weights sum to 1. `build_html` and
 * `align` are skipped today (T0046), so they weigh nothing.
 */
export type IngestionStage = { label: string; steps: readonly IngestionStep[] };

export const INGESTION_STAGES: readonly IngestionStage[] = [
  { label: "Find", steps: ["resolve"] },
  { label: "Download", steps: ["download_pdf", "download_html", "store"] },
  { label: "Read", steps: ["build_pdf", "build_html", "align"] },
  { label: "Split", steps: ["chunk"] },
  { label: "Index", steps: ["embed", "validate", "publish"] },
];

const STEP_WEIGHTS: Record<IngestionStep, number> = {
  resolve: 0.05, download_pdf: 0.08, download_html: 0.04, store: 0.03,
  build_pdf: 0.2, build_html: 0, align: 0,
  chunk: 0.1,
  embed: 0.4, validate: 0.05, publish: 0.05,
};

const STEP_ORDER: readonly IngestionStep[] = INGESTION_STAGES.flatMap((stage) => stage.steps);

/**
 * How quickly the bar eases through a step that reports no count: the time constant of its approach. Most steps never
 * report one while they run (embed records its count only when a run ends), so without this the bar would sit still
 * through the longest step. The ease never passes {@link MAX_EASED} of the step, so the bar only reaches a step's end
 * when the job does.
 */
const STEP_EASE_MS: Record<IngestionStep, number> = {
  resolve: 2_000, download_pdf: 3_000, download_html: 3_000, store: 2_000,
  build_pdf: 8_000, build_html: 4_000, align: 4_000,
  chunk: 4_000,
  embed: 25_000, validate: 3_000, publish: 3_000,
};
export const MAX_EASED = 0.9;

/** The current step's own 0–1 completion: its reported count, or the eased estimate when that is further along. */
function withinStepFraction(status: IngestionStatus, msInStep: number): number {
  const eased = status.status === "queued" ? 0 : MAX_EASED * (1 - Math.exp(-Math.max(0, msInStep) / STEP_EASE_MS[status.step]));
  if (status.step !== "embed") return eased;
  const total = status.progress.total ?? status.progress.chunks;
  if (status.progress.embedded === undefined || total === undefined || total === 0) return eased;
  return Math.max(eased, Math.min(1, status.progress.embedded / total));
}

export type IngestionProgressView = {
  /** 0–1 across the whole pipeline. */
  fraction: number;
  /** 0-based index into {@link INGESTION_STAGES} of the stage running now; the stage count once finished. */
  stageIndex: number;
};

/**
 * Where the job is across the whole pipeline, for the progress bar and the stage list. `msInStep` is how long the
 * workspace has seen the job at its current step; it eases the bar through steps that report no count.
 */
export function ingestionProgress(status: IngestionStatus, msInStep = 0): IngestionProgressView {
  if (status.askable || status.status === "succeeded") return { fraction: 1, stageIndex: INGESTION_STAGES.length };
  const position = STEP_ORDER.indexOf(status.step);
  let done = 0;
  for (const step of STEP_ORDER.slice(0, position)) done += STEP_WEIGHTS[step];
  const fraction = Math.min(1, done + STEP_WEIGHTS[status.step] * withinStepFraction(status, msInStep));
  const stageIndex = INGESTION_STAGES.findIndex((stage) => stage.steps.includes(status.step));
  return { fraction, stageIndex };
}

/** Elapsed time as m:ss (or h:mm:ss past an hour), for the timer beside the bar. Negative input reads as 0:00. */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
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
