"use client";

import { animate, type JSAnimation } from "animejs";
import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "./reduced-motion";
import styles from "./motion.module.css";

type Props = {
  /** The number to land on. When it changes, the count runs from the number shown now. */
  to: number;
  /** Milliseconds. */
  duration?: number;
  suffix?: string;
  className?: string;
};

const format = (value: number, suffix: string) => `${Math.round(value).toLocaleString()}${suffix}`;

/**
 * A number that counts up to its value the first time it scrolls into view.
 * Adapted from React Bits "CountUp" (reactbits.dev, MIT + Commons Clause), ported to anime.js.
 * Screen readers get the final value at once; the moving digits are hidden from them.
 */
export default function CountUp({ to, duration = 1100, suffix = "", className }: Props) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const state = { value: shown.current };
    let animation: JSAnimation | null = null;
    const showFinal = () => {
      node.textContent = format(to, suffix);
      shown.current = to;
    };
    // A hidden page runs neither the in-view check nor anime.js frames, so a count would sit at its first value: show it.
    if (document.hidden) {
      showFinal();
      return;
    }
    const run = () => {
      if (prefersReducedMotion() || state.value === to) {
        showFinal();
        return;
      }
      animation = animate(state, {
        value: to,
        duration,
        ease: "outExpo",
        onUpdate: () => { node.textContent = format(state.value, suffix); shown.current = state.value; },
        onComplete: showFinal,
      });
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      run();
    });
    observer.observe(node);
    return () => { observer.disconnect(); animation?.pause(); };
  }, [to, duration, suffix]);

  return (
    <span className={`${styles.countUp}${className ? ` ${className}` : ""}`}>
      <span ref={ref} aria-hidden="true">{format(0, suffix)}</span>
      <span className={styles.srOnly}>{format(to, suffix)}</span>
    </span>
  );
}
