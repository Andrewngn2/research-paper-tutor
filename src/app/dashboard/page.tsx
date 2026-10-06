import type { Metadata } from "next";
import Link from "next/link";
import PaperUpload from "../../components/paper-upload";

export const metadata: Metadata = {
  title: "Learning Dashboard | Research Paper Tutor",
  description: "Read a research paper with a section guide, answer questions, and review feedback.",
};

export default function Dashboard() {
  return (
    <div className="dashboard">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="site-header">
        <Link className="wordmark" href="/" aria-label="Research Paper Tutor home">
          <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <path d="M16 9c-4-4-9-4-12-3v18c4-1 8 0 12 3 4-3 8-4 12-3V6c-3-1-8-1-12 3Z" />
            <path d="M16 9v18M8 10c2 0 3 1 4 2M20 12c1-1 2-2 4-2" />
          </svg>
          <span>research<br /><strong>paper tutor</strong></span>
        </Link>
        <nav className="header-nav" aria-label="Main navigation">
          <Link className="nav-link" href="/">Back to home <span aria-hidden="true">↗</span></Link>
        </nav>
      </header>
      <main id="main-content" tabIndex={-1}>
        <section className="begin" aria-labelledby="dashboard-title">
          <div className="begin-glow" aria-hidden="true" />
          <div className="begin-content">
            <p>Every great idea starts with curiosity.</p>
            <h1 id="dashboard-title">Your next <span className="inline-equation" aria-hidden="true"><svg viewBox="0 0 80 40"><ellipse cx="40" cy="20" rx="32" ry="14" /><ellipse cx="40" cy="20" rx="23" ry="10" /><ellipse cx="40" cy="20" rx="13" ry="6" /><path d="M13 9 22 15 31 18 40 20" /><circle cx="22" cy="15" r="2" fill="currentColor" /></svg></span> idea<br />is waiting.</h1>
            <p className="begin-description">Bring a paper. Follow a thought. See where it takes you.</p>
            <PaperUpload />
            <p className="begin-description">Your selected paper and unfinished work stay in this tab. Leaving this page or reloading resets them; saved attempts remain available when you select the paper again.</p>
          </div>
        </section>
      </main>
    </div>
  );
}
