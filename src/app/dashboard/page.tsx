import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import PaperUpload from "../../components/paper-upload";
import AuthNav from "../../components/auth-nav";
import { getAuthStatus } from "../../lib/required-auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Learning Dashboard | Research Paper Tutor",
  description: "Read a research paper with a section guide, answer questions, and review feedback.",
};

export default async function Dashboard() {
  const authStatus = await getAuthStatus();
  if (authStatus !== "authenticated") {
    redirect(authStatus === "unavailable" ? "/login?next=%2Fdashboard&auth=unavailable" : "/login?next=%2Fdashboard");
  }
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
          <AuthNav />
        </nav>
      </header>
      <main id="main-content" className="dashboard-main" tabIndex={-1}>
        <div className="dashboard-intro">
          <p className="dashboard-eyebrow">Your reading workspace</p>
          <h1 id="dashboard-title">Read the paper. Follow the idea.</h1>
          <p>Keep the original pages, your guide, questions, and progress in one place.</p>
        </div>
        <PaperUpload />
      </main>
    </div>
  );
}
