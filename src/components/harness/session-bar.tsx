"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import styles from "./session-bar.module.css";

/** The slim bar over a session: where you are on the left, saved state and panels on the right. */
export function SessionBar({ parent, title, children }: { parent?: { href: string; label: string } | null; title: ReactNode; children?: ReactNode }) {
  return <header className={styles.bar}>
    <div className={styles.where}>
      {parent && <><Link className={styles.parent} href={parent.href} title={parent.label}>{parent.label}</Link><span className={styles.slash} aria-hidden="true">/</span></>}
      {title}
    </div>
    <div className={styles.tools}>{children}</div>
  </header>;
}

export function PanelToggle({ open, controls, onToggle }: { open: boolean; controls: string; onToggle: () => void }) {
  return <button type="button" className={styles.iconButton} aria-label="Side panel" title="Side panel" aria-expanded={open} aria-controls={open ? controls : undefined} onClick={onToggle}>
    <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2" /><path d="M10 2.5v11" /></svg>
  </button>;
}

/** The ⋯ menu: links, saved versions and paper actions. Closes on Escape, an outside click, or choosing an item. */
export function SessionMenu({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function close(event: MouseEvent | KeyboardEvent) {
      const menu = ref.current;
      if (!menu?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        menu.open = false;
        menu.querySelector("summary")?.focus();
      } else if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    }
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, []);
  return <details ref={ref} className={styles.menu}>
    <summary className={styles.iconButton} aria-label={label} title={label}><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1" /><circle cx="8" cy="8" r="1" /><circle cx="12.5" cy="8" r="1" /></svg></summary>
    <div className={styles.menuPanel} onClick={(event) => { if (ref.current && event.target instanceof Element && event.target.closest("[data-menu-item]")) ref.current.open = false; }}>{children}</div>
  </details>;
}

export { styles as barStyles };
