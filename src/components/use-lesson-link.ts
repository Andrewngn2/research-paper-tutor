"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { lessonLinkTarget } from "../lib/paper-threads";
import type { WorkspaceProgress } from "../lib/paper-workspaces";
import type { OutlineSourceSection } from "../lib/section-outline";
import { paperHref } from "./paper-library-sidebar";

type LessonFocus = { paperId: string; sectionId: string; questionId: string };

/**
 * Applies a `/dashboard/papers/{id}?section=&question=` link once that paper is open and idle: it selects the section
 * the way the outline does, reveals the lesson area, then drops the query so a reload doesn't re-apply it. An unknown
 * section changes nothing.
 * Returns the reader question to open on while its section stays selected.
 */
export function useLessonLink({ paper, progress, selectedSectionId, ready, selectSection, reveal }: {
  /** The open paper, only when it is the one the URL names. */
  paper: { id: string; sections: readonly OutlineSourceSection[] } | null;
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
  const linkKey = paper && linked ? JSON.stringify([paper.id, params.get("section"), params.get("question")]) : null;
  // The link already applied; cleared once the query is gone, so following the same link again works.
  const applied = useRef<string | null>(null);
  const [focus, setFocus] = useState<LessonFocus | null>(null);
  if (focus && (focus.paperId !== paper?.id || focus.sectionId !== selectedSectionId)) setFocus(null);

  const apply = useEffectEvent((key: string) => {
    if (!paper || !ready || applied.current === key) return;
    applied.current = key;
    const target = lessonLinkTarget(params, paper.sections, progress);
    if (target && target.sectionId !== selectedSectionId) selectSection(target.sectionId);
    if (target) reveal();
    setFocus(target?.questionId ? { paperId: paper.id, sectionId: target.sectionId, questionId: target.questionId } : null);
    router.replace(paperHref(paper.id));
  });
  useEffect(() => {
    if (linkKey) apply(linkKey);
    else applied.current = null;
  }, [linkKey, ready]);

  return focus?.questionId ?? null;
}
