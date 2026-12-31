import { emptySectionProgress, type SectionProgress, type WorkspaceProgress } from "./paper-workspaces.ts";
import { transitionLearningStage, type LearningFlowAction } from "./learning-flow.ts";

/** The workspace's save window (T0100): progress is sent to the server, and kept locally, at most this often. */
export const SAVE_DELAY_MS = 650;

export type Timers<Handle> = {
  set: (callback: () => void, delayMs: number) => Handle;
  clear: (handle: Handle) => void;
};

export const browserTimers: Timers<ReturnType<typeof setTimeout>> = {
  set: (callback, delayMs) => setTimeout(callback, delayMs),
  clear: (handle) => clearTimeout(handle),
};

export type RecoveryScheduler = {
  /** Asks for a write. The first request starts the window; requests inside it share that one write. */
  schedule: () => void;
  /** Writes now if a write is waiting, for example when the page is hidden. */
  flush: () => void;
  /** Drops a waiting write, for example once the server has saved everything. */
  cancel: () => void;
};

/**
 * Writes the local recovery copy at most once per window (T0100). `write` reads the latest progress when it runs, so a
 * burst of keystrokes costs one serialisation and one storage write. The window does not restart on each request, so a
 * crash loses at most `delayMs` of work.
 */
export function createRecoveryScheduler<Handle>(write: () => void, delayMs: number, timers: Timers<Handle>): RecoveryScheduler {
  let pending: Handle | null = null;
  function cancel() {
    if (pending === null) return;
    timers.clear(pending);
    pending = null;
  }
  return {
    schedule() {
      if (pending !== null) return;
      pending = timers.set(() => { pending = null; write(); }, delayMs);
    },
    flush() {
      if (pending === null) return;
      cancel();
      write();
    },
    cancel,
  };
}

/** Applies `update` to one section. Returns `progress` itself when the section is unchanged, so callers can skip the update. */
export function updateSectionIn(
  progress: WorkspaceProgress, sectionId: string, update: (section: SectionProgress) => SectionProgress,
): WorkspaceProgress {
  const existing = progress.sections[sectionId];
  const section = existing ?? emptySectionProgress();
  const next = update(section);
  if (existing !== undefined && next === section) return progress;
  return { ...progress, sections: { ...progress.sections, [sectionId]: next } };
}

/** Moves a section to its next learning stage. Returns `section` itself when the action leaves the stage as it is. */
export function withStageTransition(section: SectionProgress, action: LearningFlowAction): SectionProgress {
  const stage = transitionLearningStage(section.stage, action);
  return stage === section.stage ? section : { ...section, stage };
}

/** Marks a unit finished once every one of its questions has a grade for the answer as it now stands. */
export function finishWhenGraded(section: SectionProgress, questionIds: readonly string[]): SectionProgress {
  const allGraded = questionIds.length > 0 && questionIds.every((id) => {
    const answer = section.answers[id];
    return answer?.grade != null && answer.gradedAnswer === answer.draft;
  });
  return allGraded ? withStageTransition(section, { type: "CHECKPOINT_COMPLETE" }) : section;
}
