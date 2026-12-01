import assert from "node:assert/strict";
import test from "node:test";
import { createPlaybackGate, type PlaybackState } from "../src/components/landing-demo.ts";

function gateWith(initial: Partial<PlaybackState> = {}) {
  const calls: string[] = [];
  const gate = createPlaybackGate(
    { start: () => calls.push("start"), stop: () => calls.push("stop") },
    { onScreen: false, hidden: false, paused: false, ...initial },
  );
  return { gate, calls };
}

test("a demo starts when it scrolls on screen and stops when it leaves", () => {
  const { gate, calls } = gateWith();
  assert.deepEqual(calls, []);
  gate.update({ onScreen: true });
  gate.update({ onScreen: false });
  assert.deepEqual(calls, ["start", "stop"]);
});

test("pausing stops a playing demo and playing starts it again", () => {
  const { gate, calls } = gateWith({ onScreen: true });
  assert.deepEqual(calls, ["start"]);
  gate.update({ paused: true });
  assert.equal(gate.playing, false);
  gate.update({ paused: false });
  assert.deepEqual(calls, ["start", "stop", "start"]);
});

test("a paused demo stays still when it scrolls back on screen or the tab returns", () => {
  const { gate, calls } = gateWith({ onScreen: true, paused: true });
  gate.update({ onScreen: false });
  gate.update({ onScreen: true });
  gate.update({ hidden: true });
  gate.update({ hidden: false });
  assert.deepEqual(calls, []);
});

test("playing an off-screen or hidden-tab demo waits until it can be seen", () => {
  const { gate, calls } = gateWith({ paused: true, hidden: true });
  gate.update({ paused: false });
  gate.update({ onScreen: true });
  assert.deepEqual(calls, []);
  gate.update({ hidden: false });
  assert.deepEqual(calls, ["start"]);
});

test("repeated updates with the same answer do not restart the demo", () => {
  const { gate, calls } = gateWith({ onScreen: true });
  gate.update({ onScreen: true });
  gate.update({ paused: false });
  assert.deepEqual(calls, ["start"]);
});
