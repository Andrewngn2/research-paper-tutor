"use client";

import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { SplitReader } from "../split-reader";
import styles from "./session-bar.module.css";

/** `flush` drops the padding and scrolling for content that fills the panel and scrolls itself, such as a PDF. */
export type PanelTab<Name extends string> = { name: Name; label: string; content: ReactNode; flush?: boolean };

/** The panel beside a session: the passage, the original paper and the outline, one tab at a time. */
function SidePanel<Name extends string>({ id, tabs, active, onSelect, onClose }: { id: string; tabs: PanelTab<Name>[]; active: Name; onSelect: (name: Name) => void; onClose: () => void }) {
  const baseId = useId();
  const tablist = useRef<HTMLDivElement>(null);
  const current = tabs.find(({ name }) => name === active) ?? tabs[0];
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = tabs.findIndex(({ name }) => name === current?.name);
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
      : event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length
      : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    onSelect(tabs[next].name);
    tablist.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
  if (!current) return null;
  return <section id={id} className={styles.panel} aria-label="Side panel" onKeyDown={(event) => { if (event.key === "Escape" && !document.getSelection()?.toString()) onClose(); }}>
    <div className={styles.panelHead}>
      <div ref={tablist} role="tablist" aria-label="Side panel" className={styles.tabs} onKeyDown={onKeyDown}>
        {tabs.map(({ name, label }) => <button key={name} type="button" role="tab" id={`${baseId}-${name}`} className={styles.tab} aria-selected={name === current.name} aria-controls={name === current.name ? `${baseId}-panel` : undefined} tabIndex={name === current.name ? 0 : -1} onClick={() => onSelect(name)}>{label}</button>)}
      </div>
      <button type="button" className={styles.iconButton} aria-label="Close side panel" onClick={onClose}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg></button>
    </div>
    <div key={current.name} id={`${baseId}-panel`} role="tabpanel" aria-labelledby={`${baseId}-${current.name}`} className={styles.panelBody} data-flush={current.flush || undefined}>{current.content}</div>
  </section>;
}

/** A session with its panel: side by side when there is room, otherwise a sheet over the thread. */
export function SessionBody<Name extends string>({ id, wide, tabs, active, onSelect, onClose, storageKey, children }: {
  id: string; wide: boolean; tabs: PanelTab<Name>[];
  /** Null while the panel is closed. */
  active: Name | null;
  onSelect: (name: Name) => void; onClose: () => void; storageKey: string; children: ReactNode;
}) {
  const panel = active === null ? null : <SidePanel id={id} tabs={tabs} active={active} onSelect={onSelect} onClose={onClose} />;
  return <div className={styles.body} data-split={(wide && panel !== null) || undefined}>
    <SplitReader pane={wide ? panel : null} paneSide="end" dividerLabel="Resize side panel" storageKey={storageKey}>{children}</SplitReader>
    {!wide && panel && <div className={styles.sheet}>{panel}</div>}
  </div>;
}
