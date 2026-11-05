import assert from "node:assert/strict";
import { test } from "node:test";
import { parseThemePreference, THEME_BOOTSTRAP_SCRIPT } from "../src/lib/theme.ts";

test("theme preference falls back to system for missing or unknown values", () => {
  assert.equal(parseThemePreference("dark"), "dark");
  assert.equal(parseThemePreference("light"), "light");
  assert.equal(parseThemePreference("system"), "system");
  assert.equal(parseThemePreference(null), "system");
  assert.equal(parseThemePreference("<script>"), "system");
  assert.match(THEME_BOOTSTRAP_SCRIPT, /^try\{/);
});
