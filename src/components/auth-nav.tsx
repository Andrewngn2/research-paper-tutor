"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { authErrorMessage } from "../lib/auth-feedback";
import { createAuthBrowserClient } from "../lib/supabase-auth";

export default function AuthNav() {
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
          if ((authError || !data.user) && window.location.pathname === "/dashboard") router.replace("/login?next=%2Fdashboard");
        }
      } catch {
        if (active) {
          setEmail(null);
          if (window.location.pathname === "/dashboard") router.replace("/login?next=%2Fdashboard");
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
  return (
    <div className="auth-nav-account">
      <span className="auth-nav-email" title={email}>Signed in as {email}</span>
      <button type="button" onClick={signOut} disabled={busy}>Sign out</button>
      {error && <span className="auth-nav-error" role="alert">{error}</span>}
    </div>
  );
}
