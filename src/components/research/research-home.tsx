"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { mathToPlainText } from "../../lib/math-segments";
import type { IngestionStatus, LibraryPageResponse } from "../../lib/research/contracts";
import { ingestionStatusText, isJobFinished, paperStatusText } from "./ingestion-view";
import { DOCUMENT_VISIBILITY, INGESTION_POLL_LIMIT_MS, isAbortError, pollUntil } from "./polling";
import { NETWORK_ERROR, ResearchRequestError, fetchIngestion, fetchLibrary, submitPaper } from "./research-api";
import styles from "./research-workspace.module.css";

type LibraryItem = LibraryPageResponse["items"][number];
type LibraryState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: LibraryItem[]; nextCursor: string | null; loadingMore: boolean };

export function researchPaperHref(paperVersionId: string): string {
  return `/dashboard/research/${encodeURIComponent(paperVersionId)}`;
}

function messageOf(error: unknown): string {
  return error instanceof ResearchRequestError ? error.message : NETWORK_ERROR.error;
}

function badgeState(item: LibraryItem): string {
  const paper = item.paperVersion;
  if (paper.status === "failed" || paper.status === "unavailable") return "failed";
  return paper.askable ? "askable" : paper.readable ? "readable" : "processing";
}

/**
 * `/dashboard/research` (T0053): submit an arXiv paper and list the research library. A submission that is already
 * resolved opens the paper at once; otherwise the job is polled (plan §5.4 cadence) until arXiv names the version,
 * and the paper page takes over the progress from there.
 */
