"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { mathToPlainText } from "../../lib/math-segments";
import type { IngestionStatus, LibraryPageResponse } from "../../lib/research/contracts";
import Composer from "../harness/composer";
import hx from "../harness/harness.module.css";
import { ToolRow } from "../harness/turns";
import IngestionProgress from "./ingestion-progress";
import { researchPaperHref } from "../../lib/paper-threads";
import { paperStatusText } from "./ingestion-view";
import { isAbortError } from "./polling";
import { NETWORK_ERROR, ResearchRequestError, fetchLibrary } from "./research-api";
import { resolveResearchPaper } from "./resolve-paper";
import styles from "./research-workspace.module.css";

type LibraryItem = LibraryPageResponse["items"][number];
type LibraryState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: LibraryItem[]; nextCursor: string | null; loadingMore: boolean };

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
      const resolved = await resolveResearchPaper(value, controller.signal, setResolving);
      if ("error" in resolved) setError(resolved.error);
      else router.push(researchPaperHref(resolved.paperVersionId));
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
    <main id="main-content" tabIndex={-1} className={styles.home}>
      <section className={styles.prompt}>
        <h1>What do you want to ask a paper?</h1>
        {error && <p id={errorId} className={hx.dockAlert} role="alert">{error}</p>}
        <Composer
          id={`${id}-input`}
          label="arXiv link or identifier"
          inputMode="url"
          maxLength={500}
          value={input}
          onChange={(value) => { setInput(value); setError(null); }}
          onSubmit={() => void submit()}
          placeholder="Paste an arXiv link or ID, such as 1706.03762"
          sendLabel="Add paper"
          busy={submitting}
          onStop={stopWaiting}
          readOnly={submitting}
          canSend={input.trim().length > 0}
          invalid={error !== null}
          describedBy={error ? `${errorId} ${id}-hint` : `${id}-hint`}
        />
        <p id={`${id}-hint`} className={hx.dockNote}>Every answer cites the exact passage it comes from, and says so when the paper doesn’t cover something. A new paper takes a few minutes to index.</p>
        {submitting && <IngestionProgress status={resolving} />}
      </section>

      <section aria-labelledby={`${id}-library`}>
        <h2 id={`${id}-library`} className={styles.listTitle}>Research sessions</h2>
        {library.status === "loading" && <div role="status"><ToolRow state="running" name="List papers" result="Loading your papers…" /></div>}
        {library.status === "error" && <div role="alert"><ToolRow state="failed" name="List papers" result={library.message}>
          <button type="button" className={hx.quiet} onClick={() => { setLibrary({ status: "loading" }); setLibraryAttempt((count) => count + 1); }}>Try again</button>
        </ToolRow></div>}
        {library.status === "ready" && library.items.length === 0 && <p className={styles.aside}>No papers yet. Add one above.</p>}
        {library.status === "ready" && library.items.length > 0 && <ul className={styles.library}>
          {library.items.map((item) => (
            <li key={item.paperVersion.id}>
              <Link href={researchPaperHref(item.paperVersion.id)}>
                <span className={styles.libraryTitle}>{mathToPlainText(item.paperVersion.title)}</span>
                <span className={styles.libraryMeta}>arXiv:{item.paperVersion.arxivId}v{item.paperVersion.version}</span>
                <span className={styles.libraryStatus} data-state={badgeState(item)}>{paperStatusText(item.paperVersion)}</span>
              </Link>
            </li>
          ))}
        </ul>}
        {library.status === "ready" && library.nextCursor && <button type="button" className={hx.link} disabled={library.loadingMore} onClick={() => void loadMore()}>{library.loadingMore ? "Loading…" : "Show more papers"}</button>}
      </section>
    </main>
  );
}
