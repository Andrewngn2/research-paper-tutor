import type { Metadata } from "next";
import Link from "next/link";
import AuthForm from "../../components/auth-form";
import AuthNav from "../../components/auth-nav";
import BrandLogo from "../../components/brand-logo";
import ResetPasswordForm from "../../components/reset-password-form";
import { safeDashboardReturnTo } from "../../lib/auth-return";

export const metadata: Metadata = {
  title: "Log in | HUGRPT",
  description: "Log in or sign up with your email and password.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ confirmation?: string; next?: string; auth?: string; mode?: string; ready?: string; error?: string }> }) {
  const params = await searchParams;
  const confirmationFailed = params.confirmation === "failed";
  return (
    <div className="auth-page">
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
        <section className="auth-story" aria-label="About the reading workspace">
          <p className="auth-story-index">01 / Make sense of the paper</p>
          <div className="auth-story-copy">
            <h2>Ideas are better<br />when they connect.</h2>
            <p>Read the original paper. Follow each section. Put your understanding into words.</p>
          </div>
          <p className="auth-story-foot">HUGRPT <span aria-hidden="true">↗</span></p>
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
