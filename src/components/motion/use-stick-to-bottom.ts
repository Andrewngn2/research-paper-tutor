"use client";

import { useEffect, type RefObject } from "react";

/**
 * Keeps a scrolling thread pinned to its newest content while it grows (text streaming in, a new message), the way
 * chat apps follow along, but lets go as soon as you scroll up to read something earlier, and re-pins when you return
 * to the bottom. `active` re-attaches when the thread mounts again (for example a panel that opens and closes).
 */
export function useStickToBottom(ref: RefObject<HTMLElement | null>, active = true) {
  useEffect(() => {
    const node = ref.current;
    if (!node || !active) return;
    let pinned = true;
    node.scrollTop = node.scrollHeight;
    const onScroll = () => { pinned = node.scrollHeight - node.scrollTop - node.clientHeight < 48; };
    const follow = () => { if (pinned) node.scrollTop = node.scrollHeight; };
    const mutations = new MutationObserver(follow);
    mutations.observe(node, { childList: true, subtree: true, characterData: true });
    node.addEventListener("scroll", onScroll, { passive: true });
    return () => { mutations.disconnect(); node.removeEventListener("scroll", onScroll); };
  }, [ref, active]);
}
