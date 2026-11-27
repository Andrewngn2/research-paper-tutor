"use client";

import Link from "next/link";
import { useEffect } from "react";
import BrandLogo from "../components/brand-logo";

/**
 * Shown when a page crashes while rendering. "Try again" re-renders the page without a full reload; the reference
 * (Next.js's error digest) matches the server log entry, so a report can be traced. Nothing about the error itself is
 * shown, since its message can contain internals.
 */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // Until error reporting is set up, the browser console is the only place this is recorded on the client.
    console.error(error);
  }, [error]);

  return (
    <div className="status-page">
      {/* React places this in the document head; error boundaries can't export metadata. */}
      <title>Something went wrong | HUGRPT</title>
      <header className="site-header">
        <Link className="wordmark" href="/" aria-label="HUGRPT home"><BrandLogo variant="mark" decorative /></Link>
      </header>
      <main id="main-content" tabIndex={-1} className="status-main">
        <h1>Something went wrong on this page</h1>
        <p className="status-lede">Work already saved to your account is safe. Changes that hadn’t saved yet are kept in this browser and come back when you reopen the paper.</p>
        <div className="status-actions">
          <button type="button" className="button button--light" onClick={reset}>Try again</button>
          <Link className="status-link" href="/dashboard">Go to your papers</Link>
        </div>
        {error.digest && <p className="status-ref">If it keeps happening, send feedback with this reference: <code>{error.digest}</code></p>}
      </main>
    </div>
  );
}
