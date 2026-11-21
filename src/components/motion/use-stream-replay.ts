"use client";

import { useCallback, useState } from "react";

export type StreamPhase = "done" | "streaming" | "waiting";

/**
 * Plays a conversation's messages one after another, the way a chat reloads: the first message not yet shown streams,
 * those after it wait (and are not drawn), and those before it are finished. New messages appended later stream the
 * same way once everything before them is shown. `skip` shows everything at once.
 *
 * `ids` are the messages in display order. State starts empty, so mounting (opening or reloading the conversation)
 * replays it; so does changing `generation`.
 */
export function useStreamReplay(ids: readonly string[], generation: string | number = 0) {
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set());
  // A new generation (the conversation was reopened or switched) replays it from the top.
  const [seenGeneration, setSeenGeneration] = useState(generation);
  if (generation !== seenGeneration) {
    setSeenGeneration(generation);
    setShown(new Set());
  }
  const current = ids.find((id) => !shown.has(id)) ?? null;
  const replaying = current !== null;

  const phaseOf = useCallback((id: string): StreamPhase => {
    if (shown.has(id)) return "done";
    return id === current ? "streaming" : "waiting";
  }, [shown, current]);

  const finish = useCallback((id: string) => {
    setShown((previous) => (previous.has(id) ? previous : new Set(previous).add(id)));
  }, []);

  const skip = useCallback(() => {
    setShown((previous) => new Set([...previous, ...ids]));
  }, [ids]);

  /** Marks messages as already shown without streaming them (for example older ones revealed by "Show earlier"). */
  const markShown = useCallback((more: readonly string[]) => {
    setShown((previous) => new Set([...previous, ...more]));
  }, []);

  return { phaseOf, finish, skip, markShown, replaying, current };
}
