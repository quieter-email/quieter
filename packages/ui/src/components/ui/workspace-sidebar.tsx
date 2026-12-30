"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { cn } from "@quieter/ui/cn";
import { domMax, LazyMotion } from "motion/react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ComponentPropsWithoutRef, CSSProperties, ReactNode } from "react";

import { Button } from "./button";
import type { ButtonProps } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export type DesktopSidebarMode = "expanded" | "rail";

// Labels fade in when someone expands the rail. Otherwise they are there from the first frame.
export const sidebarLabelMotionClassName =
  "transition-opacity duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out) motion-reduce:transition-none in-data-rail-toggled:motion-safe:starting:opacity-0";

export const resizeHandleLineClassName =
  "pointer-events-none relative my-6 w-px bg-linear-to-b from-transparent via-fg/45 to-transparent opacity-0 transition-opacity duration-(--app-motion-duration-feedback) group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100 group-data-popup-open/resize:opacity-100 before:absolute before:inset-y-1/4 before:right-0 before:w-1 before:bg-linear-to-b before:from-transparent before:via-fg/20 before:to-transparent before:blur-xs motion-reduce:transition-none";

export const WorkspaceSidebarButton = ({
  treatment,
  mode,
  className,
  ...props
}: ButtonProps & {
  treatment: "primary" | "switcher" | "navigation";
  mode: DesktopSidebarMode | "standard";
}) => {
  const sizes = {
    navigation: "sm",
    primary: "default",
    switcher: "auto",
  } as const;
  return (
    <Button
      focusRing={treatment === "navigation" ? "inset" : undefined}
      variant={treatment === "primary" ? "default" : "ghost"}
      size={mode === "rail" ? "icon" : sizes[treatment]}
      {...props}
      className={cn(
        "cursor-default",
        {
          "aria-[current=page]:bg-panel aria-[current=page]:text-primary aria-[current=page]:shadow-surface":
            treatment === "navigation" && mode === "rail",
          "gap-2.5 rounded-sm px-2.25 text-fg max-lg:h-11":
            treatment === "navigation" && mode === "expanded",
          "gap-3 px-3": treatment === "navigation" && mode === "standard",
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- Keep both ends of the button inset while the panel reveals its full-width content.
          "max-w-[calc(100cqi-7*var(--spacing))]":
            treatment === "primary" && mode === "expanded",
          "px-2.25": treatment === "switcher" && mode === "expanded",
          "relative z-10 w-full justify-start bg-transparent text-left hover:bg-transparent active:scale-100 active:bg-transparent aria-[current=page]:bg-transparent aria-[current=page]:hover:bg-transparent aria-[current=page]:active:bg-transparent motion-reduce:active:scale-100":
            treatment === "navigation" && mode !== "rail",
          "relative z-10 w-full min-w-0 rounded-md hover:bg-transparent hover:text-fg active:scale-100":
            treatment === "switcher",
          "w-full justify-start overflow-clip rounded-sm px-2.5":
            treatment === "primary" && mode === "expanded",
          "w-full justify-start px-4":
            treatment === "primary" && mode === "standard",
        },
        className
      )}
    />
  );
};

export const WorkspaceSidebarFrame = ({
  children,
  className,
  collapsed = false,
  inert,
  "aria-hidden": ariaHidden,
  ...props
}: ComponentPropsWithoutRef<"aside"> & { collapsed?: boolean }) => (
  <aside
    {...props}
    aria-hidden={collapsed || ariaHidden}
    className={cn(
      "relative hidden h-full shrink-0 overflow-hidden bg-transparent text-fg transition-[width,opacity] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none lg:flex lg:flex-col",
      {
        "pointer-events-none w-0 opacity-0": collapsed,
        "w-64": !collapsed,
      },
      className
    )}
    inert={collapsed || inert}
  >
    <div className="relative flex h-full w-64 shrink-0 flex-col">
      {children}
    </div>
  </aside>
);

export type SidebarSize = {
  collapsed: boolean;
  width?: number;
};

type SidebarRail = SidebarSize & {
  onResize: (size: SidebarSize) => void;
  shortcut?: ReactNode;
};

type SidebarDrag = {
  pointerId: number;
  startX: number;
  startY: number;
  startWidth: number;
  size: Required<SidebarSize> | null;
};

const defaultWidth = 222;
const minWidth = 200;
const maxWidth = 360;
const railWidth = 64;
const snapCenter = (minWidth + railWidth) / 2;
const buffer = 16;

