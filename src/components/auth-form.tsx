"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AUTH_CONFIG_MESSAGE, authErrorMessage, validateAuthInput } from "../lib/auth-feedback";
import { createAuthBrowserClient, isAuthConfigured } from "../lib/supabase-auth";

type Mode = "login" | "signup";
/** The field an error message is about: it is marked invalid, described by the message, and focused. */
type Field = "email" | "password";

/** Which field a sign-in or sign-up error is about. Other errors (rate limits, outages) belong to no single field. */
function errorFieldFor(code: string | undefined): Field | null {
  if (code === "email_not_confirmed") return "email";
  if (code === "invalid_credentials" || code === "weak_password") return "password";
  return null;
}

export default function AuthForm({ confirmationFailed, authUnavailable, returnTo }: { confirmationFailed: boolean; authUnavailable: boolean; returnTo: "/dashboard" | null }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(confirmationFailed
    ? "That confirmation link could not be used. Try logging in or signing up again."
    : authUnavailable ? "Account access is temporarily unavailable. Try again later." : null);
  const [messageType, setMessageType] = useState<"error" | "success">("error");
  const [errorField, setErrorField] = useState<Field | null>(null);
  const [busy, setBusy] = useState(false);
  const configured = isAuthConfigured();
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  // Set with an error; the field is focused after the render that ties the message to it, so it is read on focus.
  const focusField = useRef<Field | null>(null);

  useEffect(() => {
    const field = focusField.current;
    if (!field) return;
    focusField.current = null;
    (field === "email" ? emailInput : passwordInput).current?.focus();
  });

  function changeMode(next: Mode) {
    setMode(next);
    setPassword("");
    setMessage(null);
    setMessageType("error");
    setErrorField(null);
  }

  function showError(text: string, field: Field | null) {
    setMessageType("error");
    setMessage(text);
    setErrorField(field);
    focusField.current = field;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The submit button stays focusable while busy (aria-disabled), so a second press is ignored here.
    if (busy) return;
    setMessage(null);
    setMessageType("error");
    setErrorField(null);
    const validationError = validateAuthInput(email, password);
    if (validationError) {
      // The first field to fix: an empty email, else an empty password, else the email's format.
      showError(validationError, email.trim() && !password ? "password" : "email");
      return;
    }
    const supabase = createAuthBrowserClient();
    if (!supabase) {
      showError(AUTH_CONFIG_MESSAGE, null);
      return;
    }

    setBusy(true);
    try {
      if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: `${window.location.origin}/auth/confirm` },
        });
        setPassword("");
        if (error) {
          showError(authErrorMessage("signup", error), errorFieldFor(error.code));
        } else if (data.session) {
          router.push(returnTo ?? "/dashboard");
          router.refresh();
        } else {
          setMessageType("success");
          setMessage("Check your email for a confirmation link to finish signing up.");
        }
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        setPassword("");
        if (error || !data.session) {
          showError(authErrorMessage("login", error), errorFieldFor(error?.code));
        } else {
          router.push(returnTo ?? "/dashboard");
          router.refresh();
        }
      }
    } catch {
      setPassword("");
      showError(authErrorMessage(mode, null), null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-card">
      <h1>{mode === "login" ? "Welcome back." : "Begin here."}</h1>
      <p className="auth-intro">{mode === "login" ? "Log in with your email and password." : "Create an account with your email and password."}</p>
      <p className="auth-scope">HUGRPT is an invite-only beta for adults aged 18 or older. Use the email address your invitation was sent to.</p>

      <div className="auth-mode" role="group" aria-label="Account action">
        <button type="button" aria-pressed={mode === "login"} onClick={() => changeMode("login")}>Log in</button>
        <button type="button" aria-pressed={mode === "signup"} onClick={() => changeMode("signup")}>Create an account</button>
      </div>

      {!configured && <p className="auth-message auth-message--error" role="alert">{AUTH_CONFIG_MESSAGE}</p>}
      {/* The live region stays mounted so a new message is announced; the message itself comes and goes inside it. */}
      <div role="status">
        {message && <p id="auth-message" className={`auth-message auth-message--${messageType}`}>{message}</p>}
      </div>

      {/* While a request runs the fields are read-only and the button aria-disabled, so keyboard focus stays put. */}
      <form onSubmit={submit}>
        <label htmlFor="auth-email">Email address</label>
        <input ref={emailInput} id="auth-email" name="email" type="email" autoComplete="email" required value={email}
          onChange={(event) => { setEmail(event.target.value); if (errorField === "email") setErrorField(null); }}
          readOnly={busy} disabled={!configured} aria-invalid={errorField === "email" || undefined} aria-describedby={errorField === "email" ? "auth-message" : undefined} />
        <label htmlFor="auth-password">Password</label>
        <input ref={passwordInput} id="auth-password" name="password" type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} required value={password}
          onChange={(event) => { setPassword(event.target.value); if (errorField === "password") setErrorField(null); }}
          readOnly={busy} disabled={!configured} aria-invalid={errorField === "password" || undefined} aria-describedby={errorField === "password" ? "auth-message" : undefined} />
        <button className="auth-submit" type="submit" disabled={!configured} aria-disabled={busy || undefined}>{busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}</button>
      </form>

      <Link className="auth-continue" href="/login?mode=reset">Forgot your password?</Link>

    </div>
  );
}