export default function ResearchHome() {
  const router = useRouter();
  const id = useId();
  const [input, setInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resolving, setResolving] = useState<IngestionStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [library, setLibrary] = useState<LibraryState>({ status: "loading" });
  const [libraryAttempt, setLibraryAttempt] = useState(0);
  const submitController = useRef<AbortController | null>(null);

  useEffect(() => () => submitController.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const page = await fetchLibrary(null, controller.signal);
        setLibrary({ status: "ready", items: page.items, nextCursor: page.nextCursor, loadingMore: false });
      } catch (loadError: unknown) {
        if (!isAbortError(loadError)) setLibrary({ status: "error", message: messageOf(loadError) });
      }
    })();
    return () => controller.abort();
  }, [libraryAttempt]);

  async function loadMore() {
    if (library.status !== "ready" || !library.nextCursor || library.loadingMore) return;
    const { items, nextCursor } = library;
    setLibrary({ ...library, loadingMore: true });
    try {
      const page = await fetchLibrary(nextCursor);
      const known = new Set(items.map((item) => item.paperVersion.id));
      setLibrary({ status: "ready", items: [...items, ...page.items.filter((item) => !known.has(item.paperVersion.id))], nextCursor: page.nextCursor, loadingMore: false });
    } catch (loadError: unknown) {
      setLibrary({ status: "ready", items, nextCursor, loadingMore: false });
      setError(messageOf(loadError));
    }
  }

  async function submit() {
    const value = input.trim();
    if (!value) {
      setError("Paste an arXiv link or identifier, for example 1706.03762.");
      return;
    }
    submitController.current?.abort();
    const controller = new AbortController();
    submitController.current = controller;
    setSubmitting(true);
    setResolving(null);
    setError(null);
    try {
      const submission = await submitPaper(value, controller.signal);
      if (submission.paperVersion) {
        router.push(researchPaperHref(submission.paperVersion.id));
        return;
      }
      const job = submission.job;
      if (!job) throw new ResearchRequestError(200, { code: "UNEXPECTED_RESPONSE", error: "The server did not return a job for this paper." });
      // Poll until arXiv names the version; the paper page shows the rest of the progress.
      const status = await pollUntil({
        poll: (signal) => fetchIngestion(job.id, signal),
        isDone: (value) => value.paperVersionId !== null || isJobFinished(value),
        onValue: setResolving,
        retryOnError: (pollError) => !(pollError instanceof ResearchRequestError && pollError.status === 404),
        signal: controller.signal,
        // T0131: no polls from a hidden tab, and a time limit instead of polling forever.
        limitMs: INGESTION_POLL_LIMIT_MS,
        visibility: DOCUMENT_VISIBILITY,
      });
      if (status?.paperVersionId) router.push(researchPaperHref(status.paperVersionId));
      else if (status === null) setError("arXiv is taking longer than usual to answer. Try again in a few minutes; the request is kept.");
      else setError(status.error?.error ?? "This paper couldn't be found on arXiv.");
    } catch (submitError: unknown) {
      if (!isAbortError(submitError)) setError(messageOf(submitError));
    } finally {
      if (submitController.current === controller) {
        submitController.current = null;
        setSubmitting(false);
      }
    }
  }

  function stopWaiting() {
    submitController.current?.abort();
    submitController.current = null;
    setSubmitting(false);
    setResolving(null);
  }

  const errorId = `${id}-error`;
  return (
    <main id="main-content" tabIndex={-1} className={styles.page}>
      <div className={styles.narrow}>
        <h1 className={styles.title}>Which paper do you want to question?</h1>
        <p className={styles.lede}>Add an arXiv paper, read the original PDF, and ask the tutor anything. Every answer cites the exact passage it comes from, and says so when the paper doesn&apos;t cover something.</p>

        <section className={styles.homeSection} aria-labelledby={`${id}-submit`}>
          <h2 id={`${id}-submit`} className={styles.visuallyHidden}>Add a paper</h2>
          <form noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <label className={styles.visuallyHidden} htmlFor={`${id}-input`}>arXiv link or identifier</label>
            <div className={styles.submitRow}>
              <input
                id={`${id}-input`}
                className={styles.input}
                type="text"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={500}
                value={input}
                placeholder="https://arxiv.org/abs/1706.03762"
                disabled={submitting}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : `${id}-hint`}
                onChange={(event) => { setInput(event.currentTarget.value); setError(null); }}
              />
              <button className={styles.primary} type="submit" disabled={submitting}>{submitting ? "Adding…" : "Add paper"}</button>
            </div>
            <p id={`${id}-hint`} className={styles.hint}>An abs, pdf or html link from arxiv.org, or an ID such as 2401.12345 or 2401.12345v2. Processing a new paper can take a few minutes; you can read it before questions open.</p>
            {error && <p id={errorId} className={styles.error} role="alert">{error}</p>}
          </form>
          {submitting && <div>
            <p className={styles.working} role="status" aria-live="polite">{resolving ? ingestionStatusText(resolving) : "Sending the paper request…"}</p>
            {resolving && <button type="button" className={styles.secondary} onClick={stopWaiting}>Stop waiting</button>}
          </div>}
        </section>

        <section className={styles.homeSection} aria-labelledby={`${id}-library`}>
          <h2 id={`${id}-library`} className={styles.sectionTitle}>Your research papers</h2>
          {library.status === "loading" && <p className={styles.working} role="status">Loading your papers…</p>}
          {library.status === "error" && <div className={styles.error} role="alert">
            <p>{library.message}</p>
            <button type="button" className={styles.secondary} onClick={() => { setLibrary({ status: "loading" }); setLibraryAttempt((count) => count + 1); }}>Try again</button>
          </div>}
          {library.status === "ready" && library.items.length === 0 && <p className={styles.empty}>No papers yet. Add one above.</p>}
          {library.status === "ready" && library.items.length > 0 && <ul className={styles.library}>
            {library.items.map((item) => (
              <li key={item.paperVersion.id} className={styles.libraryItem}>
                <Link className={styles.libraryLink} href={researchPaperHref(item.paperVersion.id)}>
                  <span className={styles.libraryTitle}>{mathToPlainText(item.paperVersion.title)}</span>
                  <span className={styles.badge} data-state={badgeState(item)}>{paperStatusText(item.paperVersion)}</span>
                  <span className={styles.libraryMeta}>arXiv {item.paperVersion.arxivId}v{item.paperVersion.version}</span>
                </Link>
              </li>
            ))}
          </ul>}
          {library.status === "ready" && library.nextCursor && <p>
            <button type="button" className={styles.textButton} disabled={library.loadingMore} onClick={() => void loadMore()}>{library.loadingMore ? "Loading…" : "Show more papers"}</button>
          </p>}
        </section>
      </div>
    </main>
  );
}
