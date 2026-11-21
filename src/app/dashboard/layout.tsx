import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import PaperUpload from "../../components/paper-upload";
import UsageMeter from "../../components/usage-meter";
import AuthNav from "../../components/auth-nav";
import BrandLogo from "../../components/brand-logo";
import BetaInviteOnly from "../../components/beta-invite-only";
import { betaFeedbackUrl } from "../../lib/beta-access";
import { getAuthStatus } from "../../lib/required-auth";
import { isResearchWorkspaceEnabled } from "../../lib/research/workspace-flag";

export const dynamic = "force-dynamic";

/** The workspace is private to each signed-in account, so search engines should not index it. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Every /dashboard page shares one workspace instance. Next.js keeps a layout mounted across its child pages, so
 * drafts, in-flight AI requests, and a selected PDF survive navigation; each page only names what to show.
 */
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const authStatus = await getAuthStatus();
  if (authStatus === "not_invited") return <BetaInviteOnly />;
  if (authStatus !== "authenticated") {
    redirect(authStatus === "unavailable" ? "/login?next=%2Fdashboard&auth=unavailable" : "/login?next=%2Fdashboard");
  }
  const feedbackUrl = betaFeedbackUrl(process.env.BETA_FEEDBACK_URL);
  const researchEnabled = isResearchWorkspaceEnabled(process.env);
  return (
    <div className="dashboard">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="dashboard-topbar">
        <Link className="wordmark" href="/dashboard" aria-label="HUGRPT workspace">
          <BrandLogo variant="mark" decorative />
        </Link>
        <nav className="dashboard-topbar-nav" aria-label="Account">
          {researchEnabled && <Link className="dashboard-topbar-link" href="/dashboard/research">Research</Link>}
          {feedbackUrl && <a className="beta-feedback-link" href={feedbackUrl} target="_blank" rel="noopener noreferrer">Send feedback</a>}
          <UsageMeter />
          <AuthNav variant="menu" />
        </nav>
      </header>
      <PaperUpload />
      {children}
    </div>
  );
}
