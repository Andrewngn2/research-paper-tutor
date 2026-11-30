"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { lessonLinkTarget } from "../lib/paper-threads";
import type { WorkspaceProgress } from "../lib/paper-workspaces";
import { buildSectionOutline, selectNavigableSectionId, type OutlineSourceSection } from "../lib/section-outline";
import { paperHref, unitHref, type UnitPart } from "../lib/workspace-routes";

type LessonFocus = { paperId: string; sectionId: string; questionId: string };

/**
 * Applies a lesson link once that paper is open and idle: the old `/dashboard/papers/{id}?section=&question=` form, or
 * a unit route's `?question=` (the section comes from the path). It selects the section the way the outline does,
 * reveals the lesson area, then replaces the URL with the unit route without the question so a reload doesn't
 * re-apply it. On the paper route a section that is unknown, skipped or merged (or a link with only `?question=`)
 * resolves the way the outline would and opens that unit, so an old link never lands on the course page.
 * Returns the reader question to open on while its section stays selected.
 */
export function useLessonLink({ paper, pathSectionId, part, progress, selectedSectionId, ready, selectSection, reveal }: {
  /** The open paper, only when it is the one the URL names. */
  paper: { id: string; sections: readonly OutlineSourceSection[] } | null;
  /** The unit route's section, or null on the paper route (where `?section=` names it). */
  pathSectionId: string | null;
  /** The unit route's `?part`, kept on the corrected URL; null on the paper route or without one. */
  part: UnitPart | null;
  progress: WorkspaceProgress;
  selectedSectionId: string;
  /** True when a section could be chosen in the outline right now. */
  ready: boolean;
  selectSection: (sectionId: string) => void;
  /** Brings the lesson area into view (UI state only) when the link names a section. */
  reveal: () => void;
}): string | null {
  const router = useRouter();
  const params = useSearchParams();
  const linked = params.has("section") || params.has("question");
  const linkKey = paper && linked ? JSON.stringify([paper.id, pathSectionId, params.get("section"), params.get("question")]) : null;
  // The link already applied; cleared once the query is gone, so following the same link again works.
  const applied = useRef<string | null>(null);
  const [focus, setFocus] = useState<LessonFocus | null>(null);
  if (focus && (focus.paperId !== paper?.id || focus.sectionId !== selectedSectionId)) setFocus(null);

  const apply = useEffectEvent((key: string) => {
    if (!paper || !ready || applied.current === key) return;
    applied.current = key;
    const target = lessonLinkTarget(pathSectionId, params, paper.sections, progress);
    if (target && target.sectionId !== selectedSectionId) selectSection(target.sectionId);
    if (target) reveal();
    setFocus(target?.questionId ? { paperId: paper.id, sectionId: target.sectionId, questionId: target.questionId } : null);
    const sectionId = target?.sectionId ?? pathSectionId ?? selectNavigableSectionId(buildSectionOutline(paper.sections, progress.outline), params.get("section"));
    router.replace(sectionId ? unitHref(paper.id, sectionId, part ? { part } : undefined) : paperHref(paper.id));
  });
  useEffect(() => {
    if (linkKey) apply(linkKey);
    else applied.current = null;
  }, [linkKey, ready]);

  return focus?.questionId ?? null;
}
