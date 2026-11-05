"use client";

import { useEffect, useRef, type RefObject } from "react";

type Props = {
  /** The tall scroll section; its scroll progress (0 → 1) opens the door. */
  track: RefObject<HTMLElement | null>;
  paused: boolean;
};

/** Pose shown when motion is off: the door stands half open, no zoom. */
const STILL_PROGRESS = 0.42;
const LEVELS = 12;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const ease = (value: number) => value * value * (3 - 2 * value);

function hash(x: number, y: number, seed: number) {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

type Door = { left: number; right: number; top: number; bottom: number };

/**
 * A door built from a halftone of dots on the page's solid ground, the same dotted language as the hero's valley.
 * Brighter parts of the scene get larger, brighter dots. Scrolling the track swings the door open on its hinge,
 * spills light across the floor, and then pushes through the doorway until the light fills the frame. The drawn
 * door follows the scroll through a spring and rocks with its velocity. Writes --door-progress on the track.
 */
export default function DotDoor({ track, paused }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(paused);
  const wakeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    pausedRef.current = paused;
    wakeRef.current?.();
  }, [paused]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const section = track.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !section || !context) return;
    let width = 0;
    let height = 0;
    let spacing = 9;
    let frame = 0;
    let visible = false;
    let tick = 0;
    let lastTick = 0;
    let lastProgress = -1;

    function resize() {
      const rect = canvas!.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio, 2);
      width = rect.width;
      height = rect.height;
      canvas!.width = Math.max(1, Math.round(width * ratio));
      canvas!.height = Math.max(1, Math.round(height * ratio));
      context!.setTransform(ratio, 0, 0, ratio, 0, 0);
      spacing = width < 700 ? 7 : 9;
      lastProgress = -1;
    }

    function readProgress() {
      const rect = section!.getBoundingClientRect();
      const travel = Math.max(1, rect.height - window.innerHeight);
      return clamp(-rect.top / travel);
    }

    /** Brightness (0–1) of the scene at a screen point, for the current door angle and zoom. */
    function brightness(sx: number, sy: number, open: number, zoom: number, cx: number, cy: number, door: Door) {
      const x = cx + (sx - cx) / zoom;
      const y = cy + (sy - cy) / zoom;
      const { left, right, top, bottom } = door;
      const doorWidth = right - left;
      const doorHeight = bottom - top;
      const angle = open * 1.85;
      const edge = left + doorWidth * Math.cos(angle);
      const tilt = doorHeight * 0.09 * Math.sin(angle);
      const inFrame = x >= left && x <= right && y >= top && y <= bottom;

      // The door panel, hinged on the left; its free edge swings toward and past the hinge.
      const span = edge - left;
      if (Math.abs(span) > 0.5) {
        const t = (x - left) / span;
        if (t >= 0 && t <= 1) {
          const panelTop = top + tilt * t;
          const panelBottom = bottom - tilt * t;
          if (y >= panelTop && y <= panelBottom) {
            const v = (y - panelTop) / (panelBottom - panelTop);
            const u = span > 0 ? t : 1 - t;
            // Dim panel, bright mouldings: the door reads by its structure, not its fill.
            const facing = 0.3 - 0.14 * Math.sin(angle) - (angle > Math.PI / 2 ? 0.08 : 0);
            const insetA = u > 0.16 && u < 0.84 && v > 0.08 && v < 0.44;
            const insetB = u > 0.16 && u < 0.84 && v > 0.54 && v < 0.92;
            const nearInset = (inset: boolean, v0: number, v1: number) => inset && (u < 0.2 || u > 0.8 || v < v0 + 0.03 || v > v1 - 0.03);
            // The knob sits between the two panels, clear of their mouldings and the door's edge.
            const knob = Math.hypot((u - 0.9) * doorWidth, (v - 0.49) * doorHeight) < doorWidth * 0.042;
            if (knob) return 1;
            if (nearInset(insetA, 0.08, 0.44) || nearInset(insetB, 0.54, 0.92)) return 0.9 - 0.3 * Math.sin(angle);
            if (insetA || insetB) return Math.max(0.12, facing - 0.1);
            if (u < 0.04 || u > 0.96 || v < 0.02 || v > 0.98) return 0.95 - 0.25 * Math.sin(angle);
            return facing;
          }
        }
      }

      // The lit doorway behind the door.
      if (inFrame) {
        const vertical = 1 - Math.abs((y - (top + doorHeight * 0.45)) / doorHeight) * 0.6;
        return clamp(0.7 + open * 0.4) * clamp(vertical + 0.35);
      }

      // The frame.
      const frameBand = spacing * 1.6;
      if (x > left - frameBand && x < right + frameBand && y > top - frameBand && y < bottom) return 0.96;

      // Light spilling across the floor, a tight halo, and a short threshold line.
      let light = 0;
      if (y > bottom) {
        const depth = y - bottom;
        const spread = depth * (0.4 + open * 1.4);
        if (x > left - spread && x < right + spread) light = open * 0.85 * Math.exp(-depth / (doorHeight * 0.45));
      }
      const dx = Math.max(left - x, 0, x - right);
      const dy = Math.max(top - y, 0, y - bottom);
      light = Math.max(light, open * 0.3 * Math.exp(-Math.hypot(dx, dy) / (doorWidth * 0.16)));
      const middle = (left + right) / 2;
      if (Math.abs(y - bottom) < spacing * 0.6 && Math.abs(x - middle) < doorWidth * 1.6) light = Math.max(light, 0.24 * (1 - Math.abs(x - middle) / (doorWidth * 1.6)));
      return light;
    }

    // The drawn door follows the scroll through a slightly underdamped spring, so it eases, overshoots a touch,
    // and settles; its velocity also rocks the whole door a few degrees.
    let shown = 0;
    let velocity = 0;
    let lastTime = performance.now();
    let started = false;

    function draw(now: number) {
      frame = 0;
      const still = pausedRef.current;
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const target = still ? STILL_PROGRESS : readProgress();
      if (still || !started) { shown = target; velocity = 0; started = true; }
      else {
        const acceleration = (target - shown) * 70 - velocity * 12;
        velocity += acceleration * dt;
        shown += velocity * dt;
      }
      const moving = Math.abs(target - shown) > 0.0004 || Math.abs(velocity) > 0.0004;
      const shimmer = !still && now - lastTick > 180;
      if (shimmer) { tick += 1; lastTick = now; }
      if (!moving && !shimmer && Math.abs(shown - lastProgress) < 0.0002) {
        if (visible && !still && !document.hidden) frame = requestAnimationFrame(draw);
        return;
      }
      lastProgress = shown;
      const progress = clamp(shown);
      section!.style.setProperty("--door-progress", progress.toFixed(4));
      // The exit fade follows the real scroll position, so a large jump never leaves the light wall showing.
      section!.style.setProperty("--door-fade", clamp((1 - Math.max(progress, target)) * 9).toFixed(4));

      // 0–0.1 closed, 0.1–0.62 opening, 0.6–0.94 walking through the doorway.
      const open = ease(clamp((shown - 0.1) / 0.52));
      const push = still ? 0 : ease(clamp((progress - 0.6) / 0.34));
      const zoom = 1 + push * push * 9;
      const doorHeight = height * 0.56;
      const doorWidth = doorHeight / 2.05;
      const door = { left: width / 2 - doorWidth / 2, right: width / 2 + doorWidth / 2, top: height * 0.84 - doorHeight, bottom: height * 0.84 };
      const cx = width / 2;
      const cy = door.top + doorHeight * 0.48;
      // Rock around the door's base: a lean with scroll speed plus a small wobble while it swings.
      const swinging = Math.sin(open * Math.PI);
      const tilt = still ? 0 : Math.max(-0.07, Math.min(0.07, velocity * 0.9)) + Math.sin(now / 160) * 0.012 * swinging * Math.min(1, Math.abs(velocity) * 12);
      const cos = Math.cos(-tilt);
      const sin = Math.sin(-tilt);
      const pivotX = cx;
      const pivotY = door.bottom;

      context!.clearRect(0, 0, width, height);
      // Staggered rows give the halftone an even, woven texture.
      const rowStep = spacing * 0.87;
      const rows = Math.ceil(height / rowStep) + 1;
      const columns = Math.ceil(width / spacing) + 1;
      const maxRadius = spacing * 0.46;
      const paths = Array.from({ length: LEVELS }, () => new Path2D());
      for (let row = 0; row < rows; row += 1) {
        const y = row * rowStep;
        const shift = row % 2 ? spacing / 2 : 0;
        for (let column = 0; column < columns; column += 1) {
          const x = column * spacing + shift;
          const ox = x - pivotX;
          const oy = y - pivotY;
          let b = brightness(pivotX + ox * cos - oy * sin, pivotY + ox * sin + oy * cos, open, zoom, cx, cy, door);
          // Only the door and its light are drawn; everything else is the solid page color.
          if (b < 0.1) continue;
          if (b > 0.55 && hash(column, row, tick) > 0.94) b = Math.min(1, b + 0.25);
          const level = Math.min(LEVELS - 1, Math.floor(b * (LEVELS - 0.01)));
          const radius = maxRadius * (0.22 + 0.78 * Math.sqrt(b));
          paths[level].moveTo(x + radius, y);
          paths[level].arc(x, y, radius, 0, Math.PI * 2);
        }
      }
      for (let level = 0; level < LEVELS; level += 1) {
        const strength = (level + 0.5) / LEVELS;
        context!.fillStyle = strength > 0.8 ? `rgba(255, 252, 244, ${0.55 + strength * 0.45})` : `rgba(226, 223, 214, ${0.2 + strength * 0.75})`;
        context!.fill(paths[level]);
      }
      if (visible && !document.hidden && (!still || moving)) frame = requestAnimationFrame(draw);
    }

    function wake() {
      if (!frame && visible && !document.hidden) frame = requestAnimationFrame(draw);
    }
    wakeRef.current = () => { lastProgress = -1; lastTime = performance.now(); wake(); };

    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) { lastProgress = -1; wake(); } });
    observer.observe(section);
    const resizeObserver = new ResizeObserver(() => { resize(); wake(); });
    resizeObserver.observe(canvas);
    document.addEventListener("visibilitychange", wake);
    resize();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      resizeObserver.disconnect();
      document.removeEventListener("visibilitychange", wake);
      wakeRef.current = null;
    };
  }, [track]);

  return <canvas ref={canvasRef} className="dot-door" aria-hidden="true" />;
}
