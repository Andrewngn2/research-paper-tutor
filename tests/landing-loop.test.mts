import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// T0105 (F152): the landing loop diagram has no pause control, so all of its motion must end within WCAG 2.2.2's
// five seconds of starting, and reduced motion must keep it still.
const css = readFileSync(new URL("../src/app/landing.css", import.meta.url), "utf8");

function rule(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `missing rule ${selector}`);
  return css.slice(start, css.indexOf("}", start));
}

const seconds = (value: string) => Number(value.replace(/s$/, ""));

test("the loop diagram's dot goes round a bounded number of times and stops within five seconds", () => {
  const animation = rule(".lp-loop[data-visible] .lp-loop-runner").match(/animation:\s*lp-orbit\s+([\d.]+s)\s+\S+\s+([\d.]+s)\s+(\S+)/);
  assert.ok(animation, "the runner uses the lp-orbit animation with a duration, delay and iteration count");
  const [, duration, delay, count] = animation;
  assert.notEqual(count, "infinite");
  assert.ok(seconds(delay) + seconds(duration) * Number(count) <= 5, "the orbit ends within 5s of the diagram appearing");

  const draw = rule(".lp-loop[data-visible] .lp-loop-draw").match(/transition:\s*stroke-dashoffset\s+([\d.]+s)/);
  assert.ok(draw && seconds(draw[1]) <= 5, "the circle draws within 5s");
});

test("reduced motion turns off every landing animation", () => {
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduced, /\.lp \*, \.lp \*::before, \.lp \*::after \{ animation: none !important; transition: none !important; \}/);
});
