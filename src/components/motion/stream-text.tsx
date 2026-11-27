"use client";

import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { prefersReducedMotion } from "./reduced-motion";
import styles from "./motion.module.css";

type Props = {
  text: string;
  /** Stream now. When false the full text shows at once (finished, skipped, or never streamed). */
  play: boolean;
  /** Called once when the text has fully appeared (or at once with reduced motion). */
  onDone?: () => void;
  /** 1 for a new answer; higher replays faster (a reloaded conversation). */
  speed?: number;
  className?: string;
};

/** Words per second at speed 1: an unhurried reading pace, like a chat model writing. */
const WORDS_PER_SECOND = 16;
/** However long the text, one stream never takes more than this at speed 1. */
const MAX_MS = 14000;

/**
 * Text that writes itself out word by word, with a cursor dot at the end, the way chat assistants stream a reply.
 * The answer is already complete and checked when it arrives; this only paces how it appears. Screen readers get the
 * whole text at once and never the partial pieces.
 */
export default function StreamText({ text, play, onDone, speed = 1, className }: Props) {
  const tokens = useMemo(() => text.split(/(\s+)/), [text]);
  const [count, setCount] = useState(0);
  const notifyDone = useEffectEvent(() => onDone?.());

  useEffect(() => {
    if (!play) return;
    const total = tokens.length;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      setCount(total);
      notifyDone();
    };
    const words = Math.ceil(total / 2);
    const duration = Math.min((words / WORDS_PER_SECOND) * 1000, MAX_MS) / speed;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      if (prefersReducedMotion() || total === 0) { finish(); return; }
      const progress = Math.min(1, (now - start) / duration);
      setCount(Math.ceil(progress * total));
      if (progress < 1) frame = requestAnimationFrame(tick);
      else finish();
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [play, tokens, speed]);

  // Not playing, or finished: the plain text, so the finished answer is ordinary, selectable prose.
  if (!play || count >= tokens.length) return <p className={className}>{text}</p>;
  return (
    <p className={className}>
      <span className={styles.srOnly}>{text}</span>
      <span aria-hidden="true">{tokens.slice(0, count).join("")}<span className={styles.cursor} /></span>
    </p>
  );
}
