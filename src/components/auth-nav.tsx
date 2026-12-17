"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { PROJECT_ISSUES_URL } from "../lib/project-links";
import { parseThemePreference, THEME_STORAGE_KEY, type ThemePreference } from "../lib/theme";

const WORKSPACE_THEMES: readonly ThemePreference[] = ["dark", "light"];

/**
 * The top-right account control (T0140: a local install has no sign-in). Public pages link into the app; inside the
 * workspace it is a menu with the theme and links.
 */
export default function AuthNav({ variant = "link" }: { variant?: "link" | "menu" }) {
  if (variant === "menu") return <AccountMenu />;
  return <Link className="auth-nav-link" href="/dashboard">Open app</Link>;
}

/** GitHub-style avatar menu: a disclosure button with the theme and links. */
function AccountMenu() {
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
      <button ref={button} type="button" className="account-avatar" aria-expanded={open} aria-controls={menuId} aria-label="Settings menu" onClick={() => { if (open) close(); else { setClosing(false); setOpen(true); } }}>
        <span aria-hidden="true">·</span>
        <span className="account-avatar-email" aria-hidden="true">Settings</span>
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 7.5 6 4.5l3 3" /></svg>
      </button>
      <div id={menuId} className="account-menu-panel" hidden={!open} data-closing={closing || undefined} onAnimationEnd={() => { if (closing) { setClosing(false); setOpen(false); } }}>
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
          <li><Link href="/data-handling" onClick={() => setOpen(false)}>Data and privacy</Link></li>
          <li><a href={PROJECT_ISSUES_URL} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>Report an issue</a></li>
          <li><Link href="/" onClick={() => setOpen(false)}>HUGRPT home</Link></li>
        </ul>
      </div>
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
