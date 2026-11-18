import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { isResearchWorkspaceEnabled } from "../../../lib/research/workspace-flag";

export const dynamic = "force-dynamic";

/**
 * T0053: the research workspace exists only while the server sets `RESEARCH_WORKSPACE_ENABLED=true`; otherwise every
 * /dashboard/research page is a 404. Sign-in is enforced by the dashboard layout above this one.
 */
export default function ResearchLayout({ children }: { children: ReactNode }) {
  if (!isResearchWorkspaceEnabled(process.env)) notFound();
  return children;
}
