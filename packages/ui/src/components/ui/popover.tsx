"use client";

import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { createContext, useContext } from "react";
import type { ComponentProps, ComponentPropsWithoutRef } from "react";

import { cn } from "../../lib/cn";
import { menuListPaddingClassName, menuSurfaceClassName } from "./menu-chrome";
import {
  anchoredPopupMotionClassName,
  anchoredTriggerClassName,
} from "./overlay-chrome";
import { popupSideOffset } from "./popup-surface";
import {
  useAnchorTrigger,
  useAnchorTriggerRef,
  useStableAnchor,
} from "./stable-anchor";
import type { AnchorTrigger } from "./stable-anchor";

const PopoverAnchorContext = createContext<AnchorTrigger | null>(null);

export const Popover = <Payload = unknown,>({
  onOpenChange,
  ...props
}: PopoverPrimitive.Root.Props<Payload>) => {
  const [anchorTrigger, rememberTrigger] = useAnchorTrigger(props);

  return (
    <PopoverAnchorContext.Provider value={anchorTrigger}>
      <PopoverPrimitive.Root
        onOpenChange={(open, details) => {
          onOpenChange?.(open, details);
          rememberTrigger(open, details);
        }}
        {...props}
      />
    </PopoverAnchorContext.Provider>
  );
};

export const PopoverPortal = PopoverPrimitive.Portal;

export const PopoverTrigger = ({
  className,
  ref,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Trigger>) => {
  const triggerRef = useAnchorTriggerRef(useContext(PopoverAnchorContext), ref);

  return (
    <PopoverPrimitive.Trigger
      className={cn(className, anchoredTriggerClassName)}
      ref={triggerRef}
      {...props}
    />
  );
};

// Mounts with the popup, so every open measures its anchor afresh.
const PopoverPositioner = ({
  anchor,
  followAnchorChanges,
  ...props
}: ComponentPropsWithoutRef<typeof PopoverPrimitive.Positioner> & {
  followAnchorChanges?: boolean;
}) => {
  const stableAnchor = useStableAnchor(
    anchor,
    useContext(PopoverAnchorContext),
    followAnchorChanges
  );

  return <PopoverPrimitive.Positioner anchor={stableAnchor} {...props} />;
};

export const PopoverContent = ({
  align = "center",
  alignOffset = 0,
  anchor,
  children,
  chrome = "default",
  className,
  collisionPadding,
  followAnchorChanges = false,
  side = "bottom",
  sideOffset = popupSideOffset,
  size = "default",
  scrollable = false,
  ...props
}: ComponentPropsWithoutRef<typeof PopoverPrimitive.Popup> &
  Pick<
    ComponentPropsWithoutRef<typeof PopoverPrimitive.Positioner>,
    | "align"
    | "alignOffset"
    | "anchor"
    | "collisionPadding"
    | "side"
    | "sideOffset"
  > & {
    /** `bare` holds a child that owns its popup surface, such as CommandMenu. */
    chrome?: "bare" | "default";
    /**
     * Moves the open popup when `anchor` becomes another element, for an
     * intentional move between anchors. Otherwise it stays where it opened.
     */
    followAnchorChanges?: boolean;
    /**
     * `compact` is a one-row action strip, e.g. Snooze beside Done. `list`
     * holds full-width rows such as navigation links that are not menu items.
     */
    size?: "compact" | "default" | "list" | "sm";
    scrollable?: boolean;
  }) => (
  <PopoverPortal>
    <PopoverPositioner
      align={align}
      alignOffset={alignOffset}
      anchor={anchor}
      className="isolate z-50"
      collisionPadding={collisionPadding}
      followAnchorChanges={followAnchorChanges}
      side={side}
      sideOffset={sideOffset}
    >
      <PopoverPrimitive.Popup
        className={cn(
          anchoredPopupMotionClassName,
          "z-50",
          {
            "flex items-center gap-2 p-1.5": size === "compact",
            "flex max-h-(--available-height) flex-col outline-none":
              chrome === "bare",
            "max-h-(--available-height) overflow-y-auto":
              scrollable || size === "list",
            "max-w-sm min-w-52": chrome === "default" && size !== "compact",
            [menuListPaddingClassName]: size === "list",
            [menuSurfaceClassName]: chrome === "default",
            "p-4":
              chrome === "default" && size !== "compact" && size !== "list",
            "w-80 max-w-(--available-width)": size === "sm",
          },
          className
        )}
        data-popover-popup=""
        {...props}
      >
        {children}
      </PopoverPrimitive.Popup>
    </PopoverPositioner>
  </PopoverPortal>
);

export const PopoverTitle = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof PopoverPrimitive.Title>) => (
  <PopoverPrimitive.Title
    className={cn("text-body font-medium text-fg", className)}
    {...props}
  />
);

export const PopoverDescription = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof PopoverPrimitive.Description>) => (
  <PopoverPrimitive.Description
    className={cn("mt-1 text-body text-muted-fg", className)}
    {...props}
  />
);

export const PopoverClose = PopoverPrimitive.Close;
