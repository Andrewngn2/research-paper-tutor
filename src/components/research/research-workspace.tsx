"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { mathToPlainText } from "../../lib/math-segments";
import type { ApiError, IngestionStatus, PaperPdfDelivery, PaperVersionDetail } from "../../lib/research/contracts";
import hx from "../harness/harness.module.css";
import { PanelToggle, SessionBar, SessionMenu, barStyles } from "../harness/session-bar";
import { SessionBody, type PanelTab } from "../harness/side-panel";
import { ToolRow } from "../harness/turns";
import { useWideContainer } from "../split-reader";
import IngestionProgress from "./ingestion-progress";
import { isJobFinished, readinessText, shouldStopPolling } from "./ingestion-view";
import PdfDocumentViewer, { type PdfDocumentViewerHandle, type ScrollToAnchorResult, type ViewerStatus } from "./pdf-document-viewer";
import type { JumpChip } from "./research-answer";
import MathText from "./math-text";
import ResearchChat from "./research-chat";
import { DOCUMENT_VISIBILITY, INGESTION_POLL_LIMIT_MS, isAbortError, pollUntil } from "./polling";
import { NETWORK_ERROR, ResearchRequestError, fetchIngestion, fetchPaper, fetchPdfDelivery, submitPaper } from "./research-api";
import styles from "./research-workspace.module.css";

