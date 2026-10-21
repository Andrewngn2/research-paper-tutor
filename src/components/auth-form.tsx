"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AUTH_CONFIG_MESSAGE, authErrorMessage, validateAuthInput } from "../lib/auth-feedback";
import { createAuthBrowserClient, isAuthConfigured } from "../lib/supabase-auth";

type Mode = "login" | "signup";

export default function AuthForm({ confirmationFailed, authUnavailable, returnTo }: { confirmationFailed: boolean; authUnavailable: boolean; returnTo: "/dashboard" | null }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(confirmationFailed
    ? "That confirmation link could not be used. Try logging in or signing up again."
    : authUnavailable ? "Account access is temporarily unavailable. Try again later." : null);
  const [messageType, setMessageType] = useState<"error" | "success">("error");
  const [busy, setBusy] = useState(false);
  const configured = isAuthConfigured();

  function changeMode(next: Mode) {
    setMode(next);
    setPassword("");
    setMessage(null);
    setMessageType("error");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setMessageType("error");
    const validationError = validateAuthInput(email, password);
    if (validationError) {
      setMessage(validationError);
      return;
    }
    const supabase = createAuthBrowserClient();
    if (!supabase) {
      setMessage(AUTH_CONFIG_MESSAGE);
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
          setMessage(authErrorMessage("signup", error));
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
          setMessage(authErrorMessage("login", error));
        } else {
          router.push(returnTo ?? "/dashboard");
          router.refresh();
        }
      }
    } catch {
      setPassword("");
      setMessage(authErrorMessage(mode, null));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-card">
      <p className="auth-kicker">Your account</p>
      <h1>{mode === "login" ? "Welcome back." : "Begin here."}</h1>
      <p className="auth-intro">{mode === "login" ? "Log in with your email and password." : "Create an account with your email and password."}</p>

      <div className="auth-mode" aria-label="Account action">
        <button type="button" aria-current={mode === "login" ? "page" : undefined} onClick={() => changeMode("login")}>Log in</button>
        <button type="button" aria-current={mode === "signup" ? "page" : undefined} onClick={() => changeMode("signup")}>Sign up with email</button>
      </div>

      {!configured && <p className="auth-message auth-message--error" role="alert">{AUTH_CONFIG_MESSAGE}</p>}
      {message && <p className={`auth-message auth-message--${messageType}`} role="status">{message}</p>}

      <form onSubmit={submit}>
        <label htmlFor="auth-email">Email address</label>
        <input id="auth-email" name="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy || !configured} />
        <label htmlFor="auth-password">Password</label>
        <input id="auth-password" name="password" type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} required value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy || !configured} />
        <button className="auth-submit" type="submit" disabled={busy || !configured}>{busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}<span aria-hidden="true">↗</span></button>
      </form>

      <Link className="auth-continue" href="/login?mode=reset">Forgot your password? <span aria-hidden="true">↗</span></Link>

      <p className="auth-scope">Log in to use the learning workspace. New saved attempts sync with your account across devices. Older browser-profile attempts can be claimed from the dashboard.</p>
    </div>
  );
}
