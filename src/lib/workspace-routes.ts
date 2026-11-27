export type WorkspaceView =
  | { name: "home" } | { name: "research" } | { name: "library" } | { name: "results" } | { name: "profile" }
  | { name: "paper"; paperId: string } | { name: "unit"; paperId: string; sectionId: string; part: "lesson" | "check" }
  | { name: "summary"; paperId: string };

/** Maps a /dashboard pathname (and query) to the workspace page it shows. Unknown paths fall back to home. */
export function workspaceView(pathname: string, search?: URLSearchParams): WorkspaceView {
  if (pathname === "/dashboard/papers") return { name: "library" };
  if (pathname === "/dashboard/results") return { name: "results" };
  if (pathname === "/dashboard/profile") return { name: "profile" };
  // T0053: the research workspace renders its own page; the learning workspace stays mounted but shows nothing.
  if (pathname === "/dashboard/research" || pathname.startsWith("/dashboard/research/")) return { name: "research" };
  const paper = pathname.match(/^\/dashboard\/papers\/([^/]+)$/);
  if (paper) return { name: "paper", paperId: decodeURIComponent(paper[1]) };
  const unit = pathname.match(/^\/dashboard\/papers\/([^/]+)\/units\/([^/]+)$/);
  if (unit) return { name: "unit", paperId: decodeURIComponent(unit[1]), sectionId: decodeURIComponent(unit[2]), part: search?.get("part") === "check" ? "check" : "lesson" };
  const summary = pathname.match(/^\/dashboard\/papers\/([^/]+)\/summary$/);
  if (summary) return { name: "summary", paperId: decodeURIComponent(summary[1]) };
  return { name: "home" };
}

export function paperHref(paperId: string) {
  return `/dashboard/papers/${encodeURIComponent(paperId)}`;
}

export function paperSummaryHref(paperId: string) {
  return `${paperHref(paperId)}/summary`;
}

/** A course unit (one lesson section). `part: "check"` opens its checkpoint; `question` focuses a reader question. */
export function unitHref(paperId: string, sectionId: string, options?: { part?: "check"; question?: string }) {
  const query = new URLSearchParams();
  if (options?.part) query.set("part", options.part);
  if (options?.question) query.set("question", options.question);
  const search = query.toString();
  return `${paperHref(paperId)}/units/${encodeURIComponent(sectionId)}${search ? `?${search}` : ""}`;
}
