"use client";

import { useEffect, useState } from "react";
import type { IngestionStatus } from "../../lib/research/contracts";
import { INGESTION_STAGES, formatElapsed, ingestionProgress, ingestionStatusText } from "./ingestion-view";
import hx from "../harness/harness.module.css";
import { ToolRow } from "../harness/turns";
import styles from "./research-workspace.module.css";

type Clock = { start: number; now: number };
type StepSeen = { key: string; at: number };

/** A clock that ticks once a second from mount; `start` is the first tick. Null until the first tick. */
function useSecondsClock(): Clock | null {
  const [clock, setClock] = useState<Clock | null>(null);
  useEffect(() => {
    const tick = () => setClock((previous) => {
      const now = Date.now();
      return { start: previous?.start ?? now, now };
    });
    const first = setTimeout(tick, 0);
    const interval = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, []);
  return clock;
}

/**
 * Paper processing progress (T0133): what is happening now, a bar across the whole pipeline, the five stages with
 * the current one marked, and the time since the job started. `status` is null while the request is still being sent.
 * Only the status sentence is a live region; the timer and the bar update silently.
 */
export default function IngestionProgress({ status, pendingText = "Sending the paper request…" }: { status: IngestionStatus | null; pendingText?: string }) {
  const clock = useSecondsClock();
  // When this component first saw the job at its current step, so the bar can ease through steps with no count.
  const stepKey = status ? `${status.id}:${status.status}:${status.step}` : "";
  const [stepSeen, setStepSeen] = useState<StepSeen | null>(null);
  if (clock && stepSeen?.key !== stepKey) setStepSeen({ key: stepKey, at: clock.now });
  const msInStep = clock && stepSeen?.key === stepKey ? clock.now - stepSeen.at : 0;
  const view = status ? ingestionProgress(status, msInStep) : { fraction: 0, stageIndex: 0 };
  const startedAt = status?.startedAt ? Date.parse(status.startedAt) : clock?.start;
  const elapsed = clock && startedAt !== undefined ? formatElapsed(clock.now - startedAt) : "0:00";
  const stageCount = INGESTION_STAGES.length;
  const stageNumber = Math.min(view.stageIndex + 1, stageCount);
  const percent = Math.round(view.fraction * 100);
  const stageLabel = INGESTION_STAGES[stageNumber - 1]?.label ?? "";

  return (
    <ToolRow
      state="running"
      name="Import paper"
      arg={<><span className={hx.visuallyHidden}>Elapsed </span>{elapsed}</>}
      result={<span role="status" aria-live="polite">{status ? ingestionStatusText(status) : pendingText}</span>}
    >
      <div
        className={styles.ingestBar}
        role="progressbar"
        aria-label="Paper processing"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`Stage ${stageNumber} of ${stageCount}, ${stageLabel}: about ${percent}%`}
      >
        <span style={{ width: `${Math.max(view.fraction, 0.02) * 100}%` }} />
      </div>
      <ol className={styles.ingestStages} aria-label="Processing stages">
        {INGESTION_STAGES.map((stage, index) => {
          const state = index < view.stageIndex ? "done" : index === view.stageIndex ? "current" : "todo";
          return <li key={stage.label} data-state={state} aria-current={state === "current" ? "step" : undefined}>
            <span className={hx.mark} aria-hidden="true">{state === "done" && <svg viewBox="0 0 12 12"><path d="m2.5 6.5 2.5 2.5 4.5-6" /></svg>}</span>{stage.label}
          </li>;
        })}
      </ol>
    </ToolRow>
  );
}
