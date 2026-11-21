import type { Metadata } from "next";
import Link from "next/link";
import BrandLogo from "../components/brand-logo";

export const metadata: Metadata = {
  title: "Page not found | HUGRPT",
  robots: { index: false, follow: false },
};

/**
 * Shown for any address that doesn't exist: a mistyped or old link, a deleted paper, or a page that is switched off.
 * It says what may have happened and offers the two places people usually want next.
 */
export default function NotFound() {
  return (
    <div className="status-page">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="site-header">
        <Link className="wordmark" href="/" aria-label="HUGRPT home"><BrandLogo variant="mark" decorative /></Link>
      </header>
      <main id="main-content" tabIndex={-1} className="status-main">
        <p className="status-code" aria-hidden="true">404</p>
        <h1>This page doesn’t exist</h1>
        <p className="status-lede">The link may be old or mistyped, or it pointed to a paper that has been deleted. Your saved papers are still in your library.</p>
        <div className="status-actions">
          <Link className="button button--light" href="/dashboard">Go to your papers</Link>
          <Link className="status-link" href="/">HUGRPT home</Link>
        </div>
      </main>
    </div>
  );
}
