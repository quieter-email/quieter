import { reorderAnimation } from "@quieter/ui/reorder-motion";
import type { VirtualItem } from "@tanstack/react-virtual";
import { useLayoutEffect } from "react";
import type { RefObject } from "react";

export type InboxRowLayout = {
  positions: Map<VirtualItem["key"], number>;
  order: string;
  pending: boolean;
  scope: string;
};

// The virtualizer remounts on a scope change. Keep geometry above it, without
// keeping removed messages or their actions mounted during the transition.
export const useInboxRowMotion = (
  layoutRef: RefObject<InboxRowLayout | null> | undefined,
  viewportRef: RefObject<HTMLDivElement | null>,
  items: readonly VirtualItem[],
  scope: string,
  order: string,
  pending: boolean
) => {
  useLayoutEffect((): (() => void) | undefined => {
    const element = viewportRef.current;
    if (!element || !layoutRef) {
      return undefined;
    }
    return () => {
      // A second toggle can interrupt the first move before it settles.
      const layout = layoutRef.current;
      if (!layout || !element.getAnimations({ subtree: true }).length) {
        return;
      }
      const { top } = element.getBoundingClientRect();
      for (const node of element.querySelectorAll<HTMLElement>(
        "li[data-thread-id][data-index]"
      )) {
        const id = node.dataset.threadId;
        if (id) {
          layout.positions.set(id, node.getBoundingClientRect().top - top);
        }
      }
    };
  }, [layoutRef, viewportRef]);
  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!layoutRef || !element || (items.length === 0 && order !== "")) {
      return;
    }
    const previous = layoutRef.current;
    const { scrollTop } = element;
    const positions = new Map(
      items.map((item) => [item.key, item.start - scrollTop])
    );
    layoutRef.current = { order, pending, positions, scope };
    if (
      !previous ||
      (scope === previous.scope &&
        (!previous.pending || previous.order === order)) ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    for (const node of element.querySelectorAll<HTMLElement>(
      "li[data-thread-id][data-index]"
    )) {
      const id = node.dataset.threadId;
      if (!id) {
        continue;
      }
      const top = previous.positions.get(id);
      if (top === undefined) {
        if (scope !== previous.scope) {
          node.animate([{ opacity: 0 }, { opacity: 1 }], reorderAnimation);
        }
        continue;
      }
      const delta = top - (positions.get(id) ?? top);
      if (Math.abs(delta) > 1) {
        // translate composes with the virtualizer's transform.
        node.animate(
          [{ translate: `0 ${delta}px` }, { translate: "0 0" }],
          reorderAnimation
        );
      }
    }
  }, [items, layoutRef, order, pending, scope, viewportRef]);
};
