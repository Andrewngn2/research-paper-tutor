"use client";

import { useEffect } from "react";

/**
 * The last resort: shown when the root layout itself fails, so it brings its own <html>, <body> and styles and
 * depends on nothing else in the app (fonts, stylesheets and components may be what broke).
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <html lang="en">
      <head><title>HUGRPT couldn’t load</title></head>
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", padding: 24, background: "#141414", color: "#ecebe6", fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif" }}>
        <main style={{ maxWidth: 520 }}>
          <h1 style={{ margin: "0 0 12px", fontSize: 32, fontWeight: 400, letterSpacing: "-0.02em", lineHeight: 1.15 }}>HUGRPT couldn’t load</h1>
          <p style={{ margin: "0 0 24px", color: "#b9b8b2", fontSize: 17, lineHeight: 1.6 }}>Work already saved to your account is safe. Reload to try again; if it keeps happening, the app may be briefly down.</p>
          <div style={{ display: "flex", gap: 20, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" onClick={reset} style={{ minHeight: 44, padding: "0 18px", border: 0, borderRadius: 8, background: "#ecebe6", color: "#141414", font: "inherit", fontSize: 16, cursor: "pointer" }}>Try again</button>
            {/* A full page load on purpose: the app's own navigation may be what failed. */}
            <button type="button" onClick={() => window.location.assign(new URL("/", window.location.origin).href)} style={{ padding: 0, border: 0, background: "none", color: "#b9b8b2", font: "inherit", fontSize: 16, textDecoration: "underline", cursor: "pointer" }}>HUGRPT home</button>
          </div>
          {error.digest && <p style={{ marginTop: 24, color: "#8e8d88", fontSize: 13 }}>Reference: <code>{error.digest}</code></p>}
        </main>
      </body>
    </html>
  );
}
