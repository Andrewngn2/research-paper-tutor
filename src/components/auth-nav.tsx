"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { authErrorMessage } from "../lib/auth-feedback";
import { createAuthBrowserClient } from "../lib/supabase-auth";
import { parseThemePreference, THEME_PREFERENCES, THEME_STORAGE_KEY, type ThemePreference } from "../lib/theme";

export default function AuthNav({ variant = "link" }: { variant?: "link" | "menu" }) {
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const supabase = createAuthBrowserClient();
    if (!supabase) return;
    let active = true;
    const refresh = async () => {
      try {
        const { data, error: authError } = await supabase.auth.getUser();
        if (active) {
          setEmail(authError ? null : (data.user?.email ?? null));
          if ((authError || !data.user) && window.location.pathname.startsWith("/dashboard")) router.replace("/login?next=%2Fdashboard");
        }
      } catch {
        if (active) {
          setEmail(null);
          if (window.location.pathname.startsWith("/dashboard")) router.replace("/login?next=%2Fdashboard");
        }
      }
    };
    void refresh();
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
      window.setTimeout(() => void refresh(), 0);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [router]);

  async function signOut() {
    const supabase = createAuthBrowserClient();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    try {
      const { error: authError } = await supabase.auth.signOut({ scope: "local" });
      if (authError) {
        setError(authErrorMessage("signout", authError));
      } else {
        setEmail(null);
        router.replace("/login");
        router.refresh();
      }
    } catch {
      setError(authErrorMessage("signout", null));
    } finally {
      setBusy(false);
    }
  }

  if (!email) return <Link className="auth-nav-link" href="/login">Log in</Link>;
  if (variant === "menu") return <AccountMenu email={email} busy={busy} error={error} onSignOut={signOut} />;
  return (
    <div className="auth-nav-account">
      <span className="auth-nav-email" title={email}>Signed in as {email}</span>
      <button type="button" onClick={signOut} disabled={busy}>Sign out</button>
      {error && <span className="auth-nav-error" role="alert">{error}</span>}
    </div>
  );
}

/** GitHub-style avatar menu: a disclosure button with links to existing account destinations only. */
function AccountMenu({ email, busy, error, onSignOut }: { email: string; busy: boolean; error: string | null; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<ThemePreference>(readThemePreference);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") { setOpen(false); button.current?.focus(); }
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <div className="account-menu" ref={root}>
      <button ref={button} type="button" className="account-avatar" aria-expanded={open} aria-controls={menuId} aria-label={`Account menu for ${email}`} onClick={() => setOpen((current) => !current)}>
        <span aria-hidden="true">{email.charAt(0).toUpperCase()}</span>
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3" /></svg>
      </button>
      <div id={menuId} className="account-menu-panel" hidden={!open}>
        <p className="account-menu-identity">Signed in as<strong title={email}>{email}</strong></p>
        <div className="account-menu-theme" role="group" aria-label="Appearance">
          <span>Theme</span>
          <div>
            {THEME_PREFERENCES.map((option) => (
              <button key={option} type="button" aria-pressed={theme === option} onClick={() => { setTheme(option); applyThemePreference(option); }}>
                {option === "system" ? "Auto" : option === "light" ? "Light" : "Dark"}
              </button>
            ))}
          </div>
        </div>
        <ul>
          <li><Link href="/dashboard/profile" onClick={() => setOpen(false)}>Your profile</Link></li>
          <li><Link href="/login?mode=reset" onClick={() => setOpen(false)}>Change password</Link></li>
          <li><Link href="/data-handling" onClick={() => setOpen(false)}>Data and privacy</Link></li>
          <li><Link href="/" onClick={() => setOpen(false)}>Research Paper Tutor home</Link></li>
        </ul>
        <button type="button" className="account-menu-signout" onClick={onSignOut} disabled={busy}>{busy ? "Signing out…" : "Sign out"}</button>
      </div>
      {error && <span className="auth-nav-error" role="alert">{error}</span>}
    </div>
  );
}

function readThemePreference(): ThemePreference {
  try { return parseThemePreference(localStorage.getItem(THEME_STORAGE_KEY)); } catch { return "system"; }
}

function applyThemePreference(preference: ThemePreference) {
  if (preference === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = preference;
  try {
    if (preference === "system") localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch { /* The choice still applies for this page view. */ }
}
