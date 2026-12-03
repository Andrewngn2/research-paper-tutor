"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { authErrorMessage } from "../lib/auth-feedback";
import { parseThemePreference, THEME_STORAGE_KEY, type ThemePreference } from "../lib/theme";

const WORKSPACE_THEMES: readonly ThemePreference[] = ["dark", "light"];

/** Loads the Supabase client on demand, after the page has rendered, so it is not in the public pages' first JavaScript. */
async function loadAuthClient() {
  try {
    const { createAuthBrowserClient } = await import("../lib/supabase-auth");
    return createAuthBrowserClient();
  } catch {
    return null;
  }
}

export default function AuthNav({ variant = "link" }: { variant?: "link" | "menu" }) {
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void loadAuthClient().then((supabase) => {
      if (!supabase || !active) return;
      const refresh = async () => {
        try {
          // Verified locally against the project's signing keys, so a page load or token refresh sends no Auth request (T0124).
          const { data, error: authError } = await supabase.auth.getClaims();
          const claims = authError ? null : (data?.claims ?? null);
          if (active) {
            setEmail(claims?.email || null);
            if (!claims && window.location.pathname.startsWith("/dashboard")) router.replace("/login?next=%2Fdashboard");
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
      unsubscribe = () => subscription.unsubscribe();
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [router]);

  async function signOut() {
    const supabase = await loadAuthClient();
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
  // While closing, the panel plays its exit back into the trigger before it is hidden.
  const [closing, setClosing] = useState(false);
  const [theme, setTheme] = useState<ThemePreference>(readThemePreference);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  function close() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setOpen(false);
    else setClosing(true);
  }

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) close();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") { close(); button.current?.focus(); }
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <div className="account-menu" ref={root}>
      <button ref={button} type="button" className="account-avatar" aria-expanded={open} aria-controls={menuId} aria-label={`Account menu for ${email}`} onClick={() => { if (open) close(); else { setClosing(false); setOpen(true); } }}>
        <span aria-hidden="true">{email.charAt(0).toUpperCase()}</span>
        <span className="account-avatar-email" aria-hidden="true">{email}</span>
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 7.5 6 4.5l3 3" /></svg>
      </button>
      <div id={menuId} className="account-menu-panel" hidden={!open} data-closing={closing || undefined} onAnimationEnd={() => { if (closing) { setClosing(false); setOpen(false); } }}>
        <p className="account-menu-identity">Signed in as<strong title={email}>{email}</strong></p>
        <div className="account-menu-theme" role="group" aria-label="Appearance">
          <span>Theme</span>
          <div>
            {/* The workspace is dark unless you choose Light, so no saved choice ("system") reads as Dark. */}
            {WORKSPACE_THEMES.map((option) => (
              <button key={option} type="button" aria-pressed={theme === option || (option === "dark" && theme === "system")} onClick={() => { setTheme(option); applyThemePreference(option); }}>
                {option === "light" ? "Light" : "Dark"}
              </button>
            ))}
          </div>
        </div>
        <ul>
          <li><Link href="/dashboard/profile" onClick={() => setOpen(false)}>Your profile</Link></li>
          <li><Link href="/login?mode=reset" onClick={() => setOpen(false)}>Change password</Link></li>
          <li><Link href="/data-handling" onClick={() => setOpen(false)}>Data and privacy</Link></li>
          <li><Link href="/" onClick={() => setOpen(false)}>HUGRPT home</Link></li>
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
