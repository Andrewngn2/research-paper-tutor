"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { SPLIT_DEFAULT, SPLIT_MAX, SPLIT_MIN, SPLIT_STORAGE_KEY, clampSplit, parseSplitWidth } from "../lib/split-width";
import styles from "./split-reader.module.css";

const KEY_STEP = 5;

/** True once the element is at least `minWidth` wide. False before the first measurement, so the server and first render keep the stacked layout. */
export function useWideContainer(ref: RefObject<HTMLElement | null>, minWidth = 1000): boolean {
  const [wide, setWide] = useState(false);
  const observed = useRef<{ element: HTMLElement; minWidth: number; observer: ResizeObserver } | null>(null);

  // The measured element can mount after this hook (a paper opens later), so check for a new one after every render.
  useEffect(() => {
    const element = ref.current;
    const current = observed.current;
    if (current?.element === element && current.minWidth === minWidth) return;
    current?.observer.disconnect();
    observed.current = null;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => { if (entry) setWide(entry.contentRect.width >= minWidth); });
    observer.observe(element);
    observed.current = { element, minWidth, observer };
  });
  useEffect(() => () => { observed.current?.observer.disconnect(); observed.current = null; }, []);

  return wide;
}

function readStoredWidth(): number {
  try { return parseSplitWidth(localStorage.getItem(SPLIT_STORAGE_KEY)); } catch { return SPLIT_DEFAULT; }
}

function storeWidth(width: number) {
  try { localStorage.setItem(SPLIT_STORAGE_KEY, String(width)); } catch { /* The width still applies for this page view. */ }
}

/**
 * Puts `pane` beside `children` with a resizable divider. With no pane, it renders only `children`
 * in the same position, so switching the split on or off never remounts the content.
 */
export function SplitReader({ pane, children, dividerLabel = "Resize passage" }: { pane: ReactNode; children: ReactNode; dividerLabel?: string }) {
  const paneId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  // The pane only appears after a client-side measurement, so reading storage here never changes the server markup.
  const [width, setWidth] = useState(readStoredWidth);
  // The latest width, so a drag that ends without a usable position still stores where the divider was.
  const widthRef = useRef(width);
  const [dragging, setDragging] = useState(false);
  const split = pane !== null && pane !== undefined && pane !== false && pane !== "";
  // The divider can unmount mid-drag (narrow window, pane toggled, step changed) without any end event reaching it.
  if (!split && dragging) setDragging(false);

  function commit(next: number) {
    const value = clampSplit(next);
    widthRef.current = value;
    setWidth(value);
    storeWidth(value);
  }

  function widthAt(clientX: number): number {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return widthRef.current;
    return clampSplit(((clientX - rect.left) / rect.width) * 100);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    const next = widthAt(event.clientX);
    widthRef.current = next;
    setWidth(next);
  }

  /** Ends a drag. `pointerup` has the release position; `pointercancel` and lost capture keep the last known width. */
  function onPointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setDragging(false);
    commit(event.type === "pointerup" ? widthAt(event.clientX) : widthRef.current);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = event.key === "ArrowLeft" ? width - KEY_STEP
      : event.key === "ArrowRight" ? width + KEY_STEP
      : event.key === "Home" ? SPLIT_MIN
      : event.key === "End" ? SPLIT_MAX
      : null;
    if (next === null) return;
    event.preventDefault();
    commit(next);
  }

  const style: (CSSProperties & { "--split": string }) | undefined = split ? { "--split": `${width}%` } : undefined;
  return <div ref={containerRef} className={split ? styles.split : styles.plain} style={style} data-dragging={(split && dragging) || undefined}>
    {split && <div id={paneId} className={styles.pane}>{pane}</div>}
    {split && <div
      className={styles.divider}
      role="separator"
      aria-orientation="vertical"
      aria-valuemin={SPLIT_MIN}
      aria-valuemax={SPLIT_MAX}
      aria-valuenow={Math.round(width)}
      aria-label={dividerLabel}
      aria-controls={paneId}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={onPointerEnd}
      onKeyDown={onKeyDown}
      onDoubleClick={() => commit(SPLIT_DEFAULT)}
    />}
    <div className={split ? styles.content : styles.plain}>{children}</div>
  </div>;
}

/** The current section's text for the split pane. `passageRef` points at the scrollable passage; `children` render below it. */
export function PassagePane({ id, section, passageRef, children }: { id?: string; section: { title: string; content: string }; passageRef: RefObject<HTMLDivElement | null>; children?: ReactNode }) {
  const headingId = useId();
  return <section id={id} className={styles.passagePane} aria-labelledby={headingId}>
    <h3 id={headingId} className={styles.passageTitle}>{section.title}</h3>
    <div ref={passageRef} className={styles.passage} data-passage tabIndex={0} role="region" aria-label={`Passage: ${section.title}`}>{section.content}</div>
    {children}
  </section>;
}
