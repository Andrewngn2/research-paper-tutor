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

test("one interface face: Plex Sans and Plex Mono are gone, Geist Mono is not preloaded (T0134)", () => {
  assert.ok(!existsSync(new URL("../src/app/fonts/plex-sans.ts", import.meta.url)));
  assert.ok(!existsSync(new URL("../src/app/fonts/plex-mono.ts", import.meta.url)));
  assert.match(read("src/app/fonts/geist-mono.ts"), /Geist_Mono\(\{[^}]*preload: false/);
});

test("public pages do not preload Newsreader italic", () => {
  assert.doesNotMatch(read("src/app/fonts/newsreader.ts"), /italic/);
  assert.match(read("src/app/dashboard/layout.tsx"), /Newsreader\(\{[^}]*style: \["normal", "italic"\]/);
});

test("the root layout declares only Geist, so guide pages preload only Geist (T0116, F154)", () => {
  assert.doesNotMatch(rootLayout, /next\/font\/google/);
  for (const page of ["src/app/how-it-works/page.tsx", "src/app/how-to-read-a-research-paper/page.tsx", "src/app/how-to-understand-an-arxiv-paper/page.tsx", "src/app/data-handling/page.tsx"]) {
    assert.doesNotMatch(read(page), /fonts\/|next\/font/, page);
  }
  assert.match(read("src/app/page.tsx"), /className=\{newsreader\.variable\}/);
  assert.match(read("src/app/login/page.tsx"), /auth-page \$\{newsreader\.variable\}/);
});

test("AuthNav loads the Supabase client with a dynamic import", () => {
  const authNav = read("src/components/auth-nav.tsx");
  assert.doesNotMatch(authNav, /^import .*supabase/m);
  assert.match(authNav, /await import\("\.\.\/lib\/supabase-auth"\)/);
});
