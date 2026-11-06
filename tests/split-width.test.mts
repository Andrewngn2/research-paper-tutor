import assert from "node:assert/strict";
import test from "node:test";
import { clampSplit, parseSplitWidth } from "../src/lib/split-width.ts";

test("clampSplit keeps the passage pane between 30% and 70%", () => {
  assert.equal(clampSplit(10), 30);
  assert.equal(clampSplit(85), 70);
  assert.equal(clampSplit(52.5), 52.5);
});

test("clampSplit falls back to 50 for a non-number", () => {
  assert.equal(clampSplit(NaN), 50);
});

test("parseSplitWidth reads a stored width and falls back to 50", () => {
  assert.equal(parseSplitWidth("42"), 42);
  assert.equal(parseSplitWidth("95"), 70);
  assert.equal(parseSplitWidth(null), 50);
  assert.equal(parseSplitWidth(""), 50);
  assert.equal(parseSplitWidth("wide"), 50);
});
