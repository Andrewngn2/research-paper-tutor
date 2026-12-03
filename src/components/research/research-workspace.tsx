"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { mathToPlainText } from "../../lib/math-segments";
import type { ApiError, IngestionStatus, PaperPdfDelivery, PaperVersionDetail } from "../../lib/research/contracts";
import { SplitReader, useWideContainer } from "../split-reader";
import { ingestionFraction, ingestionStatusText, isJobFinished, readinessText, shouldStopPolling } from "./ingestion-view";
import PdfDocumentViewer, { type PdfDocumentViewerHandle, type ScrollToAnchorResult, type ViewerStatus } from "./pdf-document-viewer";
import type { JumpChip } from "./research-answer";
import MathText from "./math-text";
import ResearchChat from "./research-chat";
import { DOCUMENT_VISIBILITY, INGESTION_POLL_LIMIT_MS, isAbortError, pollUntil } from "./polling";
import { NETWORK_ERROR, ResearchRequestError, fetchIngestion, fetchPaper, fetchPdfDelivery, submitPaper } from "./research-api";
import styles from "./research-workspace.module.css";

type DetailState = { status: "loading" } | { status: "error"; error: ApiError; notFound: boolean } | { status: "ready"; detail: PaperVersionDetail };
type DeliveryState = { status: "idle" } | { status: "loading" } | { status: "error"; message: string } | { status: "ready"; delivery: PaperPdfDelivery };

const LICENSE_NAMES: Record<PaperPdfDelivery["license"]["kind"], string> = {
  "cc-by": "CC BY", "cc-by-sa": "CC BY-SA", "cc-by-nc": "CC BY-NC", "cc-by-nc-sa": "CC BY-NC-SA", "cc-by-nc-nd": "CC BY-NC-ND", cc0: "CC0",
  arxiv: "arXiv license", other: "Other license", unknown: "No license stated",
};

function apiErrorOf(error: unknown): ApiError {
  return error instanceof ResearchRequestError ? error.apiError : NETWORK_ERROR;
}

function jumpFeedback(result: ScrollToAnchorResult, viewer: ViewerStatus): string | null {
  switch (result) {
    case "shown": return null;
    case "other_file": return "This citation was made against a different copy of the PDF, so it isn't placed on this one.";
    case "page_missing": return "That page isn't in this PDF.";
    case "not_ready":
      if (viewer.kind === "hash_mismatch") return "The loaded PDF isn't the processed version, so citations can't be placed on it.";
      if (viewer.kind === "error") return "The PDF didn't load, so the citation can't be shown. Reload the PDF and try again.";
      return "The PDF is still loading. Try the citation again in a moment.";
  }
}

function Attribution({ delivery }: { delivery: PaperPdfDelivery }) {
  const { attribution, license } = delivery;
  const versioned = `${attribution.arxivId}v${attribution.version}`;
  const licenseName = license.name ?? LICENSE_NAMES[license.kind];
  return (
    <p className={styles.attribution}>
      “<MathText text={attribution.title} />”{attribution.authors.length > 0 ? ` by ${attribution.authors.join(", ")}` : ""}, <a href={attribution.absUrl} target="_blank" rel="noopener noreferrer">arXiv:{versioned}</a>.
      {" "}License: {license.url ? <a href={license.url} target="_blank" rel="noopener noreferrer">{licenseName}</a> : licenseName}.
      {" "}{delivery.delivery === "stored" ? "Shown from this app's stored copy, which the license allows." : "Loaded directly from arxiv.org."}
    </p>
  );
}

/**
 * `/dashboard/research/[pvId]` (T0053): the paper's PDF beside the chat, in the shared `SplitReader`. While the job
 * runs, its status is polled (plan §5.4 cadence): the PDF opens once `readable`, and questions once `askable`
 * (§10.2). A verified citation chip scrolls the viewer to its anchor and flashes it (R5).
 */
