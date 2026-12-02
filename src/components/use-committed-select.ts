"use client";

import { useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { createSelectCommit, type SelectCommit } from "../lib/select-commit";

/**
 * Props for a select whose choice opens something (T0112, F147). Arrowing through it on Windows only shows the
 * options; the choice applies on Enter or when focus leaves. A pointer or popup choice applies at once.
 */
export function useCommittedSelect(value: string, commit: (value: string) => void) {
  const commitRef = useRef(commit);
  useLayoutEffect(() => { commitRef.current = commit; });
  const [shown, setShown] = useState<string | null>(null);
  // Created on first use, from event handlers only.
  const controllerRef = useRef<SelectCommit | null>(null);
  const controller = () => controllerRef.current ??= createSelectCommit({ commit: (next) => commitRef.current(next), show: setShown });
  return {
    value: shown ?? value,
    onChange: (event: ChangeEvent<HTMLSelectElement>) => controller().change(event.currentTarget.value),
    onKeyDown: (event: KeyboardEvent<HTMLSelectElement>) => controller().keyDown(event.key),
    onBlur: () => controller().blur(),
  };
}
