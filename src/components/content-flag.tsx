"use client";

import { createContext, useContext, useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  ContentFlagListSchema, ContentFlagSchema, FLAG_NOTE_MAX, flagKey,
  type ContentFlag as SavedFlag, type FlagItemKind, type FlagReason,
} from "../lib/content-flags";
import { readApiResponse } from "./use-paper-workspace";
import styles from "./content-flag.module.css";

type ItemRef = { itemKind: FlagItemKind; sourceId: string; itemIndex: number };
type FlagsContextValue = {
  flags: Record<string, SavedFlag>;
  save: (item: ItemRef, reason: FlagReason, note: string) => Promise<void>;
  remove: (item: ItemRef) => Promise<void>;
};

const FlagsContext = createContext<FlagsContextValue | null>(null);
const REASONS: { value: FlagReason; label: string }[] = [
  { value: "wrong", label: "Wrong: it doesn’t match the paper" },
  { value: "confusing", label: "Confusing: hard to understand" },
];
const SAVE_ERROR = "Your flag couldn’t be saved. Try again.";

type Flags = Record<string, SavedFlag>;
const NO_FLAGS: Flags = {};

/**
 * Loads and saves the signed-in user's flags for the open paper section. Without a paper and section, flag controls
 * render nothing. Changing section swaps the flags in place, so the learning view underneath isn't remounted.
 */
