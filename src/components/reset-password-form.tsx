"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AUTH_CONFIG_MESSAGE } from "../lib/auth-feedback";
import { createAuthBrowserClient, isAuthConfigured } from "../lib/supabase-auth";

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
    const supabase = createAuthBrowserClient();
    if (!supabase) return;
    setBusy(true);
    setMessage(null);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/auth/confirm?flow=recovery`,
      });
      setMessageType(error ? "error" : "success");
      setMessage(error
        ? error.status === 429 ? "Too many requests. Wait a little and try again." : "We could not send a reset email right now. Try again later."
        : "If an account uses that email, check your inbox or spam folder for a password reset link. Open it in this browser on this device.");
    } catch {
      setMessageType("error");
      setMessage("We could not send a reset email right now. Try again later.");
    } finally {
      setBusy(false);
    }
  }

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password !== confirmedPassword) {
      setMessageType("error");
      setMessage("The passwords do not match.");
      return;
    }
    const supabase = createAuthBrowserClient();
    if (!supabase) return;
    setBusy(true);
    setMessage(null);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setMessageType("error");
        setMessage(error.code === "weak_password" ? "Choose a stronger password and try again." : "We could not update your password. Request a new reset link and try again.");
      } else {
        setPassword("");
        setConfirmedPassword("");
        router.replace("/dashboard");
        router.refresh();
      }
    } catch {
      setMessageType("error");
      setMessage("We could not update your password. Try again later.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-card">
      <p className="auth-kicker">Your account</p>
      <h1>{canUpdate ? "Set a new password." : "Reset your password."}</h1>
      <p className="auth-intro">{canUpdate ? "Choose a new password for your account." : "Enter your email and we’ll send a reset link."}</p>
      {!configured && <p className="auth-message auth-message--error" role="alert">{AUTH_CONFIG_MESSAGE}</p>}
      {ready && !checking && !canUpdate && !linkFailed && <p className="auth-message auth-message--error" role="alert">Your reset session is no longer available. Request a new link.</p>}
      {message && <p className={`auth-message auth-message--${messageType}`} role="status">{message}</p>}
      {checking ? <p className="auth-intro">Checking your reset link…</p> : canUpdate ? (
        <form onSubmit={updatePassword}>
          <label htmlFor="reset-password">New password</label>
          <input id="reset-password" type="password" autoComplete="new-password" minLength={6} required value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} />
          <label htmlFor="reset-password-confirm">Confirm new password</label>
          <input id="reset-password-confirm" type="password" autoComplete="new-password" minLength={6} required value={confirmedPassword} onChange={(event) => setConfirmedPassword(event.target.value)} disabled={busy} />
          <button className="auth-submit" type="submit" disabled={busy}>{busy ? "Please wait…" : "Update password"}<span aria-hidden="true">↗</span></button>
        </form>
      ) : (
        <form onSubmit={requestReset}>
          <label htmlFor="reset-email">Email address</label>
          <input id="reset-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy || !configured} />
          <button className="auth-submit" type="submit" disabled={busy || !configured}>{busy ? "Please wait…" : "Send reset link"}<span aria-hidden="true">↗</span></button>
        </form>
      )}
      <Link className="auth-continue" href="/login">Back to log in <span aria-hidden="true">↗</span></Link>
    </div>
  );
}
