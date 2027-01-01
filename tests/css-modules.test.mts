import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

// Lint, types and the build all accept `styles.button` when the stylesheet has no `.button`: the element just renders
// as a bare browser control. These tests are what notices a deleted rule or a mistyped token.

const src = path.join(import.meta.dirname, "../src");
const files = readdirSync(src, { recursive: true, encoding: "utf8" }).map((file) => path.join(src, file));
const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

test("every CSS module class a component uses exists in its stylesheet", () => {
  const missing: string[] = [];
  let checked = 0;
  for (const file of files.filter((name) => name.endsWith(".tsx"))) {
    const source = readFileSync(file, "utf8");
    const imports = [...source.matchAll(/import (\w+) from "([^"]+\.module\.css)"/g)].map(([, name, specifier]) => ({ name, sheet: path.join(path.dirname(file), specifier) }));
    // The session bar shares its styles under another name instead of by a direct import.
    if (/import \{[^}]*\bbarStyles\b[^}]*\}/.test(source)) imports.push({ name: "barStyles", sheet: path.join(src, "components/harness/session-bar.module.css") });
    for (const { name, sheet } of imports) {
      const defined = new Set([...withoutComments(readFileSync(sheet, "utf8")).matchAll(/\.([A-Za-z_][\w-]*)/g)].map((match) => match[1]));
      for (const [, used] of source.matchAll(new RegExp(`\\b${name}\\.(\\w+)`, "g"))) {
        checked += 1;
        if (!defined.has(used)) missing.push(`${path.relative(src, file)}: .${used} is not in ${path.relative(src, sheet)}`);
      }
    }
  }
  assert.ok(checked > 100, "the scan found the components' styles");
  assert.deepEqual([...new Set(missing)], []);
});

test("every --ws- token a stylesheet reads is defined", () => {
  const css = files.filter((name) => name.endsWith(".css")).map((name) => withoutComments(readFileSync(name, "utf8"))).join("\n");
  const defined = new Set([...css.matchAll(/(--ws-[\w-]+)\s*:/g)].map((match) => match[1]));
  const used = new Set([...css.matchAll(/var\((--ws-[\w-]+)/g)].map((match) => match[1]));
  assert.deepEqual([...used].filter((token) => !defined.has(token)), []);
});
