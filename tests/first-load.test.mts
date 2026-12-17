import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

/*
 * T0099: the root layout's fonts are preloaded on every page, so it must stay light, and the public nav must not pull
 * the Supabase client into the first JavaScript. Measured sizes are in docs/history/verification/T0099.md.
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

test("only the workspace loads Newsreader (T0143 removed the public pages that used the upright file)", () => {
  assert.ok(!existsSync(new URL("../src/app/fonts/newsreader.ts", import.meta.url)));
  assert.match(read("src/app/dashboard/layout.tsx"), /Newsreader\(\{[^}]*style: \["normal", "italic"\]/);
});

test("the root layout declares only Geist, so the data page preloads only Geist (T0116, F154)", () => {
  assert.doesNotMatch(rootLayout, /next\/font\/google/);
  assert.doesNotMatch(read("src/app/data-handling/page.tsx"), /fonts\/|next\/font/);
});

test("/ opens the workspace and the settings menu needs no account client (T0140, T0143)", () => {
  assert.match(read("src/app/page.tsx"), /redirect\("\/dashboard"\)/);
  const authNav = read("src/components/auth-nav.tsx");
  assert.doesNotMatch(authNav, /supabase/i);
  assert.doesNotMatch(authNav, /href="\/"/);
});
