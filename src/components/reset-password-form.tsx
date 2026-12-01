"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AUTH_CONFIG_MESSAGE } from "../lib/auth-feedback";
import { createAuthBrowserClient, isAuthConfigured } from "../lib/supabase-auth";

/** The field an error message is about: it is marked invalid, described by the message, and focused. Errors from
 * requesting a reset link are about no single field (the email is only checked by the browser). */
type Field = "password" | "confirm";

export default function ResetPasswordForm({ ready, linkFailed }: { ready: boolean; linkFailed: boolean }) {
  const router = useRouter();
  const configured = isAuthConfigured();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmedPassword, setConfirmedPassword] = useState("");
  const [canUpdate, setCanUpdate] = useState(false);
  const [checking, setChecking] = useState(ready && configured);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(linkFailed ? "That reset link could not be completed. Request a new one, then open it in the same browser and device." : null);
  const [messageType, setMessageType] = useState<"error" | "success">("error");
  const [errorField, setErrorField] = useState<Field | null>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const confirmInput = useRef<HTMLInputElement>(null);
  // Set with an error; the field is focused after the render that ties the message to it, so it is read on focus.
  const focusField = useRef<Field | null>(null);

  useEffect(() => {
    const field = focusField.current;
    if (!field) return;
    focusField.current = null;
    (field === "password" ? passwordInput : confirmInput).current?.focus();
  });

  function showError(text: string, field: Field | null) {
    setMessageType("error");
    setMessage(text);
    setErrorField(field);
    focusField.current = field;
  }

  /** Props tying a field to the current error, if the error is about that field. */
  function errorProps(field: Field) {
    return { "aria-invalid": errorField === field || undefined, "aria-describedby": errorField === field ? "reset-message" : undefined };
  }

  useEffect(() => {
    if (!ready) return;
    const supabase = createAuthBrowserClient();
    if (!supabase) return;
    let active = true;
    void supabase.auth.getUser().then(({ data, error }) => {
      if (!active) return;
      setCanUpdate(!error && Boolean(data.user) && !data.user?.is_anonymous);
      setChecking(false);
    }).catch(() => {
      if (active) setChecking(false);
    });
    return () => { active = false; };
  }, [ready]);

  async function requestReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The submit button stays focusable while busy (aria-disabled), so a second press is ignored here.
    if (busy) return;
    const supabase = createAuthBrowserClient();
    if (!supabase) return;
    setBusy(true);
    setMessage(null);
    setErrorField(null);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/auth/confirm?flow=recovery`,
      });
      if (error) showError(error.status === 429 ? "Too many requests. Wait a little and try again." : "We could not send a reset email right now. Try again later.", null);
      else {
        setMessageType("success");
        setMessage("If an account uses that email, check your inbox or spam folder for a password reset link. Open it in this browser on this device.");
      }
    } catch {
      showError("We could not send a reset email right now. Try again later.", null);
    } finally {
      setBusy(false);
    }
  }

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (password !== confirmedPassword) {
      showError("The passwords do not match.", "confirm");
      return;
    }
    const supabase = createAuthBrowserClient();
    if (!supabase) return;
    setBusy(true);
    setMessage(null);
    setErrorField(null);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        if (error.code === "weak_password") showError("Choose a stronger password and try again.", "password");
        else showError("We could not update your password. Request a new reset link and try again.", null);
      } else {
        setPassword("");
        setConfirmedPassword("");
        router.replace("/dashboard");
        router.refresh();
      }
    } catch {
      showError("We could not update your password. Try again later.", null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-card">
      <h1>{canUpdate ? "Set a new password." : "Reset your password."}</h1>
      <p className="auth-intro">{canUpdate ? "Choose a new password for your account." : "Enter your email and we’ll send a reset link."}</p>
      {!configured && <p className="auth-message auth-message--error" role="alert">{AUTH_CONFIG_MESSAGE}</p>}
      {ready && !checking && !canUpdate && !linkFailed && <p className="auth-message auth-message--error" role="alert">Your reset session is no longer available. Request a new link.</p>}
      {/* The live region stays mounted so a new message is announced; the message itself comes and goes inside it. */}
      <div role="status">
        {message && <p id="reset-message" className={`auth-message auth-message--${messageType}`}>{message}</p>}
      </div>
      {/* While a request runs the fields are read-only and the button aria-disabled, so keyboard focus stays put. */}
      {checking ? <p className="auth-intro">Checking your reset link…</p> : canUpdate ? (
        <form onSubmit={updatePassword}>
          <label htmlFor="reset-password">New password</label>
          <input ref={passwordInput} id="reset-password" type="password" autoComplete="new-password" minLength={6} required value={password}
            onChange={(event) => { setPassword(event.target.value); if (errorField === "password") setErrorField(null); }} readOnly={busy} {...errorProps("password")} />
          <label htmlFor="reset-password-confirm">Confirm new password</label>
          <input ref={confirmInput} id="reset-password-confirm" type="password" autoComplete="new-password" minLength={6} required value={confirmedPassword}
            onChange={(event) => { setConfirmedPassword(event.target.value); if (errorField === "confirm") setErrorField(null); }} readOnly={busy} {...errorProps("confirm")} />
          <button className="auth-submit" type="submit" aria-disabled={busy || undefined}>{busy ? "Please wait…" : "Update password"}</button>
        </form>
      ) : (
        <form onSubmit={requestReset}>
          <label htmlFor="reset-email">Email address</label>
          <input id="reset-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} readOnly={busy} disabled={!configured} />
          <button className="auth-submit" type="submit" disabled={!configured} aria-disabled={busy || undefined}>{busy ? "Please wait…" : "Send reset link"}</button>
        </form>
      )}
      <Link className="auth-continue" href="/login">Back to log in</Link>
    </div>
  );
}
