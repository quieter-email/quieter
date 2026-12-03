"use client";

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { createContext, useContext } from "react";
import type {
  ComponentProps,
  ComponentPropsWithoutRef,
  MouseEvent,
} from "react";

import { cn } from "../../lib/cn";
import { CheckIcon, ChevronRightIcon, MinusIcon } from "./icons";
import {
  menuCompactItemClassName,
  menuCompactPopupClassName,
  menuItemClassName,
  menuListPaddingClassName,
  menuPopupClassName,
  menuSeparatorClassName,
} from "./menu-chrome";
import { anchoredTriggerClassName } from "./overlay-chrome";
import { popupSideOffset } from "./popup-surface";
import {
  useAnchorTrigger,
  useAnchorTriggerRef,
  useStableAnchor,
} from "./stable-anchor";
import type { AnchorTrigger } from "./stable-anchor";

const DropdownMenuAnchorContext = createContext<AnchorTrigger | null>(null);

export const DropdownMenu = <Payload = unknown,>({
  onOpenChange,
  ...props
}: MenuPrimitive.Root.Props<Payload>) => {
  const [anchorTrigger, rememberTrigger] = useAnchorTrigger(props);

  return (
    <DropdownMenuAnchorContext.Provider value={anchorTrigger}>
      <MenuPrimitive.Root
        onOpenChange={(open, details) => {
          onOpenChange?.(open, details);
          rememberTrigger(open, details);
        }}
        {...props}
      />
    </DropdownMenuAnchorContext.Provider>
  );
};

export const DropdownMenuSubmenu = ({
  onOpenChange,
  ...props
}: MenuPrimitive.SubmenuRoot.Props) => {
  const [anchorTrigger, rememberTrigger] = useAnchorTrigger(props);

  return (
    <DropdownMenuAnchorContext.Provider value={anchorTrigger}>
      <MenuPrimitive.SubmenuRoot
        onOpenChange={(open, details) => {
          onOpenChange?.(open, details);
          rememberTrigger(open, details);
        }}
        {...props}
      />
    </DropdownMenuAnchorContext.Provider>
  );
};

export const DropdownMenuPortal = MenuPrimitive.Portal;

// Mounts with the popup, so every open measures its anchor afresh.
const DropdownMenuPositioner = ({
  anchor,
  ...props
}: ComponentPropsWithoutRef<typeof MenuPrimitive.Positioner>) => {
  const stableAnchor = useStableAnchor(
    anchor,
    useContext(DropdownMenuAnchorContext)
  );

  return <MenuPrimitive.Positioner anchor={stableAnchor} {...props} />;
};

type DropdownMenuDensity = "default" | "compact";

const DropdownMenuDensityContext =
  createContext<DropdownMenuDensity>("default");

const dropdownMenuTriggerVariants = cva(anchoredTriggerClassName, {
  defaultVariants: { chrome: "default" },
  variants: {
    appearance: {
      // Muted square icon button, e.g. row overflow menus.
      icon: "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-fg transition-colors hover:bg-control-hover hover:text-fg disabled:pointer-events-none disabled:opacity-50",
      // Transparent square icon button that stays invisible while its menu
      // is open, e.g. the sidebar help menu.
      "icon-transparent":
        "inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-transparent text-muted-fg hover:bg-transparent hover:text-fg focus-visible:bg-transparent focus-visible:text-fg data-popup-open:bg-transparent data-popup-open:text-fg",
      // Caption-muted row, e.g. the chat composer policy picker.
      row: "flex min-w-0 items-center gap-2 rounded-md py-1 text-caption text-muted-fg transition-colors hover:text-fg",
      // Strong row, e.g. the conversation history picker.
      "row-strong":
        "flex min-w-0 items-center gap-2 rounded-md text-left text-body-sm font-medium text-fg",
    },
    chrome: {
      default: null,
      toolbar: "rounded-tray-control",
    },
  },
});

type DropdownMenuTriggerProps = ComponentProps<typeof MenuPrimitive.Trigger> &
  VariantProps<typeof dropdownMenuTriggerVariants>;

export const DropdownMenuTrigger = ({
  appearance,
  chrome = "default",
  className,
  ref,
  ...props
}: DropdownMenuTriggerProps) => {
  const triggerRef = useAnchorTriggerRef(
    useContext(DropdownMenuAnchorContext),
    ref
  );

  return (
    <MenuPrimitive.Trigger
      className={cn(
        dropdownMenuTriggerVariants({ appearance, chrome }),
        className
      )}
      ref={triggerRef}
      {...props}
    />
  );
};

export const DropdownMenuContent = ({
  align = "center",
  alignOffset = 0,
  anchor,
  className,
  scroll = "popup",
  side = "bottom",
  sideOffset = popupSideOffset,
  size = "default",
  ...props
}: ComponentPropsWithoutRef<typeof MenuPrimitive.Popup> &
  Pick<
    ComponentPropsWithoutRef<typeof MenuPrimitive.Positioner>,
    "align" | "alignOffset" | "anchor" | "side" | "sideOffset"
  > & {
    // "viewport" hands scrolling and list padding to a DropdownMenuViewport
    // child, so its scrollbar sits at the panel edge.
    scroll?: "popup" | "viewport";
    size?: DropdownMenuDensity;
  }) => (
  <DropdownMenuPortal>
    <DropdownMenuPositioner
      align={align}
      alignOffset={alignOffset}
      anchor={anchor}
      className="z-50"
      side={side}
      sideOffset={sideOffset}
    >
      <DropdownMenuDensityContext.Provider value={size}>
        <MenuPrimitive.Popup
          className={cn(
            menuPopupClassName,
            { [menuCompactPopupClassName]: size === "compact" },
            { "flex flex-col overflow-hidden p-0": scroll === "viewport" },
            className
          )}
          {...props}
        />
      </DropdownMenuDensityContext.Provider>
    </DropdownMenuPositioner>
  </DropdownMenuPortal>
);

