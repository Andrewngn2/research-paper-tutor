import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import PaperUpload from "../../components/paper-upload";
import UsageMeter from "../../components/usage-meter";
import AuthNav from "../../components/auth-nav";
import { getAuthStatus } from "../../lib/required-auth";

export const dynamic = "force-dynamic";

/**
 * Every /dashboard page shares one workspace instance. Next.js keeps a layout mounted across its child pages, so
 * drafts, in-flight AI requests, and a selected PDF survive navigation; each page only names what to show.
 */
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const authStatus = await getAuthStatus();
  if (authStatus !== "authenticated") {
    redirect(authStatus === "unavailable" ? "/login?next=%2Fdashboard&auth=unavailable" : "/login?next=%2Fdashboard");
  }
  return (
    <div className="dashboard">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="dashboard-topbar">
        <Link className="wordmark" href="/dashboard" aria-label="Research Paper Tutor workspace">
          <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <path d="M16 9c-4-4-9-4-12-3v18c4-1 8 0 12 3 4-3 8-4 12-3V6c-3-1-8-1-12 3Z" />
            <path d="M16 9v18M8 10c2 0 3 1 4 2M20 12c1-1 2-2 4-2" />
          </svg>
          <span>research<br /><strong>paper tutor</strong></span>
        </Link>
        <nav className="dashboard-topbar-nav" aria-label="Account">
          <UsageMeter />
          <AuthNav variant="menu" />
        </nav>
      </header>
      <PaperUpload />
      {children}
    </div>
  );
}
