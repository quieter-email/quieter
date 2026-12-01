"use client";

import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { useCallback, useMemo, useRef, useState } from "react";
import type { ComponentPropsWithoutRef, Ref } from "react";

type PopupAnchor = PopoverPrimitive.Positioner.Props["anchor"];

export type AnchorTrigger = {
  opening: { open: boolean | undefined };
  registerTrigger: (element: Element | null) => void;
  resolveTrigger: () => Element | null;
};

type Measurement = {
  ancestors: Element[];
  element: Element;
  opening: AnchorTrigger["opening"] | undefined;
  rect: DOMRect;
  scrollX: number;
  scrollY: number;
  sticky: {
    ancestors: Element[];
    element: Element;
    rect: DOMRect;
    scroll: readonly [number, number];
  } | null;
};

const readScroll = (ancestors: Element[]) => {
  let x = 0;
  let y = 0;
  for (const ancestor of ancestors) {
    x += ancestor.scrollLeft;
    y += ancestor.scrollTop;
  }
  return [x, y] as const;
};

const measure = (element: Element, opening: Measurement["opening"]) => {
  const ancestors: Element[] = [];
  let sticky: Measurement["sticky"] = null;
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node !== element) {
      ancestors.push(node);
    }
    const position =
      element.ownerDocument.defaultView?.getComputedStyle(node).position;
    if (position === "sticky") {
      const outerAncestors: Element[] = [];
      for (
        let parent = node.parentElement;
        parent;
        parent = parent.parentElement
      ) {
        outerAncestors.push(parent);
      }
      sticky = {
        ancestors: outerAncestors,
        element: node,
        rect: node.getBoundingClientRect(),
        scroll: readScroll(outerAncestors),
      };
    }
    if (position === "fixed" || sticky !== null) {
      break;
    }
  }
  const [scrollX, scrollY] = readScroll(ancestors);
  return {
    ancestors,
    element,
    opening,
    rect: element.getBoundingClientRect(),
    scrollX,
    scrollY,
    sticky,
  };
};

/** Owned by a popup root: tracks its trigger elements and the one that opened it. */
export const useAnchorTrigger = ({
  defaultTriggerId,
  open,
  triggerId,
}: {
  defaultTriggerId?: string | null | undefined;
  open?: boolean | undefined;
  triggerId?: string | null | undefined;
} = {}) => {
  const registeredTrigger = useRef<Element | null>(null);
  const [openedFrom, setOpenedFrom] = useState<{
    element: Element | undefined;
  } | null>(null);
  const opening = useMemo(
    () => ({ open, openedFrom, triggerId }),
    [open, openedFrom, triggerId]
  );
  const registerTrigger = useCallback((element: Element | null) => {
    if (element !== null) {
      registeredTrigger.current = element;
    }
  }, []);
  const anchorTrigger = useMemo<AnchorTrigger>(
    () => ({
      opening,
      registerTrigger,
      resolveTrigger: () => {
        const registered = registeredTrigger.current;
        const owner =
          registered?.ownerDocument ??
          (typeof document === "undefined" ? null : document);
        const activeTrigger = triggerId
          ? // oxlint-disable-next-line unicorn/prefer-query-selector -- Trigger IDs need not be valid CSS selectors.
            owner?.getElementById(triggerId)
          : openedFrom?.element;
        if (activeTrigger?.isConnected === true) {
          return activeTrigger;
        }
        return (
          (defaultTriggerId
            ? // oxlint-disable-next-line unicorn/prefer-query-selector -- Trigger IDs need not be valid CSS selectors.
              owner?.getElementById(defaultTriggerId)
            : null) ?? registered
        );
      },
    }),
    [defaultTriggerId, openedFrom, opening, registerTrigger, triggerId]
  );
  const rememberTrigger = (
    nextOpen: boolean,
    details: { isCanceled: boolean; trigger: Element | undefined }
  ) => {
    if (nextOpen && !details.isCanceled) {
      if (
        open === true &&
        (triggerId !== undefined ||
          details.trigger === undefined ||
          details.trigger === anchorTrigger.resolveTrigger())
      ) {
        return;
      }
      setOpenedFrom({ element: details.trigger });
    }
  };
  return [anchorTrigger, rememberTrigger] as const;
};

