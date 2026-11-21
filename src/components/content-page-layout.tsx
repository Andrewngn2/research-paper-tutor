import Link from "next/link";
import type { ReactNode } from "react";
import AuthNav from "./auth-nav";
import BrandLogo from "./brand-logo";
import GuideLinks from "./guide-links";
import { ACCESS_NOTE, CONTENT_PAGES, buildArticleStructuredData, type ContentPage } from "../lib/site";

interface ContentPageLayoutProps {
  page: ContentPage;
  /** One or two sentences under the heading that answer the page's question up front. */
  lede: ReactNode;
  children: ReactNode;
}

/** A public article page: site header, the article, a short call to action, related reading and the footer. */
export default function ContentPageLayout({ page, lede, children }: ContentPageLayoutProps) {
  const structuredData = JSON.stringify(buildArticleStructuredData(page)).replace(/</g, "\\u003c");
  const related = CONTENT_PAGES.filter((candidate) => candidate.path !== page.path);
  return (
    <div className="content-site">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="site-header">
        <Link className="wordmark" href="/" aria-label="HUGRPT home">
          <BrandLogo variant="mark" decorative />
        </Link>
        <nav className="header-nav" aria-label="Main navigation">
          <Link href="/how-it-works">How it works</Link>
          <AuthNav />
        </nav>
      </header>

      <main id="main-content" tabIndex={-1}>
        <article className="content-page">
          <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: structuredData }} />
          <h1>{page.headline}</h1>
          <p className="content-lede">{lede}</p>
          {children}

          <aside className="content-cta" aria-labelledby="content-cta-title">
            <h2 id="content-cta-title">Read your next paper with HUGRPT</h2>
            <p>
              HUGRPT walks you through a paper one section at a time, with a short guide, questions drawn from the text,
              and feedback on your answers. {ACCESS_NOTE}
            </p>
            <Link className="button button--light" href="/dashboard">Start with an arXiv paper</Link>
          </aside>

          <nav className="content-related" aria-labelledby="content-related-title">
            <h2 id="content-related-title">Keep reading</h2>
            <ul>
              {related.map((candidate) => (
                <li key={candidate.path}><Link href={candidate.path}>{candidate.linkLabel}</Link></li>
              ))}
            </ul>
          </nav>
        </article>
      </main>

      <footer className="site-footer section-shell">
        <Link className="wordmark" href="/" aria-label="HUGRPT home"><BrandLogo decorative /></Link>
        <GuideLinks />
      </footer>
    </div>
  );
}
