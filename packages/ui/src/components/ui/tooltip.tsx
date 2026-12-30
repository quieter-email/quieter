"use client";

import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { useMemo } from "react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { cn } from "../../lib/cn";
import { anchoredPopupMotionClassName } from "./overlay-chrome";
import { popupSideOffset, popupSurfaceClassName } from "./popup-surface";

export const TooltipGroup = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;
export const TooltipPortal = TooltipPrimitive.Portal;

export const TooltipContent = ({
  align = "center",
  alignOffset = 0,
  children,
  className,
  side = "top",
  sideOffset = popupSideOffset,
  ...props
}: ComponentPropsWithoutRef<typeof TooltipPrimitive.Popup> &
  Pick<
    ComponentPropsWithoutRef<typeof TooltipPrimitive.Positioner>,
    "align" | "alignOffset" | "side" | "sideOffset"
  >) => (
  <TooltipPortal>
    <TooltipPrimitive.Positioner
      align={align}
      alignOffset={alignOffset}
      className="isolate z-50"
      side={side}
      sideOffset={sideOffset}
    >
      <TooltipPrimitive.Popup
        className={cn(
          anchoredPopupMotionClassName,
          popupSurfaceClassName,
          "z-50 max-w-xs rounded-md px-3 py-1.5 text-caption",
          className
        )}
        {...props}
      >
        {children}
      </TooltipPrimitive.Popup>
    </TooltipPrimitive.Positioner>
  </TooltipPortal>
);

export const useSharedTooltip = <Payload,>() =>
  useMemo(() => TooltipPrimitive.createHandle<Payload>(), []);

/**
 * Opens a `SharedTooltip` right away. The short close delay bridges the gap to
 * the next trigger.
 */
export const SharedTooltipTrigger = <Payload,>({
  variant,
  ...props
}: TooltipPrimitive.Trigger.Props<Payload> & { variant?: "bar" }) => (
  <TooltipTrigger
    closeDelay={80}
    delay={0}
    className={
      variant === "bar"
        ? "group/bar flex h-full min-w-0 items-end justify-center rounded-xs focus-visible:outline-1 focus-visible:outline-ring"
        : undefined
    }
    {...props}
  />
);

/**
 * One tooltip for a row of triggers, such as the columns of a chart. Give every
 * `SharedTooltipTrigger` the same `handle` and its own `payload`. Moving between them
 * slides the open popup over, eases its size and swaps the content.
 */
export const SharedTooltip = <Payload,>({
  children,
  handle,
}: {
  children: (payload: Payload) => ReactNode;
  handle: TooltipPrimitive.Handle<Payload>;
}) => (
  // The popup never covers a neighboring trigger while the pointer scrubs.
  <Tooltip disableHoverablePopup handle={handle}>
    {({ payload }) => (
      <TooltipPortal>
        <TooltipPrimitive.Positioner
          className="isolate z-50 h-(--positioner-height) w-(--positioner-width) max-w-(--available-width) transition-[top,right,bottom,left,transform] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) data-instant:transition-none motion-reduce:transition-none"
          side="top"
          sideOffset={popupSideOffset}
        >
          <TooltipPrimitive.Popup
            className={cn(
              anchoredPopupMotionClassName,
              popupSurfaceClassName,
              "h-(--popup-height,auto) w-(--popup-width,auto) max-w-xs overflow-clip rounded-md text-caption transition-[width,height,opacity,scale,translate] duration-(--app-motion-duration-layout)"
            )}
          >
            <TooltipPrimitive.Viewport className="relative *:px-3 *:py-2 *:transition-opacity *:duration-(--app-motion-duration-enter) *:data-current:w-[calc(var(--positioner-width)-2px)] *:data-previous:top-0 *:data-previous:left-0 *:data-previous:w-[calc(var(--popup-width)-2px)] *:data-previous:data-ending-style:opacity-0 *:data-current:data-starting-style:opacity-0 motion-reduce:*:transition-none">
              {payload === undefined ? null : children(payload)}
            </TooltipPrimitive.Viewport>
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPortal>
    )}
  </Tooltip>
);
