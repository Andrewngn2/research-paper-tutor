import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BRAND_LOGO_ARTWORK, BRAND_NAME } from "../src/lib/brand-logo.ts";

/** Every rectangle in a path of the form "Mx yhWvHh-Wz". */
function rectangles(path: string): { x: number; y: number; w: number; h: number }[] {
  return [...path.matchAll(/M([\d.]+) ([\d.]+)h([\d.]+)v([\d.]+)h-([\d.]+)z/g)].map((m) => {
    assert.equal(m[3], m[5], "each cell closes back to its start");
    return { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) };
  });
}

test("logo artwork stays inside its viewBox and is made only of grid cells", () => {
  for (const [variant, art] of Object.entries(BRAND_LOGO_ARTWORK)) {
    const cells = rectangles(art.path);
    assert.ok(cells.length > 0, variant);
    assert.equal(art.path.replace(/M[\d.]+ [\d.]+h[\d.]+v[\d.]+h-[\d.]+z/g, ""), "", `${variant} has only rectangles`);
    for (const cell of cells) {
      assert.ok(cell.x >= 0 && cell.y >= 0, variant);
      assert.ok(cell.x + cell.w <= art.width + 1e-9, `${variant} cell fits horizontally`);
      assert.ok(cell.y + cell.h <= art.height + 1e-9, `${variant} cell fits vertically`);
    }
  }
});

test("logo proportions match the approved assets", () => {
  assert.equal(BRAND_NAME, "HUGRPT");
  assert.deepEqual([BRAND_LOGO_ARTWORK.mark.width, BRAND_LOGO_ARTWORK.mark.height], [12, 8]);
  assert.deepEqual([BRAND_LOGO_ARTWORK.wordmark.width, BRAND_LOGO_ARTWORK.wordmark.height], [54, 13]);
  assert.deepEqual([BRAND_LOGO_ARTWORK.lockup.width, BRAND_LOGO_ARTWORK.lockup.height], [45.6, 8]);
  // The lockup starts with the mark, unchanged.
  assert.ok(BRAND_LOGO_ARTWORK.lockup.path.startsWith(BRAND_LOGO_ARTWORK.mark.path));
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : /\.(tsx?|css)$/.test(name) ? [path] : [];
  });
}

test("the old product name no longer appears in the app source", () => {
  for (const file of sourceFiles("src")) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /research paper tutor|paper tutor/i, file);
  }
});