const dragSize = (drag: SidebarDrag, x: number, y: number) => {
  const dx = x - drag.startX;
  if (!drag.size && Math.hypot(dx, y - drag.startY) < 4) {
    return null;
  }

  // Separate snap points keep a small reversal from undoing the last snap.
  const target = drag.startWidth + dx;
  const wasCollapsed = drag.size?.collapsed ?? drag.startWidth === railWidth;
  const collapsed = target < snapCenter + (wasCollapsed ? buffer : -buffer);
  if (collapsed) {
    const pull = Math.max(0, target - railWidth - buffer);
    return { collapsed, width: railWidth + pull / 6 };
  }
  const push = Math.max(0, minWidth - target - buffer);
  return {
    collapsed,
    width: Math.min(maxWidth, Math.max(minWidth, target)) - push / 6,
  };
};

const keyboardSize = (
  key: string,
  collapsed: boolean,
  width: number
): SidebarSize | undefined => {
  switch (key) {
    case " ":
    case "Enter": {
      return { collapsed: !collapsed };
    }
    case "ArrowLeft": {
      return collapsed || width === minWidth
        ? { collapsed: true }
        : { collapsed: false, width: Math.max(minWidth, width - 8) };
    }
    case "ArrowRight": {
      return collapsed
        ? { collapsed: false }
        : { collapsed: false, width: Math.min(maxWidth, width + 8) };
    }
    case "Home": {
      return { collapsed: false, width: minWidth };
    }
    case "End": {
      return { collapsed: false, width: maxWidth };
    }
    default: {
      return undefined;
    }
  }
};

const ResizableSidebar = ({
  children,
  collapsed,
  label,
  onResize,
  shortcut,
  width = defaultWidth,
}: SidebarRail & {
  children: (close?: () => void, mode?: DesktopSidebarMode) => ReactNode;
  label: string;
}) => {
  const sidebarRef = useRef<HTMLElement>(null);
  const dragRef = useRef<SidebarDrag | null>(null);
  const [dragMode, setDragMode] = useState<DesktopSidebarMode | null>(null);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const expandedWidth = Math.max(minWidth, Math.min(maxWidth, width));
  const displayWidth = collapsed ? railWidth : expandedWidth;
  const mode = dragMode ?? (collapsed ? "rail" : "expanded");
  const [previousMode, setPreviousMode] = useState(mode);
  const [isToggled, setIsToggled] = useState(false);
  if (mode !== previousMode) {
    setPreviousMode(mode);
    setIsToggled(true);
  }
  const sidebarStyle: CSSProperties & Record<"--sidebar-width", string> = {
    "--sidebar-width": `${displayWidth}px`,
  };
  // Keep the dragged width until React commits the saved width, even if layout is read during release.
  useLayoutEffect(() => {
    if (dragMode === null) {
      sidebarRef.current?.style.removeProperty("width");
    }
  }, [dragMode]);

  const stopDrag = (handle: HTMLDivElement) => {
    if (!dragRef.current) {
      return;
    }
    dragRef.current = null;
    handle.ariaValueNow = String(Math.round(displayWidth));
    setDragMode(null);
    setTooltipOpen(false);
  };

  return (
    <aside
      aria-label={label}
      className={cn(
        "@container relative hidden h-full w-(--sidebar-width) shrink-0 overflow-hidden text-fg transition-[width] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none lg:flex",
        { "transition-none": dragMode !== null }
      )}
      data-rail-toggled={isToggled || undefined}
      data-workspace-rail={mode}
      ref={sidebarRef}
      style={sidebarStyle}
    >
      <div
        className={cn("flex h-full shrink-0 flex-col", {
          "w-(--sidebar-width)": dragMode === null,
          "w-full": dragMode !== null,
        })}
      >
        {children(undefined, mode)}
      </div>
      <Tooltip
        disableHoverablePopup
        open={tooltipOpen && dragMode === null}
        onOpenChange={setTooltipOpen}
        trackCursorAxis="both"
      >
        <TooltipTrigger
          closeOnClick={false}
          delay={0}
          render={
            <div
              aria-label={`Resize ${label}`}
              aria-orientation="vertical"
              aria-valuemax={maxWidth}
              aria-valuemin={railWidth}
              aria-valuenow={Math.round(displayWidth)}
              aria-valuetext={mode === "rail" ? "Collapsed" : undefined}
              className="group/resize focus-inset absolute inset-y-0 right-0 z-20 flex w-2 cursor-col-resize touch-none justify-end outline-none select-none"
              onMouseDown={(event) => {
                // A moving edge can put a draggable navigation link under the initial press.
                event.preventDefault();
                event.currentTarget.focus({ preventScroll: true });
              }}
              onKeyDown={(event) => {
                const drag = dragRef.current;
                if (drag) {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.currentTarget.releasePointerCapture(drag.pointerId);
                    stopDrag(event.currentTarget);
                  }
                  return;
                }
                const next = keyboardSize(event.key, collapsed, expandedWidth);
                if (next) {
                  event.preventDefault();
                  onResize(next);
                }
              }}
              onClick={(event) => {
                if (event.detail === 0) {
                  onResize({ collapsed: !collapsed });
                }
              }}
              onPointerDown={(event) => {
                if (event.button !== 0 || !event.isPrimary || dragRef.current) {
                  return;
                }
                event.currentTarget.setPointerCapture(event.pointerId);
                setDragMode(mode);
                dragRef.current = {
                  pointerId: event.pointerId,
                  size: null,
                  startWidth: displayWidth,
                  startX: event.clientX,
                  startY: event.clientY,
                };
              }}
              onPointerMove={(event) => {
                const drag = dragRef.current;
                if (drag?.pointerId !== event.pointerId) {
                  return;
                }
                const size = dragSize(drag, event.clientX, event.clientY);
                if (
                  !size ||
                  size.width === drag.size?.width ||
                  !sidebarRef.current
                ) {
                  return;
                }
                if (size.collapsed !== (drag.size?.collapsed ?? collapsed)) {
                  setDragMode(size.collapsed ? "rail" : "expanded");
                }
                drag.size = size;
                sidebarRef.current.style.width = `${size.width}px`;
                event.currentTarget.ariaValueNow = String(
                  Math.round(size.width)
                );
              }}
              onPointerUp={(event) => {
                const drag = dragRef.current;
                if (drag?.pointerId !== event.pointerId) {
                  return;
                }
                const size = dragSize(drag, event.clientX, event.clientY);
                stopDrag(event.currentTarget);
                if (!size) {
                  onResize({ collapsed: !collapsed });
                } else if (size.collapsed) {
                  onResize({ collapsed: true });
                } else {
                  onResize({
                    collapsed: false,
                    width: Math.max(minWidth, size.width),
                  });
                }
              }}
              onLostPointerCapture={(event) => {
                stopDrag(event.currentTarget);
              }}
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An interactive splitter needs a focusable range and pointer capture.
              role="separator"
              tabIndex={0}
            >
              <span
                aria-hidden
                className={cn(resizeHandleLineClassName, {
                  "opacity-100": dragMode !== null,
                })}
              />
            </div>
          }
        />
        <TooltipContent side="right" sideOffset={12}>
          <div className="flex flex-col gap-1">
            <span>Drag to resize</span>
            <span className="flex items-center gap-2">
              {mode === "rail" ? "Click to expand" : "Click to collapse"}
              {shortcut}
            </span>
          </div>
        </TooltipContent>
      </Tooltip>
    </aside>
  );
};

