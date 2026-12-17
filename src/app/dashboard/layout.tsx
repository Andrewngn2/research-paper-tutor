import type { Metadata } from "next";
import { Newsreader } from "next/font/google";
import type { ReactNode } from "react";
import PaperUpload from "../../components/paper-upload";
import { geistMono } from "../fonts/geist-mono";
import { PROJECT_ISSUES_URL } from "../../lib/project-links";
import { isResearchWorkspaceEnabled } from "../../lib/research/workspace-flag";

export const dynamic = "force-dynamic";

/** The workspace is private, so it is never indexed. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Newsreader with its italic, which only the workspace sets, preloaded only on /dashboard pages. The landing page and
 * guide pages load upright Newsreader (src/app/fonts/newsreader.ts). Next.js names a Google font after its family and content-hashes its files, so this
 * is the same family and the upright file is shared, not downloaded twice. */
const serif = Newsreader({ subsets: ["latin"], variable: "--font-serif", display: "swap", style: ["normal", "italic"] });

/**
 * Every /dashboard page shares one workspace instance. Next.js keeps a layout mounted across its child pages, so
 * drafts, in-flight AI requests, and a selected PDF survive navigation; each page only names what to show.
 */
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const faces = `${serif.variable} ${geistMono.variable}`;
  // A local install has no sign-in (T0140): the workspace always opens. Feedback goes to the project's GitHub issues.
  const feedbackUrl = PROJECT_ISSUES_URL;
  const researchEnabled = isResearchWorkspaceEnabled(process.env);
  // T0142: the Gemini key is the one required setting; without it the home view explains how to add one.
  const aiSetupNeeded = !process.env.GEMINI_API_KEY?.trim();
  return (
    <div className={`dashboard ${faces}`}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      {/* The sidebar holds navigation, the AI allowance and the account menu, so there is no separate top bar. */}
      <PaperUpload feedbackUrl={feedbackUrl} researchEnabled={researchEnabled} aiSetupNeeded={aiSetupNeeded} />
      {children}
    </div>
  );
}
