"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DailyUsageSchema, type DailyUsage } from "../lib/ai-usage-policy";
import { AI_USAGE_EVENT } from "../lib/usage-events";
import styles from "./usage-meter.module.css";

type State = { status: "loading" } | { status: "signed-out" } | { status: "error" } | { status: "ready"; usage: DailyUsage };

const LOW_REMAINING = 5;
const RADIUS = 8;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export type DailyUsageResult = { status: "signed-out" } | { status: "ready"; usage: DailyUsage };

/** Reads today's AI allowance from `GET /api/usage`. Throws when the response is missing or malformed. */
export async function fetchDailyUsage(signal: AbortSignal): Promise<DailyUsageResult> {
  const response = await fetch("/api/usage", { cache: "no-store", signal });
  if (response.status === 401) return { status: "signed-out" };
  if (!response.ok) throw new Error("Usage unavailable.");
  const parsed = DailyUsageSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error("Usage could not be read.");
  return { status: "ready", usage: parsed.data };
}

export function formatResetTime(resetsAt: string): string {
  const date = new Date(resetsAt);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}

/** Shows how much of today's AI allowance is left, in the top bar. */
export default function UsageMeter() {
  const [state, setState] = useState<State>({ status: "loading" });
  const menuRef = useRef<HTMLDetailsElement>(null);

  const inFlight = useRef<AbortController | null>(null);

  /** Every load aborts the previous one, so only the latest response can update the meter. */
  const load = useCallback(async () => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    const { signal } = controller;
    try {
      const result = await fetchDailyUsage(signal);
      if (signal.aborted) return;
      setState(result);
    } catch {
      if (signal.aborted) return;
      setState((current) => current.status === "signed-out" ? current : { status: "error" });
    }
  }, []);

  useEffect(() => {
    const refresh = () => { void load(); };
    const onVisibility = () => { if (document.visibilityState === "visible") refresh(); };
    refresh();
    window.addEventListener(AI_USAGE_EVENT, refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      inFlight.current?.abort();
      window.removeEventListener(AI_USAGE_EVENT, refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [load]);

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

  if (state.status === "signed-out") return null;

  const usage = state.status === "ready" ? state.usage : null;
  const low = usage !== null && usage.remaining <= LOW_REMAINING;
  const fraction = usage ? Math.min(1, Math.max(0, usage.remaining / usage.limit)) : 0;
  const label = usage ? `AI allowance: ${usage.remaining} of ${usage.limit} left today` : state.status === "error" ? "AI allowance unavailable" : "AI allowance loading";
  const resetTime = usage ? formatResetTime(usage.resetsAt) : "";

  return <details ref={menuRef} className={`${styles.meter} ${low ? styles.low : ""}`}>
    <summary aria-label={label} title={label}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <circle className={styles.track} cx="10" cy="10" r={RADIUS} />
        {usage && fraction > 0 && <circle className={styles.value} cx="10" cy="10" r={RADIUS} strokeDasharray={`${fraction * CIRCUMFERENCE} ${CIRCUMFERENCE}`} transform="rotate(-90 10 10)" />}
      </svg>
      {state.status !== "loading" && <span className={styles.count}>{usage ? usage.remaining : "—"}</span>}
    </summary>
    <div className={styles.panel}>
      {usage ? <>
        <p className={styles.title}>{usage.remaining} of {usage.limit} AI requests left today</p>
        <p className={styles.note}>Resets at midnight Pacific{resetTime ? ` (${resetTime})` : ""}</p>
        <p className={styles.note}>Preparing a lesson uses 1–2. Grading an answer or asking a question uses 1.</p>
      </> : state.status === "error" ? <>
        <p className={styles.title}>Your AI allowance could not be read</p>
        <button type="button" className={styles.retry} onClick={() => void load()}>Retry</button>
      </> : <p className={styles.note}>Checking your AI allowance…</p>}
    </div>
  </details>;
}
