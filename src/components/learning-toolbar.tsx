"use client";

import { animate } from "animejs";
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { prefersReducedMotion } from "./motion/reduced-motion";
import styles from "./learning-toolbar.module.css";
import { useCommittedSelect } from "./use-committed-select";

type Mode = "guide" | "questions";
type Props = {
  sections: { id: string; title: string }[];
  sectionIndex: number;
  onSelectSection: (sectionId: string) => void;
  disabled: boolean;
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  unitFlow?: boolean;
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
export default function LearningToolbar({ sections, sectionIndex, onSelectSection, disabled, mode, onModeChange, unitFlow, originalOpen, originalId, onToggleOriginal, passageOpen, onTogglePassage, passageId, onOpenOutline, onOpenSynthesis, synthesisLabel, onOpenOrientation, menu }: Props) {
  const id = useId();
  const menuRef = useRef<HTMLDetailsElement>(null);
  const modesRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLSpanElement>(null);
  const thumbPlaced = useRef(false);
  const sectionSelect = useCommittedSelect(sections[sectionIndex]?.id ?? "", onSelectSection);

  // The switch's thumb slides to the chosen mode, stretching about 12% while it travels (it reads as being pulled),
  // then settles back to its size. It eases in and out because it moves across the control; it never bounces.
  useLayoutEffect(() => {
    const group = modesRef.current;
    const thumb = thumbRef.current;
    const target = group?.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!group || !thumb || !target) return;
    const x = target.offsetLeft;
    thumb.style.width = `${target.offsetWidth}px`;
    if (!thumbPlaced.current || prefersReducedMotion()) {
      thumb.style.transform = `translateX(${x}px)`;
      thumbPlaced.current = true;
      return;
    }
    animate(thumb, { translateX: x, scaleX: [1, 1.12, 1], duration: 260, ease: "inOutCubic" });
  }, [mode]);

  // The buttons share the toolbar's width on small screens, so keep the thumb under the chosen one when it resizes.
  useEffect(() => {
    const group = modesRef.current;
    if (!group) return;
    const observer = new ResizeObserver(() => {
      const thumb = thumbRef.current;
      const target = group.querySelector<HTMLElement>('button[aria-pressed="true"]');
      if (!thumb || !target) return;
      thumb.style.width = `${target.offsetWidth}px`;
      thumb.style.transform = `translateX(${target.offsetLeft}px)`;
    });
    observer.observe(group);
    return () => observer.disconnect();
  }, []);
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
    {/* Where you are in the paper: one segment per section, the current one in highlighter. The "n of N" count says
        the same thing to assistive technology. */}
    <div className={styles.track} aria-hidden="true">
      {sections.map((section, index) => <span key={section.id} data-state={index < sectionIndex ? "past" : index === sectionIndex ? "current" : undefined} />)}
    </div>
    <div className={styles.section}>
      <button type="button" className={styles.iconButton} disabled={disabled || !previous} aria-label={previous ? `Previous section: ${previous.title}` : "No previous section"} onClick={() => previous && onSelectSection(previous.id)}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" /></svg>
      </button>
      <label className={styles.visuallyHidden} htmlFor={`${id}-section`}>Section</label>
      <div className={styles.selectWrap}>
        <select id={`${id}-section`} disabled={disabled} {...sectionSelect}>
          {sections.map((section) => <option key={section.id} value={section.id}>{section.title}</option>)}
        </select>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
      </div>
      <button type="button" className={styles.iconButton} disabled={disabled || !next} aria-label={next ? `Next section: ${next.title}` : "No next section"} onClick={() => next && onSelectSection(next.id)}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
      </button>
      <span className={styles.count}>{Math.max(sectionIndex + 1, 1)} of {sections.length}</span>
    </div>

    {!unitFlow && <div ref={modesRef} className={styles.modes} role="group" aria-label="Learning mode">
      <span ref={thumbRef} className={styles.modeThumb} aria-hidden="true" />
      <button type="button" aria-pressed={mode === "guide"} onClick={() => onModeChange("guide")}>Lesson</button>
      <button type="button" aria-pressed={mode === "questions"} onClick={() => onModeChange("questions")}>Checkpoint</button>
    </div>}

    <div className={styles.extras}>
      <button type="button" className={styles.textToggle} disabled={disabled} onClick={onOpenOutline}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h1M2.5 8h1M2.5 12h1M6 4h7.5M6 8h7.5M6 12h7.5" /></svg>
        <span className={styles.label}>Outline</span>
      </button>
      {onOpenSynthesis && <button type="button" className={styles.textToggle} disabled={disabled} aria-label={synthesisLabel ? `Synthesis: ${synthesisLabel}` : "Synthesis"} onClick={onOpenSynthesis}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3.5h10M3 6.5h10M3 9.5h6M3 12.5h4M11 10.5l1.5 1.5 2.5-3" /></svg>
        <span className={styles.label}>Synthesis</span>
      </button>}
      <button type="button" className={styles.textToggle} disabled={disabled} onClick={onOpenOrientation}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 7.5v4M8 4.8v.4" /></svg>
        <span className={styles.label}>Before you read</span>
      </button>
      {passageOpen !== undefined && onTogglePassage && <button type="button" className={styles.textToggle} aria-expanded={passageOpen} aria-controls={passageOpen ? passageId : undefined} onClick={onTogglePassage}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3h12v10H2zM8 3v10M4 6h2.5M4 8.5h2.5" /></svg>
        <span className={styles.label}>Passage</span>
      </button>}
      <button type="button" className={styles.textToggle} aria-expanded={originalOpen} aria-controls={originalId} onClick={onToggleOriginal}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L12.5 4.5v10h-8.5zM9.5 1.5v3h3M6 8h4.5M6 10.5h4.5" /></svg>
        <span className={styles.label}>{originalOpen ? "Hide original paper" : "Original paper"}</span>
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
