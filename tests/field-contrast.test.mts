import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * WCAG 1.4.11: form field borders need 3:1 against what is next to them. Reads --ws-field-border and the workspace
 * surfaces a field can sit on from workspace.css, in both themes, so a palette edit that breaks the ratio fails here.
 */

const css = readFileSync(new URL("../src/app/workspace.css", import.meta.url), "utf8");
const SURFACES = ["--ws-bg", "--ws-sidebar", "--ws-surface", "--ws-sunken", "--ws-hover"] as const;

function token(block: string, name: string) {
  const match = block.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})\\b`, "i"));
  assert.ok(match, `${name} is missing or not a 6-digit hex colour`);
  return match[1];
}

function luminance(hex: string) {
  const [r, g, b] = (hex.slice(1).match(/../g) ?? []).map((pair) => {
    const channel = parseInt(pair, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const themes = {
  dark: css.slice(css.indexOf(".dashboard, .auth-page {"), css.indexOf(":root[data-theme=\"light\"]")),
  light: css.slice(css.indexOf(":root[data-theme=\"light\"]"), css.indexOf("/* The page behind the workspace")),
};

for (const [theme, block] of Object.entries(themes)) {
  test(`field borders reach 3:1 on every ${theme} surface`, () => {
    const border = token(block, "--ws-field-border");
    for (const surface of SURFACES) {
      const ratio = contrast(border, token(block, surface));
      assert.ok(ratio >= 3, `${theme} ${border} on ${surface} is ${ratio.toFixed(2)}:1`);
    }
  });
}

test("the contrast formula matches known WCAG values", () => {
  assert.equal(contrast("#000000", "#ffffff").toFixed(1), "21.0");
  assert.equal(contrast("#3b3b3b", "#1d1d1d").toFixed(2), "1.50");
});
