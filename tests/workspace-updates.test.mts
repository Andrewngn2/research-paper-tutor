import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { emptySectionProgress, emptyWorkspaceAnswer, emptyWorkspaceProgress, type SectionProgress } from "../src/lib/paper-workspaces.ts";
import { SAVE_DELAY_MS, createRecoveryScheduler, finishWhenGraded, updateSectionIn, withStageTransition, type Timers } from "../src/lib/workspace-updates.ts";

/** A manual clock: `advance` runs every timer that is due, in order. */
function fakeTimers() {
  let now = 0;
  let nextId = 1;
  const pending = new Map<number, { at: number; callback: () => void }>();
  const timers: Timers<number> = {
    set: (callback, delayMs) => {
      const id = nextId++;
      pending.set(id, { at: now + delayMs, callback });
      return id;
    },
    clear: (handle) => { pending.delete(handle); },
  };
  function advance(ms: number) {
    now += ms;
    for (const [id, timer] of [...pending].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at > now) continue;
      pending.delete(id);
      timer.callback();
    }
  }
  return { timers, advance, pendingCount: () => pending.size };
}

/** A scheduler whose write records the value it read, as the hook's write reads the latest progress. */
function recorder() {
  const clock = fakeTimers();
  const state = { value: "", writes: [] as string[] };
  const scheduler = createRecoveryScheduler(() => { state.writes.push(state.value); }, SAVE_DELAY_MS, clock.timers);
  return { ...clock, state, scheduler };
}

describe("recovery copy scheduler (T0100)", () => {
  it("writes once per window, with the latest value, however many updates arrive inside it", () => {
    const { scheduler, state, advance } = recorder();
    for (const value of ["a", "ab", "abc", "abcd"]) {
      state.value = value;
      scheduler.schedule();
      advance(100);
    }
    assert.deepEqual(state.writes, []);
    advance(SAVE_DELAY_MS);
    assert.deepEqual(state.writes, ["abcd"]);
  });

  it("does not restart the window on each update, so steady typing still writes every window", () => {
    const { scheduler, state, advance } = recorder();
    for (let step = 1; step <= 20; step += 1) {
      state.value = String(step);
      scheduler.schedule();
      advance(100);
    }
    // 2,000 ms of typing at one update per 100 ms: writes at 650 ms, 1,350 ms (650 after the 700 ms update) and 2,050 ms.
    advance(SAVE_DELAY_MS);
    assert.equal(state.writes.length, 3);
    assert.equal(state.writes.at(-1), "20");
  });

  it("flush writes a waiting copy at once and leaves nothing scheduled", () => {
    const { scheduler, state, advance, pendingCount } = recorder();
    state.value = "draft";
    scheduler.schedule();
    scheduler.flush();
    assert.deepEqual(state.writes, ["draft"]);
    assert.equal(pendingCount(), 0);
    advance(SAVE_DELAY_MS * 2);
    assert.deepEqual(state.writes, ["draft"]);
  });

  it("writes nothing when nothing changed: no timer firing, flush or cancel with nothing waiting", () => {
    const { scheduler, state, advance } = recorder();
    advance(SAVE_DELAY_MS * 3);
    scheduler.flush();
    scheduler.cancel();
    assert.deepEqual(state.writes, []);
  });

  it("cancel drops a waiting write, and a later update schedules a new one", () => {
    const { scheduler, state, advance } = recorder();
    state.value = "saved remotely";
    scheduler.schedule();
    scheduler.cancel();
    advance(SAVE_DELAY_MS);
    assert.deepEqual(state.writes, []);
    state.value = "typed after";
    scheduler.schedule();
    advance(SAVE_DELAY_MS);
    assert.deepEqual(state.writes, ["typed after"]);
  });
});

describe("skipping unchanged updates (T0100)", () => {
  const checkpoint: SectionProgress = { ...emptySectionProgress(), stage: "CHECKPOINT" };

  it("returns the same section when an action leaves the stage as it is", () => {
    assert.equal(withStageTransition(checkpoint, { type: "ANSWER_EDITED" }), checkpoint);
    assert.equal(withStageTransition(emptySectionProgress(), { type: "AI_REQUEST_FAILED" }).stage, "PREVIEW");
  });

  it("returns a new section with the new stage when the stage changes", () => {
    const feedback: SectionProgress = { ...checkpoint, stage: "FEEDBACK" };
    const edited = withStageTransition(feedback, { type: "ANSWER_EDITED" });
    assert.notEqual(edited, feedback);
    assert.deepEqual(edited, { ...feedback, stage: "CHECKPOINT" });
  });

  it("returns the same progress when an existing section is unchanged, so the workspace skips the update", () => {
    const progress = { ...emptyWorkspaceProgress(), sections: { intro: checkpoint } };
    assert.equal(updateSectionIn(progress, "intro", (section) => withStageTransition(section, { type: "ANSWER_EDITED" })), progress);
  });

  it("replaces only the changed section, and still adds a section seen for the first time", () => {
    const progress = { ...emptyWorkspaceProgress(), sections: { intro: checkpoint } };
    const changed = updateSectionIn(progress, "intro", (section) => ({ ...section, questionIndex: 2 }));
    assert.notEqual(changed, progress);
    assert.equal(changed.sections.intro.questionIndex, 2);
    const added = updateSectionIn(progress, "methods", (section) => section);
    assert.deepEqual(added.sections.methods, emptySectionProgress());
    assert.equal(added.sections.intro, checkpoint);
  });
});

describe("finishing a unit", () => {
  const grade = { score: 3, maxScore: 4 } as NonNullable<SectionProgress["answers"][string]["grade"]>;
  const graded = { ...emptyWorkspaceAnswer(), draft: "An answer", gradedAnswer: "An answer", grade };
  const section = (answers: SectionProgress["answers"]): SectionProgress => ({ ...emptySectionProgress(), stage: "CHECKPOINT", answers });

  it("finishes the unit when the last question is graded", () => {
    assert.equal(finishWhenGraded(section({ q1: graded, q2: graded }), ["q1", "q2"]).stage, "FEEDBACK");
  });

  it("keeps the unit open while a question is unanswered, edited since its grade, or there are no questions", () => {
    for (const [answers, ids] of [[{ q1: graded }, ["q1", "q2"]], [{ q1: { ...graded, draft: "Edited" } }, ["q1"]], [{}, []]] as const) {
      const open = section(answers);
      assert.equal(finishWhenGraded(open, ids), open);
    }
  });
});