export function ContentFlagsProvider({ paperId, sectionId, children }: { paperId: string | null; sectionId: string | null; children: ReactNode }) {
  const scope = paperId && sectionId ? JSON.stringify([paperId, sectionId]) : null;
  const [state, setState] = useState<{ scope: string | null; flags: Flags }>({ scope: null, flags: NO_FLAGS });
  const flags = state.scope === scope ? state.flags : NO_FLAGS;
  const scopeRef = useRef(scope);
  useEffect(() => { scopeRef.current = scope; }, [scope]);

  /** Applies a change only while its section is still open, so a late response never lands on another section. */
  function apply(forScope: string, change: (current: Flags) => Flags) {
    if (forScope !== scopeRef.current) return;
    setState((current) => ({ scope: forScope, flags: change(current.scope === forScope ? current.flags : NO_FLAGS) }));
  }

  // A flag saved while the list was loading is newer than the list.
  const onLoaded = useEffectEvent((forScope: string, loaded: SavedFlag[]) => {
    apply(forScope, (local) => ({ ...Object.fromEntries(loaded.map((flag) => [flagKey(flag), flag])), ...local }));
  });

  useEffect(() => {
    if (!paperId || !sectionId) return;
    const forScope = JSON.stringify([paperId, sectionId]);
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/flags?${new URLSearchParams({ paperId, sectionId })}`, { cache: "no-store", signal: controller.signal });
        const parsed = response.ok ? ContentFlagListSchema.safeParse(await response.json()) : null;
        if (controller.signal.aborted || !parsed?.success) return;
        onLoaded(forScope, parsed.data.flags);
      } catch { /* Unavailable flags never block learning; saving still reports its own error. */ }
    })();
    return () => controller.abort();
  }, [paperId, sectionId]);

  if (!paperId || !sectionId || !scope) return <FlagsContext.Provider value={null}>{children}</FlagsContext.Provider>;
  const forScope = scope;

  async function save(item: ItemRef, reason: FlagReason, note: string) {
    const response = await fetch("/api/flags", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paperId, sectionId, ...item, reason, note: note.trim() || null }),
    });
    const parsed = ContentFlagSchema.safeParse(await readApiResponse(response));
    if (!parsed.success) throw new Error(SAVE_ERROR);
    apply(forScope, (current) => ({ ...current, [flagKey(parsed.data)]: parsed.data }));
  }

  async function remove(item: ItemRef) {
    await readApiResponse(await fetch("/api/flags", {
      method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paperId, sectionId, ...item }),
    }));
    apply(forScope, (current) => { const next = { ...current }; delete next[flagKey(item)]; return next; });
  }

  return <FlagsContext.Provider value={{ flags, save, remove }}>{children}</FlagsContext.Provider>;
}

/**
 * A small thumbs-down control that flags one AI-generated item as wrong or confusing, with an optional note. It stores only a
 * reference to the item. Renders nothing outside a ContentFlagsProvider.
 */
export function ContentFlag({ itemKind, sourceId, itemIndex = 0, label }: { itemKind: FlagItemKind; sourceId: string; itemIndex?: number; label: string }) {
  const context = useContext(FlagsContext);
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<FlagReason | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => { if (open) firstFieldRef.current?.focus(); }, [open]);
  if (!context) return null;
  const item: ItemRef = { itemKind, sourceId, itemIndex };
  const existing = context.flags[flagKey(item)];
  const checkedIndex = Math.max(0, REASONS.findIndex(({ value }) => value === reason));

  function show() {
    setReason(existing?.reason ?? null);
    setNote(existing?.note ?? "");
    setError(null);
    setMessage("");
    setOpen(true);
  }
  function close(status = "") {
    setOpen(false);
    setError(null);
    setMessage(status);
    triggerRef.current?.focus();
  }
  async function run(action: () => Promise<void>, done: string) {
    if (busy || !context) return;
    setBusy(true);
    setError(null);
    try { await action(); close(done); }
    catch (failure) { setError(failure instanceof Error ? failure.message : SAVE_ERROR); }
    finally { setBusy(false); }
  }
  function onPanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") { event.stopPropagation(); close(); }
  }

  return <div className={styles.root} data-open={open || undefined}>
    <button ref={triggerRef} type="button" className={styles.trigger} data-flagged={existing ? "" : undefined} aria-expanded={open} aria-controls={open ? `${id}-panel` : undefined} title={existing ? undefined : `Flag ${label} as wrong or confusing`} onClick={() => open ? close() : show()}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2.5v7M5 9.5l2.6 4.2c.9 0 1.6-.8 1.6-1.7V10h3.1c.9 0 1.5-.8 1.3-1.6l-1.1-4.7c-.2-.7-.8-1.2-1.5-1.2H5M5 2.5H2.5v7H5" /></svg>
      <span className={existing ? undefined : styles.visuallyHidden}>{existing ? `Flagged as ${existing.reason}` : `Flag ${label}`}<span className={styles.visuallyHidden}>{existing ? ", edit flag" : " as wrong or confusing"}</span></span>
    </button>
    <span role="status" className={styles.status}>{message}</span>
    {open && <div id={`${id}-panel`} role="group" aria-labelledby={`${id}-title`} className={styles.panel} onKeyDown={onPanelKeyDown}>
      <p id={`${id}-title`} className={styles.title}>What’s the problem with this {label}?</p>
      <fieldset className={styles.reasons}>
        <legend className={styles.visuallyHidden}>Reason</legend>
        {REASONS.map((option, index) => <label key={option.value} className={styles.reason}>
          <input ref={index === checkedIndex ? firstFieldRef : undefined} type="radio" name={`${id}-reason`} value={option.value} checked={reason === option.value} onChange={() => setReason(option.value)} />
          <span>{option.label}</span>
        </label>)}
      </fieldset>
      <label htmlFor={`${id}-note`} className={styles.fieldLabel}>Note <span className={styles.hint}>(optional)</span></label>
      <textarea id={`${id}-note`} className={styles.textarea} rows={2} maxLength={FLAG_NOTE_MAX} value={note} aria-describedby={`${id}-count`} onChange={(event) => setNote(event.target.value)} />
      <p id={`${id}-count`} className={styles.hint}>{note.length} / {FLAG_NOTE_MAX} characters. Say what’s off; there’s no need to paste the paper or your answer.</p>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={busy || reason === null} onClick={() => { if (reason) void run(() => context.save(item, reason, note), existing ? "Flag updated." : "Flag saved. Thank you."); }}>{busy ? "Saving…" : existing ? "Update flag" : "Save flag"}</button>
        <button type="button" className={styles.secondary} disabled={busy} onClick={() => close()}>Cancel</button>
        {existing && <button type="button" className={styles.quiet} disabled={busy} onClick={() => void run(() => context.remove(item), "Flag removed.")}>Remove flag</button>}
      </div>
    </div>}
  </div>;
}
