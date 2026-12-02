/**
 * T0112 (F147, WCAG 3.2.2): a select that opens another unit, lesson version or conversation must not act on every
 * arrow press. On Windows, arrowing through a closed select fires `change` on each step; a Mac opens its popup on the
 * arrow instead and fires `change` only when an option is chosen. A change within {@link SELECT_STEP_WINDOW_MS} of a
 * stepping key is treated as a step: the select shows it, and it applies on Enter or when focus leaves. Any other change
 * (a pointer, a popup choice) applies at once.
 */
export const SELECT_STEP_WINDOW_MS = 150;
const STEP_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

export type SelectCommit = {
  keyDown: (key: string) => void;
  change: (value: string) => void;
  blur: () => void;
};

/** `show(value)` sets the value the select displays while a step is pending; `show(null)` goes back to the applied one. */
export function createSelectCommit(options: { commit: (value: string) => void; show: (value: string | null) => void; now?: () => number }): SelectCommit {
  const now = options.now ?? (() => performance.now());
  let lastStep = Number.NEGATIVE_INFINITY;
  let pending: string | null = null;
  const apply = () => {
    if (pending === null) return;
    const value = pending;
    pending = null;
    options.show(null);
    options.commit(value);
  };
  return {
    keyDown(key) {
      if (STEP_KEYS.has(key)) lastStep = now();
      else if (key === "Enter") apply();
      else if (key === "Escape" && pending !== null) { pending = null; options.show(null); }
    },
    change(value) {
      if (now() - lastStep <= SELECT_STEP_WINDOW_MS) { pending = value; options.show(value); return; }
      pending = null;
      options.commit(value);
    },
    blur: apply,
  };
}