export const DropdownMenuViewport = ({
  className,
  ...props
}: ComponentProps<"div">) => {
  const size = useContext(DropdownMenuDensityContext);

  return (
    <div
      className={cn(
        "min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain",
        size === "compact" ? "p-1" : menuListPaddingClassName,
        className
      )}
      {...props}
    />
  );
};

export const DropdownMenuSubmenuContent = ({
  align = "start",
  alignOffset = -4,
  className,
  side = "right",
  sideOffset = 4,
  size,
  ...props
}: ComponentPropsWithoutRef<typeof MenuPrimitive.Popup> &
  Pick<
    ComponentPropsWithoutRef<typeof MenuPrimitive.Positioner>,
    "align" | "alignOffset" | "side" | "sideOffset"
  > & { size?: DropdownMenuDensity }) => {
  const parentSize = useContext(DropdownMenuDensityContext);
  const resolvedSize = size ?? parentSize;

  return (
    <DropdownMenuPortal>
      <DropdownMenuPositioner
        align={align}
        alignOffset={alignOffset}
        className="z-50"
        side={side}
        sideOffset={sideOffset}
      >
        <DropdownMenuDensityContext.Provider value={resolvedSize}>
          <MenuPrimitive.Popup
            className={cn(
              menuPopupClassName,
              { [menuCompactPopupClassName]: resolvedSize === "compact" },
              className
            )}
            {...props}
          />
        </DropdownMenuDensityContext.Provider>
      </DropdownMenuPositioner>
    </DropdownMenuPortal>
  );
};

type DropdownMenuItemProps = Omit<
  ComponentPropsWithoutRef<typeof MenuPrimitive.Item>,
  "closeOnClick" | "onClick"
> & {
  closeOnSelect?: boolean;
  onSelect?: (event: MouseEvent<HTMLElement>) => void;
  tone?: "default" | "destructive";
};

export const DropdownMenuItem = ({
  className,
  closeOnSelect = true,
  onSelect,
  tone = "default",
  ...props
}: DropdownMenuItemProps) => {
  const size = useContext(DropdownMenuDensityContext);

  return (
    <MenuPrimitive.Item
      className={cn(
        menuItemClassName,
        { [menuCompactItemClassName]: size === "compact" },
        {
          "text-destructive": tone === "destructive",
        },
        className
      )}
      closeOnClick={closeOnSelect}
      onClick={(event: MouseEvent<HTMLElement>) => onSelect?.(event)}
      {...props}
    />
  );
};

type DropdownMenuCheckboxItemProps = Omit<
  ComponentPropsWithoutRef<typeof MenuPrimitive.CheckboxItem>,
  "closeOnClick"
> & {
  closeOnSelect?: boolean;
  indeterminate?: boolean;
};

export const DropdownMenuCheckboxItem = ({
  children,
  className,
  closeOnSelect = false,
  indeterminate = false,
  ...props
}: DropdownMenuCheckboxItemProps) => {
  const size = useContext(DropdownMenuDensityContext);

  return (
    <MenuPrimitive.CheckboxItem
      className={cn(
        menuItemClassName,
        "pl-8",
        {
          [menuCompactItemClassName]: size === "compact",
          "pl-7": size === "compact",
        },
        className
      )}
      closeOnClick={closeOnSelect}
      {...(indeterminate ? { "aria-checked": "mixed" as const } : {})}
      {...props}
    >
      <span
        className={cn(
          "pointer-events-none absolute left-2 flex size-4 items-center justify-center text-fg",
          { "left-1.5": size === "compact" }
        )}
      >
        {indeterminate ? (
          <MinusIcon className="size-3.5" />
        ) : (
          <MenuPrimitive.CheckboxItemIndicator>
            <CheckIcon className="size-3.5" />
          </MenuPrimitive.CheckboxItemIndicator>
        )}
      </span>
      {children}
    </MenuPrimitive.CheckboxItem>
  );
};

export const DropdownMenuSubmenuTrigger = ({
  children,
  className,
  ref,
  ...props
}: ComponentProps<typeof MenuPrimitive.SubmenuTrigger>) => {
  const size = useContext(DropdownMenuDensityContext);
  const triggerRef = useAnchorTriggerRef(
    useContext(DropdownMenuAnchorContext),
    ref
  );

  return (
    <MenuPrimitive.SubmenuTrigger
      className={cn(
        menuItemClassName,
        "data-popup-open:bg-popover-highlight",
        { [menuCompactItemClassName]: size === "compact" },
        className
      )}
      ref={triggerRef}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ms-auto size-4 shrink-0 text-muted-fg" />
    </MenuPrimitive.SubmenuTrigger>
  );
};

export const DropdownMenuSeparator = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof MenuPrimitive.Separator>) => {
  const size = useContext(DropdownMenuDensityContext);

  return (
    <MenuPrimitive.Separator
      className={cn(
        menuSeparatorClassName,
        { "my-1": size === "compact" },
        className
      )}
      {...props}
    />
  );
};