export const useAnchorTriggerRef = <ElementType extends Element>(
  anchorTrigger: AnchorTrigger | null,
  ref: Ref<ElementType> | undefined
) => {
  const register = anchorTrigger?.registerTrigger;
  return useCallback(
    (element: ElementType | null) => {
      register?.(element);
      if (typeof ref === "function") {
        return ref(element);
      }
      if (ref) {
        // oxlint-disable-next-line react/immutability -- React is attaching the consumer's ref after commit.
        ref.current = element;
      }
    },
    [ref, register]
  );
};

/**
 * Call from a component that mounts with the popup, so each open measures
 * afresh. Element, ref, and function anchors stay where they opened, and so
 * does the trigger when there is no anchor. Virtual anchors pass through.
 * `followAnchorChanges` measures afresh when the anchor becomes another
 * connected element, for popups that move between anchors on purpose.
 */
export const useStableAnchor = (
  anchor: PopupAnchor,
  anchorTrigger: AnchorTrigger | null,
  followAnchorChanges = false
): PopupAnchor => {
  const measurementRef = useRef<Measurement | null>(null);
  const opening = anchorTrigger?.opening;
  const resolveTrigger = anchorTrigger?.resolveTrigger;

  return useMemo(() => {
    if (typeof Element === "undefined") {
      return anchor;
    }
    if (anchor === null || anchor === undefined) {
      if (resolveTrigger === undefined) {
        return anchor;
      }
    } else if (
      !(anchor instanceof Element) &&
      typeof anchor !== "function" &&
      !("current" in anchor)
    ) {
      return anchor;
    }
    const resolve = () => {
      let resolved;
      if (anchor instanceof Element) {
        resolved = anchor;
      } else if (typeof anchor === "function") {
        resolved = anchor();
      } else {
        resolved = anchor?.current;
      }
      return resolved ?? resolveTrigger?.() ?? null;
    };

    return {
      get contextElement() {
        const resolved = resolve();
        const element =
          resolved instanceof Element ? resolved : resolved?.contextElement;
        return element?.isConnected === true
          ? element
          : measurementRef.current?.ancestors.find(
              (ancestor) => ancestor.isConnected
            );
      },
      getBoundingClientRect() {
        const resolved = resolve();
        if (resolved !== null && !(resolved instanceof Element)) {
          return resolved.getBoundingClientRect();
        }
        const previous = measurementRef.current;
        const element = resolved ?? previous?.element;
        if (element === undefined) {
          return new DOMRect();
        }
        if (
          previous === null ||
          (opening?.open !== false &&
            element.isConnected &&
            (previous.opening !== opening ||
              (followAnchorChanges && element !== previous.element)))
        ) {
          measurementRef.current = measure(element, opening);
          return measurementRef.current.rect;
        }
        const [scrollX, scrollY] = readScroll(previous.ancestors);
        let movedX = 0;
        let movedY = 0;
        const { sticky } = previous;
        if (sticky?.element.isConnected === true) {
          const scroll = readScroll(sticky.ancestors);
          const stickyRect = sticky.element.getBoundingClientRect();
          if (
            scroll[0] !== sticky.scroll[0] ||
            scroll[1] !== sticky.scroll[1]
          ) {
            movedX = stickyRect.x - sticky.rect.x;
            movedY = stickyRect.y - sticky.rect.y;
          }
          sticky.rect = stickyRect;
          sticky.scroll = scroll;
        }
        if (
          scrollX === previous.scrollX &&
          scrollY === previous.scrollY &&
          movedX === 0 &&
          movedY === 0
        ) {
          return previous.rect;
        }
        // Keep the opening geometry when scrolling and reflow happen together.
        const { height, width, x, y } = previous.rect;
        measurementRef.current = {
          ...previous,
          rect: new DOMRect(
            x - scrollX + previous.scrollX + movedX,
            y - scrollY + previous.scrollY + movedY,
            width,
            height
          ),
          scrollX,
          scrollY,
        };
        return measurementRef.current.rect;
      },
    };
  }, [anchor, followAnchorChanges, opening, resolveTrigger]);
};

/** A combobox positioner anchored to the trigger or input its owner registers. */
export const StableComboboxPositioner = ({
  anchor,
  anchorTrigger,
  ...props
}: ComponentPropsWithoutRef<typeof ComboboxPrimitive.Positioner> & {
  anchorTrigger: AnchorTrigger;
}) => {
  const stableAnchor = useStableAnchor(anchor, anchorTrigger);

  return <ComboboxPrimitive.Positioner anchor={stableAnchor} {...props} />;
};
