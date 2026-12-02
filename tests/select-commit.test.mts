import assert from "node:assert/strict";
import test from "node:test";
import { SELECT_STEP_WINDOW_MS, createSelectCommit } from "../src/lib/select-commit.ts";

function harness() {
  let time = 1_000;
  const committed: string[] = [];
  const shown: (string | null)[] = [];
  const select = createSelectCommit({ commit: (value) => committed.push(value), show: (value) => shown.push(value), now: () => time });
  return { select, committed, shown, advance: (ms: number) => { time += ms; } };
}

test("a pointer or popup choice applies at once (T0112, F147)", () => {
  const { select, committed } = harness();
  select.change("b");
  assert.deepEqual(committed, ["b"]);
});

test("arrowing through a closed select only shows each option, then Enter applies the last one", () => {
  const { select, committed, shown, advance } = harness();
  select.keyDown("ArrowDown"); select.change("b"); advance(400);
  select.keyDown("ArrowDown"); select.change("c");
  assert.deepEqual(committed, []);
  assert.deepEqual(shown, ["b", "c"]);
  select.keyDown("Enter");
  assert.deepEqual(committed, ["c"]);
  assert.deepEqual(shown.at(-1), null);
  select.keyDown("Enter");
  assert.deepEqual(committed, ["c"], "nothing pending, so Enter does nothing more");
});

test("leaving the select applies the shown option; Escape puts the old one back", () => {
  const first = harness();
  first.select.keyDown("ArrowUp"); first.select.change("a"); first.select.blur();
  assert.deepEqual(first.committed, ["a"]);
  const second = harness();
  second.select.keyDown("ArrowDown"); second.select.change("b"); second.select.keyDown("Escape"); second.select.blur();
  assert.deepEqual(second.committed, []);
  assert.deepEqual(second.shown, ["b", null]);
});

test("a change long after an arrow key (a Mac popup opened with the arrow) applies at once", () => {
  const { select, committed, advance } = harness();
  select.keyDown("ArrowDown"); advance(SELECT_STEP_WINDOW_MS + 1); select.change("d");
  assert.deepEqual(committed, ["d"]);
});

test("Home, End and Page keys also step", () => {
  for (const key of ["Home", "End", "PageUp", "PageDown"]) {
    const { select, committed } = harness();
    select.keyDown(key); select.change("z");
    assert.deepEqual(committed, [], key);
  }
});
