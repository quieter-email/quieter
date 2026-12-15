"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  KeyboardEvent,
  MouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";

type MessageRowSwipePhase = "closed" | "dragging" | "open" | "committing";

type MessageRowSwipeTrack = {
  baseOffset: number;
  lastTime: number;
  lastX: number;
  offset: number;
  // Set once horizontal movement wins the direction lock.
  originX: number | null;
  pointerId: number;
  startX: number;
  startY: number;
  velocity: number;
};

// Matches the Done action's width in mailListRowParts.swipeActionLabel.
const REVEAL_WIDTH_PX = 104;
const DIRECTION_SLOP_PX = 10;
const FULL_SWIPE_RATIO = 0.6;
const FLICK_VELOCITY_PX_PER_MS = 0.4;
const CLICK_SUPPRESSION_MS = 400;

/**
 * Touch swipe-left on a message row: a short swipe leaves the Done action
 * open until it is tapped or dismissed, and a full swipe commits.
 */
export const useMessageRowSwipe = ({
  allowMouse = false,
  enabled,
  onCommit,
}: {
  allowMouse?: boolean;
  enabled: boolean;
  onCommit: () => Promise<void> | "removed";
}) => {
  const [phase, setPhase] = useState<MessageRowSwipePhase>("closed");
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<MessageRowSwipeTrack | null>(null);
  const suppressClicksUntilRef = useRef(0);

  // Offsets are written to the DOM so a drag never re-renders the row.
  const setOffset = (offset: number) => {
    const viewport = viewportRef.current;
    if (viewport === null) {
      return;
    }
    viewport.style.setProperty("--row-swipe-offset", `${offset}px`);
    viewport.toggleAttribute(
      "data-swipe-armed",
      -offset >= viewport.offsetWidth * FULL_SWIPE_RATIO
    );
  };

  // data-swipe toggles the transition, so it changes before the offset does.
  const enterPhase = (next: MessageRowSwipePhase) => {
    if (viewportRef.current !== null) {
      viewportRef.current.dataset.swipe = next;
    }
    setPhase(next);
  };

  const settle = (next: "closed" | "open") => {
    enterPhase(next);
    setOffset(next === "open" ? -REVEAL_WIDTH_PX : 0);
  };

  const commit = async () => {
    if (!enabled || viewportRef.current?.dataset.swipe === "committing") {
      return;
    }
    enterPhase("committing");
    setOffset(-(viewportRef.current?.offsetWidth ?? 0));
    let removed = false;
    try {
      removed = (await onCommit()) === "removed";
    } finally {
      // The row usually leaves the list; one that stays slides back.
      if (!removed && viewportRef.current?.isConnected === true) {
        settle("closed");
      }
    }
  };

  if (!enabled && (phase === "open" || phase === "dragging")) {
    setPhase("closed");
  }
  useLayoutEffect(() => {
    if (!enabled && phase === "closed") {
      trackRef.current = null;
      suppressClicksUntilRef.current = 0;
      viewportRef.current?.style.removeProperty("--row-swipe-offset");
      delete viewportRef.current?.dataset.swipeArmed;
    }
  }, [enabled, phase]);

  useEffect(() => {
    if (phase !== "open") {
      // oxlint-disable-next-line no-useless-undefined -- React effects may return an optional cleanup.
      return undefined;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        viewportRef.current?.contains(event.target) === true
      ) {
        return;
      }
      const viewport = viewportRef.current;
      if (viewport !== null) {
        viewport.dataset.swipe = "closed";
        viewport.style.setProperty("--row-swipe-offset", "0px");
      }
      setPhase("closed");
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [phase]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary) {
      return;
    }
    suppressClicksUntilRef.current = 0;
    if (
      !enabled ||
      phase === "committing" ||
      (event.pointerType !== "touch" &&
        !(allowMouse && event.pointerType === "mouse" && event.button === 0)) ||
      !(event.target instanceof Element)
    ) {
      return;
    }
    // Labels, copy buttons and other row controls keep their own touch handling.
    const control = event.target.closest(
      "a, button, input, textarea, [contenteditable='true'], [role='button']"
    );
    if (
      control !== null &&
      !control.matches("[data-message-row-trigger], [data-row-swipe-action]")
    ) {
      return;
    }
    const baseOffset = phase === "open" ? -REVEAL_WIDTH_PX : 0;
    trackRef.current = {
      baseOffset,
      lastTime: event.timeStamp,
      lastX: event.clientX,
      offset: baseOffset,
      originX: null,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      velocity: 0,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const track = trackRef.current;
    if (track === null || track.pointerId !== event.pointerId) {
      return;
    }
    if (event.pointerType === "mouse" && event.buttons === 0) {
      trackRef.current = null;
      if (track.originX !== null) {
        settle(track.baseOffset === 0 ? "closed" : "open");
      }
      return;
    }
    const deltaX = event.clientX - track.startX;
    const deltaY = event.clientY - track.startY;
    if (track.originX === null) {
      if (
        Math.abs(deltaY) > DIRECTION_SLOP_PX &&
        Math.abs(deltaY) >= Math.abs(deltaX)
      ) {
        // Vertical scroll wins; an open row closes as the list moves.
        trackRef.current = null;
        if (phase === "open") {
          settle("closed");
        }
        return;
      }
      if (
        Math.abs(deltaX) <= DIRECTION_SLOP_PX ||
        Math.abs(deltaX) < Math.abs(deltaY)
      ) {
        return;
      }
      track.originX = event.clientX;
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget
        .querySelector<HTMLElement>("[data-pressed]")
        ?.toggleAttribute("data-pressed", false);
      enterPhase("dragging");
    }
    const width = event.currentTarget.offsetWidth;
    track.offset = Math.min(
      0,
      Math.max(-width, track.baseOffset + event.clientX - track.originX)
    );
    track.velocity =
      (event.clientX - track.lastX) /
      Math.max(1, event.timeStamp - track.lastTime);
    track.lastX = event.clientX;
    track.lastTime = event.timeStamp;
    setOffset(track.offset);
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const track = trackRef.current;
    if (track?.pointerId !== event.pointerId) {
      return;
    }
    trackRef.current = null;
    if (track.originX === null) {
      return;
    }
    suppressClicksUntilRef.current = event.timeStamp + CLICK_SUPPRESSION_MS;
    if (!enabled) {
      settle("closed");
      return;
    }
    if (-track.offset >= event.currentTarget.offsetWidth * FULL_SWIPE_RATIO) {
      void commit();
      return;
    }
    if (track.velocity <= -FLICK_VELOCITY_PX_PER_MS) {
      settle("open");
    } else if (track.velocity >= FLICK_VELOCITY_PX_PER_MS) {
      settle("closed");
    } else {
      settle(-track.offset >= REVEAL_WIDTH_PX / 2 ? "open" : "closed");
    }
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const track = trackRef.current;
    if (track?.pointerId !== event.pointerId) {
      return;
    }
    trackRef.current = null;
    // The browser took the touch to scroll the list.
    if (track.originX === null) {
      if (phase === "open") {
        settle("closed");
      }
      return;
    }
    settle(track.baseOffset === 0 ? "closed" : "open");
  };

  // A swipe never opens the conversation, and a tap on an open row closes it.
  const handleClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (
      event.timeStamp < suppressClicksUntilRef.current ||
      phase === "committing"
    ) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const isSwipeAction =
      event.target instanceof Element &&
      event.target.closest("[data-row-swipe-action]") !== null;
    if (phase === "open" && !isSwipeAction) {
      event.preventDefault();
      event.stopPropagation();
      settle("closed");
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && phase === "open") {
      event.stopPropagation();
      settle("closed");
      event.currentTarget
        .querySelector<HTMLElement>("[data-message-row-trigger]")
        ?.focus({ preventScroll: true });
    }
  };

  return {
    commit,
    isOpen: phase === "open",
    viewportProps: {
      "data-swipe": phase,
      onClickCapture: handleClickCapture,
      onKeyDown: handleKeyDown,
      onPointerCancel: handlePointerCancel,
      onPointerDown: handlePointerDown,
      onPointerLeave: (event: ReactPointerEvent<HTMLDivElement>) => {
        if (
          event.pointerType === "mouse" &&
          trackRef.current?.originX === null
        ) {
          trackRef.current = null;
        }
      },
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      ref: viewportRef,
    },
  };
};
