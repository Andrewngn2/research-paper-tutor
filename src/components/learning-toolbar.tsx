"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import styles from "./learning-toolbar.module.css";

type Mode = "guide" | "questions";
type Props = {
  sections: { id: string; title: string }[];
  sectionIndex: number;
  onSelectSection: (sectionId: string) => void;
  disabled: boolean;
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  originalOpen: boolean;
  originalId: string;
  onToggleOriginal: () => void;
  /** The side-by-side passage pane; the toggle appears only when both are given. */
  passageOpen?: boolean;
  onTogglePassage?: () => void;
  /** Id of the passage pane, for aria-controls while it is open. */
  passageId?: string;
  /** Opens the section outline, where sections can be skipped, included, merged and unmerged. */
  onOpenOutline: () => void;
  /** Opens the four-part paper synthesis; `synthesisLabel` says whether it is locked, unlocked or started. */
  onOpenSynthesis?: () => void;
  synthesisLabel?: string;
  /** Opens the "Before you read" orientation for the paper. */
  onOpenOrientation: () => void;
  /** Saved versions and regeneration controls, kept out of the way in the ⋯ menu. */
  menu: ReactNode;
};

/** The single navigation bar for a paper: where you are, what you're doing, and where the extras live. */
export default function LearningToolbar({ sections, sectionIndex, onSelectSection, disabled, mode, onModeChange, originalOpen, originalId, onToggleOriginal, passageOpen, onTogglePassage, passageId, onOpenOutline, onOpenSynthesis, synthesisLabel, onOpenOrientation, menu }: Props) {
  const id = useId();
  const menuRef = useRef<HTMLDetailsElement>(null);
  const current = sections[sectionIndex];
  const previous = sectionIndex > 0 ? sections[sectionIndex - 1] : null;
  const next = sectionIndex >= 0 && sectionIndex < sections.length - 1 ? sections[sectionIndex + 1] : null;

  useEffect(() => {
    function close(event: MouseEvent | KeyboardEvent) {
      const menuElement = menuRef.current;
      if (!menuElement?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        menuElement.open = false;
        menuElement.querySelector("summary")?.focus();
      } else if (event.target instanceof Node && !menuElement.contains(event.target)) menuElement.open = false;
    }
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, []);

  return <div className={styles.toolbar}>
    <div className={styles.section}>
      <button type="button" className={styles.iconButton} disabled={disabled || !previous} aria-label={previous ? `Previous section: ${previous.title}` : "No previous section"} onClick={() => previous && onSelectSection(previous.id)}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" /></svg>
      </button>
      <label className={styles.visuallyHidden} htmlFor={`${id}-section`}>Section</label>
      <div className={styles.selectWrap}>
        <select id={`${id}-section`} value={current?.id ?? ""} disabled={disabled} onChange={(event) => onSelectSection(event.currentTarget.value)}>
          {sections.map((section) => <option key={section.id} value={section.id}>{section.title}</option>)}
        </select>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
      </div>
      <button type="button" className={styles.iconButton} disabled={disabled || !next} aria-label={next ? `Next section: ${next.title}` : "No next section"} onClick={() => next && onSelectSection(next.id)}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
      </button>
      <span className={styles.count}>{Math.max(sectionIndex + 1, 1)} of {sections.length}</span>
    </div>

    <div className={styles.modes} role="group" aria-label="Learning mode">
      <button type="button" aria-pressed={mode === "guide"} onClick={() => onModeChange("guide")}>Lesson</button>
      <button type="button" aria-pressed={mode === "questions"} onClick={() => onModeChange("questions")}>Checkpoint</button>
    </div>

    <div className={styles.extras}>
      <button type="button" className={styles.textToggle} disabled={disabled} onClick={onOpenOutline}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h1M2.5 8h1M2.5 12h1M6 4h7.5M6 8h7.5M6 12h7.5" /></svg>
        Outline
      </button>
      {onOpenSynthesis && <button type="button" className={styles.textToggle} disabled={disabled} aria-label={synthesisLabel ? `Synthesis: ${synthesisLabel}` : "Synthesis"} onClick={onOpenSynthesis}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3.5h10M3 6.5h10M3 9.5h6M3 12.5h4M11 10.5l1.5 1.5 2.5-3" /></svg>
        Synthesis
      </button>}
      <button type="button" className={styles.textToggle} disabled={disabled} onClick={onOpenOrientation}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 7.5v4M8 4.8v.4" /></svg>
        Before you read
      </button>
      {passageOpen !== undefined && onTogglePassage && <button type="button" className={styles.textToggle} aria-expanded={passageOpen} aria-controls={passageOpen ? passageId : undefined} onClick={onTogglePassage}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3h12v10H2zM8 3v10M4 6h2.5M4 8.5h2.5" /></svg>
        Passage
      </button>}
      <button type="button" className={styles.textToggle} aria-expanded={originalOpen} aria-controls={originalId} onClick={onToggleOriginal}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L12.5 4.5v10h-8.5zM9.5 1.5v3h3M6 8h4.5M6 10.5h4.5" /></svg>
        {originalOpen ? "Hide original paper" : "Original paper"}
      </button>
      <details ref={menuRef} className={styles.menu}>
        <summary aria-label="Saved versions and regeneration"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="12.5" cy="8" r="1.2" /></svg></summary>
        <div className={styles.menuPanel}>
          <p className={styles.menuTitle}>Saved versions</p>
          <p className={styles.menuNote}>Switch versions, or create a new one. Creating a version uses your AI allowance; older versions and answers stay saved.</p>
          {menu}
        </div>
      </details>
    </div>
  </div>;
}
