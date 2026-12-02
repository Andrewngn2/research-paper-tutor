/** T0086: which part of a unit a link opens: the lesson, its unit check, or the Paper test over it. */
export const UNIT_PARTS = ["lesson", "check", "test"] as const;
export type UnitPart = (typeof UNIT_PARTS)[number];

export type WorkspaceView =
  | { name: "home" } | { name: "research" } | { name: "library" } | { name: "results" } | { name: "profile" }
  /** `part` is null when the URL has no (or an unknown) `?part`: the unit then keeps whatever view was saved. */
  | { name: "paper"; paperId: string } | { name: "unit"; paperId: string; sectionId: string; part: UnitPart | null }
  | { name: "summary"; paperId: string };

/** The part that names a unit's lesson or checkpoint view in its URL (T0118, F133). */
export function partForView(view: "guide" | "questions"): UnitPart {
  return view === "guide" ? "lesson" : "check";
}

function unitPart(value: string | null | undefined): UnitPart | null {
  return UNIT_PARTS.find((part) => part === value) ?? null;
}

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
  if (unit) return { name: "unit", paperId: decodeURIComponent(unit[1]), sectionId: decodeURIComponent(unit[2]), part: unitPart(search?.get("part")) };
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

/**
 * A course unit (one lesson section). `part` opens its lesson, its checkpoint ("check") or the Paper test ("test");
 * without it the unit keeps its saved view. `question` focuses a reader question.
 */
export function unitHref(paperId: string, sectionId: string, options?: { part?: UnitPart; question?: string }) {
  const query = new URLSearchParams();
  if (options?.part) query.set("part", options.part);
  if (options?.question) query.set("question", options.question);
  const search = query.toString();
  return `${paperHref(paperId)}/units/${encodeURIComponent(sectionId)}${search ? `?${search}` : ""}`;
}
