import type { Metadata } from "next";
import Link from "next/link";
import AuthForm from "../../components/auth-form";
import AuthNav from "../../components/auth-nav";
import ResetPasswordForm from "../../components/reset-password-form";
import { safeDashboardReturnTo } from "../../lib/auth-return";

export const metadata: Metadata = {
  title: "Log in | Research Paper Tutor",
  description: "Log in or sign up with your email and password.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ confirmation?: string; next?: string; auth?: string; mode?: string; ready?: string; error?: string }> }) {
  const params = await searchParams;
  const confirmationFailed = params.confirmation === "failed";
  return (
    <div className="auth-page">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="site-header">
        <Link className="wordmark" href="/" aria-label="Research Paper Tutor home">
          <svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M16 9c-4-4-9-4-12-3v18c4-1 8 0 12 3 4-3 8-4 12-3V6c-3-1-8-1-12 3Z" /><path d="M16 9v18M8 10c2 0 3 1 4 2M20 12c1-1 2-2 4-2" /></svg>
          <span>research<br /><strong>paper tutor</strong></span>
        </Link>
        <nav className="header-nav" aria-label="Main navigation">
          <Link href="/dashboard">Reading workspace</Link>
          <AuthNav />
        </nav>
      </header>
      <main id="main-content" className="auth-main" tabIndex={-1}>
        <section className="auth-story" aria-label="About the reading workspace">
          <p className="auth-story-index">01 / Make sense of the paper</p>
          <div className="auth-story-copy">
            <p className="auth-story-symbol" aria-hidden="true">∑</p>
            <h2>Ideas are better<br />when they connect.</h2>
            <p>Read the original paper. Follow each section. Put your understanding into words.</p>
          </div>
          <p className="auth-story-foot">Research Paper Tutor <span aria-hidden="true">↗</span></p>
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
