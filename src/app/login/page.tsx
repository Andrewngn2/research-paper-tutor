import type { Metadata } from "next";
import Link from "next/link";
import AuthForm from "../../components/auth-form";
import AuthNav from "../../components/auth-nav";
import BrandLogo from "../../components/brand-logo";
import ResetPasswordForm from "../../components/reset-password-form";
import { safeDashboardReturnTo } from "../../lib/auth-return";
import { newsreader } from "../fonts/newsreader";
import { plexSans } from "../fonts/plex-sans";

export const metadata: Metadata = {
  title: "Log in | HUGRPT",
  description: "Log in or sign up with your email and password.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ confirmation?: string; next?: string; auth?: string; mode?: string; ready?: string; error?: string }> }) {
  const params = await searchParams;
  const confirmationFailed = params.confirmation === "failed";
  return (
    <div className={`auth-page ${newsreader.variable} ${plexSans.variable}`}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="site-header">
        <Link className="wordmark" href="/" aria-label="HUGRPT home">
          <BrandLogo variant="mark" decorative />
        </Link>
        <nav className="header-nav" aria-label="Main navigation">
          <Link href="/dashboard">Reading workspace</Link>
          <AuthNav />
        </nav>
      </header>
      <main id="main-content" className="auth-main" tabIndex={-1}>
        <section className="auth-story" aria-labelledby="auth-story-heading">
          <h2 id="auth-story-heading">Read the paper. Then explain it.</h2>
          <p className="auth-story-lede">Open an arXiv paper and go one section at a time: a short lesson, then questions you answer in your own words, checked against what the paper actually says.</p>
          {/* An illustration of one checkpoint question; the real one is interactive. */}
          <div className="auth-demo" aria-hidden="true">
            <p className="auth-demo-passage">Instead of reading the sequence one step at a time, the model <mark>compares every position with every other position at once</mark>, so distant words can inform each other directly.</p>
            <div className="auth-demo-dock">
              <p className="auth-demo-meta">Question 2 of 4 / conceptual</p>
              <p className="auth-demo-question">Why does comparing every position at once help with long sentences?</p>
              <p className="auth-demo-field">Write it the way you would explain it to a friend.</p>
              <p className="auth-demo-foot"><span>⌘ ↵ submits</span><span>Submit and grade</span></p>
            </div>
          </div>
        </section>
        <section className="auth-panel" aria-label="Account access">
          {params.mode === "reset"
            ? <ResetPasswordForm ready={params.ready === "1"} linkFailed={params.error === "link"} />
            : <AuthForm confirmationFailed={confirmationFailed} authUnavailable={params.auth === "unavailable"} returnTo={safeDashboardReturnTo(params.next)} />}
        </section>
      </main>
    </div>
  );
}
