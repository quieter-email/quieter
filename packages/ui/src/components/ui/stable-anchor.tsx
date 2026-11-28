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
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node !== element) {
      ancestors.push(node);
    }
    const position =
      element.ownerDocument.defaultView?.getComputedStyle(node).position;
    if (position === "fixed" || position === "sticky") {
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
  const [registeredTrigger, setRegisteredTrigger] = useState<Element | null>(
    null
  );
  const [openedFrom, setOpenedFrom] = useState<{
    element: Element | undefined;
  } | null>(null);
  const opening = useMemo(
    () => ({ open, openedFrom, triggerId }),
    [open, openedFrom, triggerId]
  );
  const registerTrigger = useCallback((element: Element | null) => {
    if (element !== null) {
      setRegisteredTrigger(element);
    }
  }, []);
  const anchorTrigger = useMemo<AnchorTrigger>(
    () => ({
      opening,
      registerTrigger,
      resolveTrigger: () => {
        const owner = registeredTrigger?.ownerDocument ?? document;
        const activeTrigger = triggerId
          ? owner.querySelector(`#${triggerId}`)
          : openedFrom?.element;
        if (activeTrigger?.isConnected === true) {
          return activeTrigger;
        }
        return (
          (defaultTriggerId
            ? owner.querySelector(`#${defaultTriggerId}`)
            : null) ?? registeredTrigger
        );
      },
    }),
    [
      defaultTriggerId,
      openedFrom,
      opening,
      registeredTrigger,
      registerTrigger,
      triggerId,
    ]
  );
  const rememberTrigger = (
    nextOpen: boolean,
    details: { isCanceled: boolean; trigger: Element | undefined }
  ) => {
    if (nextOpen && !details.isCanceled) {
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
          : (measurementRef.current?.element ?? element);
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
        if (scrollX === previous.scrollX && scrollY === previous.scrollY) {
          return previous.rect;
        }
        // Keep the opening geometry when scrolling and reflow happen together.
        const { height, width, x, y } = previous.rect;
        measurementRef.current = {
          ...previous,
          rect: new DOMRect(
            x - scrollX + previous.scrollX,
            y - scrollY + previous.scrollY,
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
