import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import PaperUpload from "../../components/paper-upload";
import UsageMeter from "../../components/usage-meter";
import AuthNav from "../../components/auth-nav";
import BrandLogo from "../../components/brand-logo";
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
        <Link className="wordmark" href="/dashboard" aria-label="HUGRPT workspace">
          <BrandLogo variant="mark" decorative />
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
