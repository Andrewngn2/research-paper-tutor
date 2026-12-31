"use client";

import { useEffect, type RefObject } from "react";
import { prefersReducedMotion } from "../motion/reduced-motion";

const TOP_GAP = 20;
/** How close to the bottom still counts as being at the end of the thread. */
const END_SLACK = 60;

/**
 * Brings one turn into view and stays with it while it grows: the turn rises to the top of the scroller as its reply
 * writes itself out underneath. It lets go the moment the reader scrolls, and starts again when `turn` or `request`
 * changes. A reader who is at the end of the thread stays there: what a click reveals (a verdict, the next button)
 * scrolls into view, up to half a screen so its start is never skipped. `turn` names an element inside the scroller by its `data-turn`; null leaves the scroll position alone.
 */
export function useFollowTurn(scroller: RefObject<HTMLElement | null>, turn: string | null, request = 0) {
  useEffect(() => {
    const node = scroller.current;
    const content = node?.firstElementChild;
    if (!node || !content || turn === null) return;
    let frame = 0;
    let following = true;
    let settledOnce = node.scrollTop > 0;
    const isAtEnd = () => node.scrollHeight - node.clientHeight - node.scrollTop < END_SLACK;
    let atEnd = isAtEnd();
    const goal = () => {
      const target = node.querySelector<HTMLElement>(`[data-turn="${CSS.escape(turn)}"]`);
      if (!target) return null;
      const top = target.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop - TOP_GAP;
      return Math.max(0, Math.min(top, node.scrollHeight - node.clientHeight));
    };
    const step = () => {
      frame = 0;
      const next = goal();
      if (!following || next === null) return;
      const distance = next - node.scrollTop;
      // The first placement, and every one with reduced motion, is immediate; later ones glide.
      if (!settledOnce || Math.abs(distance) < 2 || prefersReducedMotion()) { node.scrollTop = next; settledOnce = true; return; }
      node.scrollTop += Math.sign(distance) * Math.max(1, Math.abs(distance) * 0.18);
      frame = requestAnimationFrame(step);
    };
    const follow = () => {
      if (following) { if (!frame) frame = requestAnimationFrame(step); return; }
      if (!atEnd || isAtEnd()) return;
      const hidden = node.scrollHeight - node.clientHeight - node.scrollTop;
      node.scrollBy({ top: Math.min(hidden, node.clientHeight / 2), behavior: prefersReducedMotion() ? "auto" : "smooth" });
    };
    const track = () => { atEnd = isAtEnd(); };
    const release = () => { following = false; };
    const observer = new ResizeObserver(follow);
    observer.observe(content);
    observer.observe(node);
    node.addEventListener("scroll", track, { passive: true });
    node.addEventListener("wheel", release, { passive: true });
    node.addEventListener("touchmove", release, { passive: true });
    node.addEventListener("pointerdown", release, { passive: true });
    node.addEventListener("keydown", release);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      node.removeEventListener("scroll", track);
      node.removeEventListener("wheel", release);
      node.removeEventListener("touchmove", release);
      node.removeEventListener("pointerdown", release);
      node.removeEventListener("keydown", release);
    };
  }, [scroller, turn, request]);
}
