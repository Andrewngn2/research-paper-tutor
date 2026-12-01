"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { SPLIT_DEFAULT, SPLIT_MAX, SPLIT_MIN, SPLIT_STORAGE_KEY, clampSplit, parseSplitWidth } from "../lib/split-width";
import styles from "./split-reader.module.css";
import PassageText from "./passage-text";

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

function readStoredWidth(key: string): number {
  try { return parseSplitWidth(localStorage.getItem(key)); } catch { return SPLIT_DEFAULT; }
}

function storeWidth(key: string, width: number) {
  try { localStorage.setItem(key, String(width)); } catch { /* The width still applies for this page view. */ }
}

/**
 * Puts `pane` beside `children` with a resizable divider. With no pane, it renders only `children`
 * in the same position, so switching the split on or off never remounts the content.
 * `paneSide="end"` puts the pane on the right; its width is then measured from the right edge.
 */
export function SplitReader({ pane, children, dividerLabel = "Resize passage", paneSide = "start", storageKey = SPLIT_STORAGE_KEY }: {
  pane: ReactNode; children: ReactNode; dividerLabel?: string; paneSide?: "start" | "end";
  /** Where the chosen width is remembered; separate layouts keep separate widths. */
  storageKey?: string;
}) {
  const paneId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  // The pane only appears after a client-side measurement, so reading storage here never changes the server markup.
  const [width, setWidth] = useState(() => readStoredWidth(storageKey));
  const end = paneSide === "end";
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
    storeWidth(storageKey, value);
  }

  /** The pane width under the pointer, before limits are applied. */
  function rawWidthAt(clientX: number): number | null {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return null;
    return ((end ? rect.right - clientX : clientX - rect.left) / rect.width) * 100;
  }

  function widthAt(clientX: number): number {
    const raw = rawWidthAt(clientX);
    return raw === null ? widthRef.current : clampSplit(raw);
  }

  /** Past either limit the divider follows with resistance (a rubber band), then snaps back to the limit on release. */
  function stretchedWidthAt(clientX: number): number {
    const raw = rawWidthAt(clientX);
    if (raw === null) return widthRef.current;
    const resist = (over: number) => Math.min(over * 0.25, 4);
    if (raw > SPLIT_MAX) return SPLIT_MAX + resist(raw - SPLIT_MAX);
    if (raw < SPLIT_MIN) return SPLIT_MIN - resist(SPLIT_MIN - raw);
    return raw;
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    // While held, the divider tracks the pointer directly (no easing); only the snap back after release animates.
    setWidth(stretchedWidthAt(event.clientX));
    widthRef.current = widthAt(event.clientX);
  }

  /** Ends a drag. `pointerup` has the release position; `pointercancel` and lost capture keep the last known width. */
  function onPointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setDragging(false);
    commit(event.type === "pointerup" ? widthAt(event.clientX) : widthRef.current);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Arrows move the divider; with the pane on the right, moving it left widens the pane.
    const step = end ? -KEY_STEP : KEY_STEP;
    const next = event.key === "ArrowLeft" ? width - step
      : event.key === "ArrowRight" ? width + step
      : event.key === "Home" ? SPLIT_MIN
      : event.key === "End" ? SPLIT_MAX
      : null;
    if (next === null) return;
    event.preventDefault();
    commit(next);
  }

  const style: (CSSProperties & { "--split": string }) | undefined = split ? { "--split": `${width}%` } : undefined;
  const paneElement = split ? <div id={paneId} className={styles.pane}>{pane}</div> : null;
  const dividerElement = split ? <div
    className={styles.divider}
    role="separator"
    aria-orientation="vertical"
    aria-valuemin={SPLIT_MIN}
    aria-valuemax={SPLIT_MAX}
    aria-valuenow={Math.round(clampSplit(width))}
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
  /> : null;
  const contentElement = <div className={split ? styles.content : styles.plain}>{children}</div>;
  // With the pane on the right the content comes first in the DOM too, so reading and tab order match the screen.
  return <div ref={containerRef} className={split ? styles.split : styles.plain} style={style} data-side={split && end ? "end" : undefined} data-dragging={(split && dragging) || undefined}>
    {end ? <>{contentElement}{dividerElement}{paneElement}</> : <>{paneElement}{dividerElement}{contentElement}</>}
  </div>;
}

/** The current section's text for the split pane. `passageRef` points at the scrollable passage; `children` render below it. */
export function PassagePane({ id, section, passageRef, children }: { id?: string; section: { title: string; content: string }; passageRef: RefObject<HTMLDivElement | null>; children?: ReactNode }) {
  const headingId = useId();
  return <section id={id} className={styles.passagePane} aria-labelledby={headingId}>
    <h3 id={headingId} className={styles.passageTitle}>{section.title}</h3>
    <div ref={passageRef} className={styles.passage} data-passage tabIndex={0} role="region" aria-label={`Passage: ${section.title}`}><PassageText text={section.content} /></div>
    {children}
  </section>;
}
