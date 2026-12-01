import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

/*
 * T0099: the root layout's fonts are preloaded on every page, so it must stay light, and the public nav must not pull
 * the Supabase client into the first JavaScript. Measured sizes are in docs/verification/T0099.md.
 */

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const rootLayout = read("src/app/layout.tsx");

test("Geist is served as woff2 and the TTF is gone", () => {
  assert.match(rootLayout, /Geist-Variable\.woff2/);
  assert.doesNotMatch(rootLayout, /\.ttf/);
  assert.ok(existsSync(new URL("../public/fonts/Geist-Variable.woff2", import.meta.url)));
  assert.ok(!existsSync(new URL("../public/fonts/Geist-Variable.ttf", import.meta.url)));
});

test("the unused Pixelify Sans face is removed", () => {
  assert.doesNotMatch(rootLayout, /Pixelify|--font-pixel/);
});

test("public pages preload neither Plex Sans nor Newsreader italic", () => {
  assert.match(rootLayout, /IBM_Plex_Sans\(\{[^}]*preload: false/);
  assert.doesNotMatch(rootLayout, /Newsreader\(\{[^}]*italic/);
  assert.match(read("src/app/dashboard/layout.tsx"), /Newsreader\(\{[^}]*style: \["normal", "italic"\]/);
});

test("AuthNav loads the Supabase client with a dynamic import", () => {
  const authNav = read("src/components/auth-nav.tsx");
  assert.doesNotMatch(authNav, /^import .*supabase/m);
  assert.match(authNav, /await import\("\.\.\/lib\/supabase-auth"\)/);
});
