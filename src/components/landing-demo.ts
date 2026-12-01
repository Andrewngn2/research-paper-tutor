"use client";

import { animate, type JSAnimation } from "animejs";
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";

/*
 * Plays the landing page's product mocks as if someone were using them: a cursor glides (on a gentle arc) to a
 * control, presses it, types, and the mock responds. Each demo is a small async script over its own DOM. Scripts run
 * only while the demo is on screen, loop, and stop when it scrolls away or the reader pauses them. With reduced motion
 * nothing plays and the mock keeps its finished, static markup, which is also what renders on the server.
 */

class DemoStopped extends Error {}

export type Demo = {
  /** The element marked `data-d="<name>"` inside the demo. */
  el: (name: string) => HTMLElement;
  /** Every element marked `data-d="<name>"`. */
  all: (name: string) => HTMLElement[];
  wait: (ms: number) => Promise<void>;
  /** Glides the cursor to the middle of `target` along a shallow arc. */
  point: (target: HTMLElement, options?: { duration?: number; dx?: number; dy?: number }) => Promise<void>;
  /** Presses the cursor and the target (both dip briefly), as a click. */
  click: (target: HTMLElement) => Promise<void>;
  /** Types `text` into `target` one character at a time. */
  type: (target: HTMLElement, text: string, charsPerSecond?: number) => Promise<void>;
  /** Writes `text` out word by word, like a streamed answer. */
  stream: (target: HTMLElement, text: string, wordsPerSecond?: number) => Promise<void>;
  /** Runs an anime.js animation and waits for it to finish. */
  play: (targets: Parameters<typeof animate>[0], params: Parameters<typeof animate>[1]) => Promise<void>;
  hideCursor: () => Promise<void>;
};

function demoApi(root: HTMLElement, cursor: HTMLElement, signal: AbortSignal, running: Set<JSAnimation>): Demo {
  const check = () => { if (signal.aborted) throw new DemoStopped(); };
  // Each step listens for "stop" only while it runs, so a long-looping demo does not pile up listeners.
  const stoppable = (start: (done: () => void) => () => void) => new Promise<void>((resolve, reject) => {
    check();
    let cancel: () => void = () => {};
    const onAbort = () => { cancel(); reject(new DemoStopped()); };
    signal.addEventListener("abort", onAbort, { once: true });
    cancel = start(() => { signal.removeEventListener("abort", onAbort); resolve(); });
  });
  const play: Demo["play"] = (targets, params) => stoppable((done) => {
    const animation = animate(targets, { ...params, onComplete: () => { running.delete(animation); done(); } });
    running.add(animation);
    return () => { animation.pause(); running.delete(animation); };
  });
  const wait: Demo["wait"] = (ms) => stoppable((done) => {
    const timer = window.setTimeout(done, ms);
    return () => window.clearTimeout(timer);
  });
  const position = () => {
    const x = Number(cursor.dataset.x ?? 0);
    const y = Number(cursor.dataset.y ?? 0);
    return { x, y };
  };
  return {
    el: (name) => {
      const found = root.querySelector<HTMLElement>(`[data-d="${name}"]`);
      if (!found) throw new Error(`Demo target "${name}" is missing.`);
      return found;
    },
    all: (name) => Array.from(root.querySelectorAll<HTMLElement>(`[data-d="${name}"]`)),
    wait,
    play,
    async point(target, { duration = 700, dx = 0, dy = 0 } = {}) {
      const box = root.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      const to = { x: rect.left - box.left + rect.width / 2 + dx, y: rect.top - box.top + rect.height / 2 + dy };
      const from = position();
      const visible = cursor.dataset.visible === "true";
      if (!visible) {
        // Enter from just below where it is going, so it reads as a hand arriving.
        cursor.dataset.x = String(to.x + 40); cursor.dataset.y = String(to.y + 60);
        cursor.style.transform = `translate(${to.x + 40}px, ${to.y + 60}px)`;
        cursor.dataset.visible = "true";
        await play(cursor, { opacity: [0, 1], duration: 200, ease: "outCubic" });
      }
      const start = visible ? from : position();
      // A shallow arc: the cursor rises a little in the middle of its trip, as a real hand does (no straight lines).
      const lift = Math.min(60, Math.hypot(to.x - start.x, to.y - start.y) * 0.18);
      const state = { t: 0 };
      await play(state, {
        t: 1, duration, ease: "inOutCubic",
        onUpdate: () => {
          const t = state.t;
          const x = start.x + (to.x - start.x) * t;
          const y = start.y + (to.y - start.y) * t - Math.sin(Math.PI * t) * lift;
          cursor.style.transform = `translate(${x}px, ${y}px)`;
        },
      });
      cursor.dataset.x = String(to.x); cursor.dataset.y = String(to.y);
      cursor.style.transform = `translate(${to.x}px, ${to.y}px)`;
    },
    async click(target) {
      check();
      target.dataset.pressed = "true";
      cursor.dataset.pressed = "true";
      await wait(140);
      delete target.dataset.pressed;
      delete cursor.dataset.pressed;
      await wait(120);
    },
    async type(target, text, charsPerSecond = 22) {
      target.textContent = "";
      target.dataset.typing = "true";
      for (let index = 1; index <= text.length; index += 1) {
        await wait(1000 / charsPerSecond * (text[index - 1] === " " ? 0.6 : 1));
        target.textContent = text.slice(0, index);
      }
      delete target.dataset.typing;
    },
    async stream(target, text, wordsPerSecond = 14) {
      const words = text.split(/(\s+)/);
      target.textContent = "";
      target.dataset.typing = "true";
      for (let index = 1; index <= words.length; index += 2) {
        await wait(1000 / wordsPerSecond);
        target.textContent = words.slice(0, index + 1).join("");
      }
      target.textContent = text;
      delete target.dataset.typing;
    },
    async hideCursor() {
      if (cursor.dataset.visible !== "true") return;
      await play(cursor, { opacity: 0, duration: 200, ease: "outCubic" });
      cursor.dataset.visible = "false";
    },
  };
}