type PanelName = "pdf" | "details";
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
 * `/dashboard/research/[pvId]` (T0053): a session about one paper, its thread beside the PDF. While the job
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
  // The passage opened last stays highlighted after its flash, so it can still be found after reading the answer.
  const [openedPassage, setOpenedPassage] = useState<readonly JumpChip["anchor"][]>([]);
  // A citation chosen while the PDF is closed waits here until the viewer has loaded.
  const waitingJump = useRef<JumpChip | null>(null);
  const [panelChoice, setPanelChoice] = useState<PanelName | null | undefined>(undefined);
  const panelId = useId();
  const layoutRef = useRef<HTMLDivElement>(null);
  // Side by side from 800px: with the app sidebar open, a 1280px laptop leaves about 914px here, and the 50/50 split
  // (each side at least 30%) still gives the chat and the PDF a readable width. Narrower, the PDF opens over the thread.
  const wide = useWideContainer(layoutRef, 800);
  const panel = panelChoice === undefined ? (wide ? "pdf" : null) : panelChoice;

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

  // The PDF's delivery (this app's stored-PDF route or arxiv.org), once it is stored.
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

  function place(chip: JumpChip, status: ViewerStatus) {
    const result = viewerRef.current?.scrollToAnchor(chip.anchor) ?? "not_ready";
    setOpenedPassage(result === "shown" ? [chip.anchor] : []);
    setJumpMessage(jumpFeedback(result, status));
  }

  function openPanel(name: PanelName | null) {
    // The PDF loads again when its tab reopens.
    if (name !== panel) setViewerStatus({ kind: "loading" });
    if (name !== "pdf") waitingJump.current = null;
    setPanelChoice(name);
  }

  function jump(chip: JumpChip) {
    if (panel === "pdf") { place(chip, viewerStatus); return; }
    setJumpMessage(null);
    openPanel("pdf");
    waitingJump.current = chip;
  }

  function onViewerStatus(status: ViewerStatus) {
    setViewerStatus(status);
    const chip = waitingJump.current;
    if (!chip || status.kind === "loading") return;
    waitingJump.current = null;
    place(chip, status);
  }

  if (detailState.status !== "ready") {
    const failed = detailState.status === "error" ? detailState : null;
    return (
      <main id="main-content" tabIndex={-1} className={styles.workspace}>
        <SessionBar parent={{ href: "/dashboard/research", label: "Research" }} title={<h1 className={barStyles.title}>{failed ? failed.notFound ? "Paper not found" : "Paper not opened" : "Opening…"}</h1>} />
        <div className={hx.scroller}><div className={hx.column}>
          {!failed && <div role="status"><ToolRow state="running" name="Open paper" result="Loading the paper…" /></div>}
          {failed && <div role="alert"><ToolRow state="failed" name="Open paper" result={failed.notFound ? "This paper isn’t in your research library." : failed.error.error}>
            <div className={hx.actions}>
              {!failed.notFound && <button type="button" className={hx.quiet} onClick={() => { setDetailState({ status: "loading" }); setDetailAttempt((count) => count + 1); }}>Try again</button>}
              <Link className={hx.quiet} href="/dashboard/research">Your research papers</Link>
            </div>
          </ToolRow></div>}
        </div></div>
      </main>
    );
  }

  const { detail: loaded } = detailState;
  const version = loaded.paperVersion;
  const jobFailed = ingestion !== null && (ingestion.status === "failed" || ingestion.status === "dead");
  const processingStopped = version.status === "pending" && !version.askable && !loaded.job && (ingestion === null || isJobFinished(ingestion));

  const versioned = `${version.arxivId}v${version.version}`;
  const absUrl = `https://arxiv.org/abs/${versioned}`;
  const title = mathToPlainText(version.title);

  const tabs: PanelTab<PanelName>[] = [
    { name: "pdf", label: "PDF", flush: true, content: <section className={styles.viewerPanel} aria-label="Paper PDF">
      {!readable && <div className={styles.placeholder}><p>The PDF appears here once it has been downloaded and stored.</p></div>}
      {readable && (delivery.status === "idle" || delivery.status === "loading") && <div className={styles.placeholder}><p role="status">Getting the PDF…</p></div>}
      {delivery.status === "error" && <div className={styles.placeholder} role="alert">
        <p>{delivery.message}</p>
        <button type="button" className={hx.quiet} onClick={reloadPdf}>Try again</button>
      </div>}
      {delivery.status === "ready" && <div className={styles.viewerFrame}>
        <PdfDocumentViewer
          highlights={openedPassage}
          ref={viewerRef}
          url={delivery.delivery.url}
          expectedSha256={delivery.delivery.sha256}
          label={title}
          onStatusChange={onViewerStatus}
        />
      </div>}
      {delivery.status === "ready" && viewerStatus.kind === "error" && delivery.delivery.delivery === "stored" && <p className={styles.attribution}>
        The stored PDF could not be loaded. <button type="button" className={hx.link} onClick={reloadPdf}>Try again</button>
      </p>}
      {delivery.status === "ready" && <Attribution delivery={delivery.delivery} />}
    </section> },
    { name: "details", label: "Details", content: <div className={styles.details}>
      <h2><MathText text={version.title} /></h2>
      {loaded.authors.length > 0 && <p>{loaded.authors.join(", ")}</p>}
      <p><a href={absUrl} target="_blank" rel="noopener noreferrer">arXiv:{versioned}</a></p>
    </div> },
  ];

  const intro = <div className={styles.intro}>
    <ToolRow state="done" name="Open paper" arg={`arXiv:${versioned}`} result={readinessText({ readable, askable })} />
    {loaded.newerVersionAvailable && loaded.latestKnownVersion !== null && <p className={styles.aside}>A newer version (v{loaded.latestKnownVersion}) exists on arXiv. This session and its answers stay on v{version.version}.</p>}
    {version.status === "unavailable" && <ToolRow state="failed" name="Import paper" result="This version is unavailable on arXiv (for example, withdrawn), so it can’t be read or asked about." />}
    {version.status === "failed" && !jobFailed && <ToolRow state="failed" name="Import paper" result="This version couldn’t be processed, so it can’t be asked about." />}
    {ingestion && !askable && !jobFailed && <IngestionProgress status={ingestion} />}
    {jobId && !ingestion && <div role="status"><ToolRow state="running" name="Import paper" result="Checking how far it has got…" /></div>}
    {pollTrouble && !pollStopped && <p className={styles.aside}>The processing status couldn’t be checked. Still trying…</p>}
    {pollStopped && <div role="status"><ToolRow state="stopped" name="Check progress" result="Still importing. This page stopped checking after 15 minutes.">
      <button type="button" className={hx.quiet} onClick={() => setPollRound((round) => round + 1)}>Check again</button>
    </ToolRow></div>}
    {(jobFailed || processingStopped) && <div role="alert"><ToolRow state="failed" name="Import paper" result={jobFailed ? ingestion?.error?.error : "Processing for this paper isn’t running."}>
      {version.status === "pending" && <button type="button" className={hx.quiet} disabled={resubmitting} onClick={() => void resubmit()}>{resubmitting ? "Restarting…" : "Try processing again"}</button>}
      {resubmitError && <p className={styles.aside}>{resubmitError}</p>}
    </ToolRow></div>}
    {viewerStatus.kind === "hash_mismatch" && <div role="alert"><ToolRow state="failed" name="Match PDF" result="The PDF that loaded is not the copy this paper was processed from (arXiv may have regenerated it). Answers still quote the processed version, but citations can’t be placed on this file." /></div>}
  </div>;

  return (
    <main id="main-content" tabIndex={-1} className={styles.workspace}>
      <SessionBar parent={{ href: "/dashboard/research", label: "Research" }} title={<h1 className={barStyles.title} title={title}>{title}</h1>}>
        <span className={barStyles.saved}>{askable ? "ready" : readable ? "indexing" : "importing"}</span>
        <PanelToggle open={panel !== null} controls={panelId} onToggle={() => openPanel(panel === null ? "pdf" : null)} />
        <SessionMenu label="Paper menu">
          <button type="button" className={barStyles.item} data-menu-item="" onClick={() => openPanel("details")}>Paper details</button>
          <a className={barStyles.item} data-menu-item="" href={absUrl} target="_blank" rel="noopener noreferrer">Open on arXiv</a>
          <Link className={barStyles.item} data-menu-item="" href="/dashboard/research">All research papers</Link>
        </SessionMenu>
      </SessionBar>
      <p className={hx.visuallyHidden} role="status" aria-live="polite">{jumpMessage ?? ""}</p>
      {jumpMessage && <p className={styles.jumpMessage}>{jumpMessage} <button type="button" className={hx.link} onClick={() => setJumpMessage(null)}>Dismiss</button></p>}
      <div ref={layoutRef} className={styles.layout}>
        <SessionBody id={panelId} wide={wide} tabs={tabs} active={panel} onSelect={openPanel} onClose={() => openPanel(null)} storageKey="rpt.researchSplitWidth">
          <ResearchChat paperVersionId={paperVersionId} initialConversationId={initialConversationId} askable={askable} readable={readable} onJump={jump} intro={intro} />
        </SessionBody>
      </div>
    </main>
  );
}
