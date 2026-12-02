import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Newsreader } from "next/font/google";
import type { ReactNode } from "react";
import PaperUpload from "../../components/paper-upload";
import BetaInviteOnly from "../../components/beta-invite-only";
import { plexMono } from "../fonts/plex-mono";
import { plexSans } from "../fonts/plex-sans";
import { betaFeedbackUrl } from "../../lib/beta-access";
import { getAuthStatus } from "../../lib/required-auth";
import { isResearchWorkspaceEnabled } from "../../lib/research/workspace-flag";

export const dynamic = "force-dynamic";

/** The workspace is private to each signed-in account, so search engines should not index it. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Newsreader with its italic, which only the workspace sets, preloaded only on /dashboard pages. The landing page and
 * /login load upright Newsreader (src/app/fonts/newsreader.ts). Next.js names a Google font after its family and content-hashes its files, so this
 * is the same family and the upright file is shared, not downloaded twice. */
const serif = Newsreader({ subsets: ["latin"], variable: "--font-serif", display: "swap", style: ["normal", "italic"] });

/**
 * Every /dashboard page shares one workspace instance. Next.js keeps a layout mounted across its child pages, so
 * drafts, in-flight AI requests, and a selected PDF survive navigation; each page only names what to show.
 */
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const authStatus = await getAuthStatus();
  const faces = `${serif.variable} ${plexSans.variable} ${plexMono.variable}`;
  if (authStatus === "not_invited") return <div className={faces} style={{ display: "contents" }}><BetaInviteOnly /></div>;
  if (authStatus !== "authenticated") {
    redirect(authStatus === "unavailable" ? "/login?next=%2Fdashboard&auth=unavailable" : "/login?next=%2Fdashboard");
  }
  const feedbackUrl = betaFeedbackUrl(process.env.BETA_FEEDBACK_URL);
  const researchEnabled = isResearchWorkspaceEnabled(process.env);
  return (
    <div className={`dashboard ${faces}`}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      {/* The sidebar holds navigation, the AI allowance and the account menu, so there is no separate top bar. */}
      <PaperUpload feedbackUrl={feedbackUrl} researchEnabled={researchEnabled} />
      {children}
    </div>
  );
}