type WorkspaceSidebarProps = {
  children: (close?: () => void, mode?: DesktopSidebarMode) => ReactNode;
  collapsed?: boolean;
  rail?: SidebarRail;
  isMobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
  onMobileOpenChangeComplete?: (open: boolean) => void;
  label: string;
};

export const WorkspaceSidebar = ({
  children,
  collapsed = false,
  isMobileOpen,
  onMobileOpenChange,
  onMobileOpenChangeComplete,
  label,
  rail,
}: WorkspaceSidebarProps) => {
  const closeMobileSidebar = useEffectEvent(() => {
    onMobileOpenChange(false);
  });
  useEffect((): (() => void) | undefined => {
    if (!isMobileOpen) {
      return undefined;
    }
    const desktop = window.matchMedia("(min-width: 64rem)");
    const closeOnDesktop = () => {
      if (desktop.matches) {
        closeMobileSidebar();
      }
    };
    closeOnDesktop();
    desktop.addEventListener("change", closeOnDesktop);
    return () => {
      desktop.removeEventListener("change", closeOnDesktop);
    };
  }, [isMobileOpen]);

  return (
    <LazyMotion features={domMax}>
      {rail && !collapsed ? (
        <ResizableSidebar {...rail} label={label}>
          {children}
        </ResizableSidebar>
      ) : (
        <WorkspaceSidebarFrame collapsed={collapsed}>
          {children()}
        </WorkspaceSidebarFrame>
      )}
      <DialogPrimitive.Root
        modal
        open={isMobileOpen}
        onOpenChange={onMobileOpenChange}
        onOpenChangeComplete={onMobileOpenChangeComplete}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Backdrop className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
          <DialogPrimitive.Popup
            aria-label={label}
            initialFocus
            finalFocus
            className="fixed inset-y-0 left-0 isolate z-50 flex w-[min(20rem,calc(100vw-2.5rem))] origin-left flex-col overflow-hidden bg-bg pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-fg shadow-lg transition-[opacity,scale,translate] duration-250 ease-(--app-motion-ease-out) outline-none data-ending-style:opacity-0 data-ending-style:duration-200 data-starting-style:opacity-0 motion-safe:data-ending-style:-translate-x-full motion-safe:data-ending-style:scale-[0.97] motion-safe:data-starting-style:-translate-x-full motion-safe:data-starting-style:scale-[0.97] motion-reduce:transition-opacity"
          >
            {children(() => {
              onMobileOpenChange(false);
            })}
          </DialogPrimitive.Popup>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </LazyMotion>
  );
};
