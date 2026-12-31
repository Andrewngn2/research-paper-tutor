"use client";

import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { isImeComposing } from "../../lib/ime-enter";
import styles from "./harness.module.css";

type Props = {
  id: string;
  /** Read by screen readers; the placeholder is only a hint. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  placeholder: string;
  sendLabel: string;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  maxLength?: number;
  /** A request is running: the send button becomes a spinner, or Stop when `onStop` is given. */
  busy?: boolean;
  onStop?: () => void;
  canSend: boolean;
  readOnly?: boolean;
  /** Attachments shown above the text. */
  attached?: ReactNode;
  /** Chips on the bottom row, left of the send button. */
  controls?: ReactNode;
  tone?: "answer";
  describedBy?: string;
  invalid?: boolean;
  inputMode?: "text" | "url";
};

/** The one place to type. Enter sends and Shift+Enter adds a line, except while an IME is composing a word. */
export default function Composer({ id, label, value, onChange, onSubmit, placeholder, sendLabel, inputRef, maxLength, busy = false, onStop, canSend, readOnly, attached, controls, tone, describedBy, invalid, inputMode }: Props) {
  const stoppable = busy && onStop !== undefined;
  const blocked = !stoppable && (busy || !canSend);
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || isImeComposing(event.nativeEvent)) return;
    event.preventDefault();
    if (!busy && canSend) onSubmit();
  }
  return <form
    noValidate
    className={styles.composer}
    data-tone={tone}
    onSubmit={(event) => { event.preventDefault(); if (stoppable) onStop(); else if (!blocked) onSubmit(); }}
    onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.querySelector("textarea")?.focus(); }}
  >
    {attached}
    <label htmlFor={id} className={styles.visuallyHidden}>{label}</label>
    <textarea
      id={id}
      ref={inputRef}
      className={styles.input}
      rows={1}
      maxLength={maxLength}
      placeholder={placeholder}
      value={value}
      readOnly={readOnly}
      inputMode={inputMode}
      autoCapitalize={inputMode === "url" ? "none" : undefined}
      spellCheck={inputMode === "url" ? false : undefined}
      autoComplete="off"
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      onChange={(event) => onChange(event.currentTarget.value)}
      onKeyDown={onKeyDown}
    />
    <div className={styles.controls}>
      <div className={styles.controlsStart}>{controls}</div>
      {inputMode !== "url" && <span className={styles.hint} aria-hidden="true">Shift+Enter for a new line</span>}
      <button type="submit" className={styles.send} data-busy={busy || undefined} aria-disabled={blocked || undefined} aria-label={stoppable ? "Stop" : sendLabel}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" /></svg>
        <span className={styles.sendBusy} data-stop={stoppable || undefined} aria-hidden="true"><i /></span>
      </button>
    </div>
  </form>;
}