export default function ResearchWorkspace({ paperVersionId, initialConversationId = null }: { paperVersionId: string; initialConversationId?: string | null }) {
  const [detailState, setDetailState] = useState<DetailState>({ status: "loading" });
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [ingestion, setIngestion] = useState<IngestionStatus | null>(null);
  const [pollTrouble, setPollTrouble] = useState(false);
  // T0131: polling stops after INGESTION_POLL_LIMIT_MS; "Check again" starts a new round.
  const [pollStopped, setPollStopped] = useState(false);
  const [pollRound, setPollRound] = useState(0);
  const [delivery, setDelivery] = useState<DeliveryState>({ status: "idle" });
  const [deliveryAttempt, setDeliveryAttempt] = useState(0);
  const [viewerStatus, setViewerStatus] = useState<ViewerStatus>({ kind: "loading" });
  const [jumpMessage, setJumpMessage] = useState<string | null>(null);
  const [resubmitting, setResubmitting] = useState(false);
  const [resubmitError, setResubmitError] = useState<string | null>(null);
  const viewerRef = useRef<PdfDocumentViewerHandle>(null);
  const viewerPanelRef = useRef<HTMLElement>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  // Side by side from 800px: with the app sidebar open, a 1280px laptop leaves about 914px here, and the 50/50 split
  // (each side at least 30%) still gives the chat and the PDF a readable width. Narrower windows stack.
  const wide = useWideContainer(layoutRef, 800);

  const detail = detailState.status === "ready" ? detailState.detail : null;
  const paper = detail?.paperVersion ?? null;
  const readable = Boolean(paper?.readable || ingestion?.readable);
  const askable = Boolean(paper?.askable || ingestion?.askable);
  const jobId = detail && !detail.paperVersion.askable ? detail.job?.id ?? null : null;

  // Paper metadata, status and the caller's active job.
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const loaded = await fetchPaper(paperVersionId, controller.signal);
        setDetailState({ status: "ready", detail: loaded });
      } catch (loadError: unknown) {
        if (isAbortError(loadError)) return;
        setDetailState((current) => (current.status === "ready" ? current : { status: "error", error: apiErrorOf(loadError), notFound: loadError instanceof ResearchRequestError && loadError.status === 404 }));
      }
    })();
    return () => controller.abort();
  }, [paperVersionId, detailAttempt]);

  // Poll the job every 2 s, then every 5 s after 30 s (plan §5.4), until askable or finished. A hidden tab makes no
  // polls, and polling stops after 15 minutes until the learner checks again (T0131).
  useEffect(() => {
    if (!jobId) return;
    const controller = new AbortController();
    setPollStopped(false);
    void (async () => {
      try {
        const status = await pollUntil({
          poll: (signal) => fetchIngestion(jobId, signal),
          isDone: shouldStopPolling,
          onValue: (value) => {
            setPollTrouble(false);
            setIngestion(value);
          },
          retryOnError: (pollError) => !(pollError instanceof ResearchRequestError && pollError.status === 404),
          onError: () => setPollTrouble(true),
          signal: controller.signal,
          immediate: true,
          limitMs: INGESTION_POLL_LIMIT_MS,
          visibility: DOCUMENT_VISIBILITY,
        });
        if (status === null) {
          setPollStopped(true);
          return;
        }
        // Re-read the paper so its summary (and job) reflect the final state.
        if (status.askable || status.status === "succeeded") setDetailAttempt((count) => count + 1);
      } catch (pollError: unknown) {
        if (isAbortError(pollError)) return;
        // The job is no longer the caller's (404): the paper's detail names the current one.
        setDetailAttempt((count) => count + 1);
      }
    })();
    return () => controller.abort();
  }, [jobId, pollRound]);

  // The PDF's delivery (stored signed URL or arxiv.org), once it is stored.
  useEffect(() => {
    if (!readable) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const loaded = await fetchPdfDelivery(paperVersionId, controller.signal);
        setDelivery({ status: "ready", delivery: loaded });
      } catch (loadError: unknown) {
        if (!isAbortError(loadError)) setDelivery({ status: "error", message: apiErrorOf(loadError).error });
      }
    })();
    return () => controller.abort();
  }, [paperVersionId, readable, deliveryAttempt]);

  function reloadPdf() {
    setDelivery({ status: "loading" });
    setViewerStatus({ kind: "loading" });
    setDeliveryAttempt((count) => count + 1);
  }

  async function resubmit() {
    if (!paper) return;
    setResubmitting(true);
    setResubmitError(null);
    try {
      await submitPaper(`${paper.arxivId}v${paper.version}`);
      setIngestion(null);
      setDetailAttempt((count) => count + 1);
    } catch (submitError: unknown) {
      setResubmitError(apiErrorOf(submitError).error);
    } finally {
      setResubmitting(false);
    }
  }

  function jump(chip: JumpChip) {
    if (!wide) viewerPanelRef.current?.scrollIntoView({ block: "start" });
    const result = viewerRef.current?.scrollToAnchor(chip.anchor) ?? "not_ready";
    setJumpMessage(jumpFeedback(result, viewerStatus));
  }

  if (detailState.status === "loading") {
    return <main id="main-content" tabIndex={-1} className={styles.page}><p className={styles.working} role="status">Opening the paper…</p></main>;
  }
  if (detailState.status === "error") {
    return (
      <main id="main-content" tabIndex={-1} className={styles.page}>
        <div className={styles.narrow}>
          <h1 className={styles.title}>{detailState.notFound ? "Paper not found" : "The paper couldn't be opened"}</h1>
          <p className={styles.error} role="alert">{detailState.notFound ? "This paper isn't in your research library." : detailState.error.error}</p>
          {!detailState.notFound && <button type="button" className={styles.secondary} onClick={() => { setDetailState({ status: "loading" }); setDetailAttempt((count) => count + 1); }}>Try again</button>}
          <p><Link className={styles.textButton} href="/dashboard/research">Back to your research papers</Link></p>
        </div>
      </main>
    );
  }

  const { detail: loaded } = detailState;
  const version = loaded.paperVersion;
  const jobFailed = ingestion !== null && (ingestion.status === "failed" || ingestion.status === "dead");
  const processingStopped = version.status === "pending" && !version.askable && !loaded.job && (ingestion === null || isJobFinished(ingestion));
  const fraction = ingestion ? ingestionFraction(ingestion) : null;

  const viewerPanel = (
    <section ref={viewerPanelRef} className={styles.viewerPanel} data-pdf={delivery.status === "ready" ? "ready" : undefined} aria-label="Paper PDF">
      <p className={styles.paneTab}><span>{version.arxivId}v{version.version}.pdf</span></p>
      {!readable && <div className={styles.placeholder}><p>The PDF appears here once it has been downloaded and stored.</p></div>}
      {readable && (delivery.status === "idle" || delivery.status === "loading") && <div className={styles.placeholder}><p className={styles.working} role="status">Getting the PDF…</p></div>}
      {delivery.status === "error" && <div className={styles.error} role="alert">
        <p>{delivery.message}</p>
        <button type="button" className={styles.secondary} onClick={reloadPdf}>Try again</button>
      </div>}
      {delivery.status === "ready" && <div className={styles.viewerFrame}>
        <PdfDocumentViewer
          ref={viewerRef}
          url={delivery.delivery.url}
          expectedSha256={delivery.delivery.sha256}
          label={mathToPlainText(version.title)}
          onStatusChange={setViewerStatus}
        />
      </div>}
      {delivery.status === "ready" && <Attribution delivery={delivery.delivery} />}
      {delivery.status === "ready" && viewerStatus.kind === "error" && delivery.delivery.delivery === "stored" && <p className={styles.hint}>
        The PDF link expires after a few minutes. <button type="button" className={styles.textButton} onClick={reloadPdf}>Get a fresh link</button>
      </p>}
    </section>
  );

  const chat = <ResearchChat paperVersionId={paperVersionId} initialConversationId={initialConversationId} askable={askable} readable={readable} onJump={jump} />;

  return (
    <main id="main-content" tabIndex={-1} className={styles.page} data-view="harness">
      <header className={styles.paperHeader}>
        <div className={styles.statusLine}>
          <nav className={styles.breadcrumb} aria-label="Breadcrumb"><Link href="/dashboard/research">Research</Link><span aria-hidden="true">/</span></nav>
          <h1 className={styles.title} title={mathToPlainText(version.title)}>{mathToPlainText(version.title)}</h1>
          <p className={styles.meta}>
            <span className={styles.readiness} data-askable={askable || undefined}>{readinessText({ readable, askable })}</span>
            <a href={`https://arxiv.org/abs/${version.arxivId}v${version.version}`} target="_blank" rel="noopener noreferrer">arXiv:{version.arxivId}v{version.version}</a>
            {loaded.authors.length > 0 && <span className={styles.authors}>{loaded.authors.join(", ")}</span>}
          </p>
        </div>
        {loaded.newerVersionAvailable && loaded.latestKnownVersion !== null && <p className={styles.notice}>A newer version (v{loaded.latestKnownVersion}) exists on arXiv. This page and its answers stay on v{version.version}.</p>}
        {version.status === "unavailable" && <p className={styles.warning}>This version is unavailable on arXiv (for example, withdrawn), so it can&apos;t be read or asked about.</p>}
        {version.status === "failed" && !jobFailed && <p className={styles.error}>This version couldn&apos;t be processed, so it can&apos;t be asked about.</p>}
        {ingestion && !askable && !jobFailed && <div>
          <p className={styles.working} role="status" aria-live="polite">{ingestionStatusText(ingestion)}</p>
          {fraction !== null && <div className={styles.progress} role="progressbar" aria-label="Indexing progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}><span style={{ width: `${fraction * 100}%` }} /></div>}
        </div>}
        {jobId && !ingestion && <p className={styles.working} role="status">Checking processing status…</p>}
        {pollTrouble && !pollStopped && <p className={styles.warning}>The processing status couldn&apos;t be checked. Still trying…</p>}
        {pollStopped && <div className={styles.notice} role="status">
          <p>Still importing. This page stopped checking after 15 minutes.</p>
          <button type="button" className={styles.secondary} onClick={() => setPollRound((round) => round + 1)}>Check again</button>
        </div>}
        {(jobFailed || processingStopped) && <div className={styles.error} role="alert">
          <p>{jobFailed ? ingestion?.error?.error : "Processing for this paper isn't running."}</p>
          {version.status === "pending" && <button type="button" className={styles.secondary} disabled={resubmitting} onClick={() => void resubmit()}>{resubmitting ? "Restarting…" : "Try processing again"}</button>}
          {resubmitError && <p>{resubmitError}</p>}
        </div>}
        {viewerStatus.kind === "hash_mismatch" && <p className={styles.warning} role="alert">
          The PDF that loaded is not the copy this paper was processed from (arXiv may have regenerated it). Answers still quote the processed version, but citations can&apos;t be placed on this file.
        </p>}
      </header>
      <p className={styles.visuallyHidden} role="status" aria-live="polite">{jumpMessage ?? ""}</p>
      {jumpMessage && <p className={styles.warning}>{jumpMessage} <button type="button" className={styles.textButton} onClick={() => setJumpMessage(null)}>Dismiss</button></p>}
      <div ref={layoutRef} className={styles.split} data-layout={wide ? "wide" : "stacked"}>
        {/* The conversation sits in the middle, beside the sidebar; the PDF is on the right. */}
        <SplitReader pane={wide ? viewerPanel : null} paneSide="end" storageKey="rpt.researchSplitWidth" dividerLabel="Resize the chat and PDF panels">
          {wide ? chat : <>{chat}{viewerPanel}</>}
        </SplitReader>
      </div>
    </main>
  );
}
