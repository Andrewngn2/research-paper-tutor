/**
 * The ingestion pipeline's shipped step handlers (plan §5.4). The runner claims only steps listed here, so a job at a
 * step without a handler waits (unclaimed, using no attempt) until the ticket that implements that step ships.
 *
 * T0044: `resolve`. T0045: `download_pdf`, `download_html` and `store`. T0046: `build_pdf`, which hands on to `chunk`
 * (Phase 1 skips `build_html` and `align`). T0047: `chunk`. T0048: `embed`, `validate` and `publish`, which ends the
 * job (succeeded) with the paper askable.
 */
import { IngestionStepSchema, type IngestionStep } from "../research/contracts.ts";
import type { StepHandlers } from "./jobs.ts";
import { createBuildPdfStep } from "./build-pdf.ts";
import { createChunkStep } from "./chunk.ts";
import { createEmbedStep } from "./embed.ts";
import { createPublishStep, createValidateStep } from "./publish.ts";
import { createResolveStep } from "./resolve.ts";
import { createDownloadHtmlStep, createDownloadPdfStep, createStoreStep } from "./sources.ts";

export const INGESTION_STEP_HANDLERS: StepHandlers = Object.freeze({
  resolve: createResolveStep(),
  download_pdf: createDownloadPdfStep(),
  download_html: createDownloadHtmlStep(),
  store: createStoreStep(),
  build_pdf: createBuildPdfStep(),
  chunk: createChunkStep(),
  embed: createEmbedStep(),
  validate: createValidateStep(),
  publish: createPublishStep(),
});

/** The steps the shipped registry can run; a status poll kicks only jobs at one of these (§5.4 point 3). */
export const RUNNABLE_STEPS: ReadonlySet<IngestionStep> = new Set(IngestionStepSchema.options.filter((step) => INGESTION_STEP_HANDLERS[step] !== undefined));