/** Clears the passing states a run sets (pressed, typing, focused, busy), so a demo stopped mid-step restarts clean. */
function clearTransient(root: HTMLElement) {
  for (const name of ["pressed", "typing", "focus", "busy"]) {
    for (const element of Array.from(root.querySelectorAll<HTMLElement>(`[data-${name}]`))) delete element.dataset[name];
  }
}

export type PlaybackState = { onScreen: boolean; hidden: boolean; paused: boolean };

/**
 * Tracks what decides whether a demo plays (on screen, tab visible, not paused by the reader) and calls `start` or
 * `stop` only when that answer changes, so pausing an off-screen demo or scrolling a paused one does nothing.
 */
export function createPlaybackGate({ start, stop }: { start: () => void; stop: () => void }, initial: PlaybackState) {
  const state = { ...initial };
  let playing = false;
  const settle = () => {
    const shouldPlay = state.onScreen && !state.hidden && !state.paused;
    if (shouldPlay === playing) return;
    playing = shouldPlay;
    if (playing) start(); else stop();
  };
  settle();
  return {
    update(change: Partial<PlaybackState>) { Object.assign(state, change); settle(); },
    get playing() { return playing; },
  };
}

export type DemoPlayback = { paused: boolean; toggle: () => void };

/**
 * Loops `script` over the demo inside `ref` while it is at least a third on screen and not paused. `reset` puts the
 * demo back in its starting state before every run (and `finish` back in the finished, static state when it stops).
 * Returns the pause control's state: pausing stops the loop and its timers and shows the finished mock; playing
 * starts it again from the beginning.
 */
export function useDemo(ref: RefObject<HTMLElement | null>, script: (demo: Demo) => Promise<void>, { reset, finish }: { reset: (demo: Demo) => void; finish: (demo: Demo) => void }): DemoPlayback {
  const [paused, setPaused] = useState(false);
  const gate = useRef<ReturnType<typeof createPlaybackGate> | null>(null);
  const run = useEffectEvent(script);
  const resetDemo = useEffectEvent(reset);
  const finishDemo = useEffectEvent(finish);
  useEffect(() => {
    const root = ref.current;
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const cursor = root.querySelector<HTMLElement>("[data-demo-cursor]");
    if (!cursor) return;
    let controller: AbortController | null = null;
    const running = new Set<JSAnimation>();

    async function loop(signal: AbortSignal) {
      const demo = demoApi(root as HTMLElement, cursor as HTMLElement, signal, running);
      try {
        for (;;) {
          clearTransient(root as HTMLElement);
          resetDemo(demo);
          await run(demo);
          await demo.hideCursor();
          await demo.wait(1400);
        }
      } catch (error) {
        if (!(error instanceof DemoStopped)) throw error;
      }
    }

    function stop() {
      if (!controller) return;
      controller.abort();
      controller = null;
      for (const animation of running) animation.pause();
      running.clear();
      cursor!.dataset.visible = "false";
      cursor!.style.opacity = "0";
      clearTransient(root as HTMLElement);
      finishDemo(demoApi(root as HTMLElement, cursor as HTMLElement, new AbortController().signal, running));
    }

    function start() {
      controller = new AbortController();
      void loop(controller.signal);
    }
    const playback = createPlaybackGate({ start, stop }, { onScreen: false, hidden: document.hidden, paused: false });
    gate.current = playback;
    const observer = new IntersectionObserver(([entry]) => playback.update({ onScreen: entry.isIntersecting }), { threshold: 0.35 });
    observer.observe(root);
    // Leaving the tab stops the demo; coming back starts it again if it is still on screen.
    const onVisibility = () => playback.update({ hidden: document.hidden });
    document.addEventListener("visibilitychange", onVisibility);
    return () => { gate.current = null; observer.disconnect(); document.removeEventListener("visibilitychange", onVisibility); stop(); };
  }, [ref]);
  useEffect(() => { gate.current?.update({ paused }); }, [paused]);
  return { paused, toggle: () => setPaused((current) => !current) };
}
