"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { cn } from "@quieter/ui/cn";
import { domMax, LazyMotion } from "motion/react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ComponentPropsWithoutRef, CSSProperties, ReactNode } from "react";

import { Button } from "./button";
import type { ButtonProps } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export type DesktopSidebarMode = "expanded" | "preview" | "rail";

export const sidebarLabelMotionClassName =
  "transition-opacity duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out) group-data-[workspace-rail=rail]/rail:opacity-0 motion-reduce:transition-none motion-safe:starting:opacity-0";

export const WorkspaceSidebarButton = ({
  treatment,
  mode,
  className,
  ...props
}: ButtonProps & {
  treatment: "primary" | "switcher" | "navigation";
  mode: DesktopSidebarMode | "standard";
}) => {
  const desktop = mode === "expanded" || mode === "preview";
  const sizes = {
    navigation: mode === "preview" ? "default" : "sm",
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
        {
          "aria-[current=page]:bg-panel aria-[current=page]:text-primary aria-[current=page]:shadow-surface":
            treatment === "navigation" && mode === "rail",
          "gap-2.5 rounded-sm px-2.25 text-fg":
            treatment === "navigation" && desktop,
          "gap-3 px-3": treatment === "navigation" && mode === "standard",
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- Keep both ends of the button inset while the panel reveals its full-width content.
          "max-w-[calc(100cqi-7*var(--spacing))]":
            treatment === "primary" && mode === "expanded",
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- The rail has one extra spacing unit of combined horizontal padding.
          "max-w-[calc(100cqi-8*var(--spacing))]":
            treatment === "primary" && mode === "preview",
          "px-2.25": treatment === "switcher" && desktop,
          "py-0": treatment === "switcher" && mode === "preview",
          "relative z-10 w-full justify-start bg-transparent text-left hover:bg-transparent active:scale-100 active:bg-transparent aria-[current=page]:bg-transparent aria-[current=page]:hover:bg-transparent aria-[current=page]:active:bg-transparent motion-reduce:active:scale-100":
            treatment === "navigation" && mode !== "rail",
          "relative z-10 w-full min-w-0 rounded-md hover:bg-transparent hover:text-fg active:scale-100":
            treatment === "switcher",
          "w-full justify-start overflow-clip rounded-sm px-2.5":
            treatment === "primary" && desktop,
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

const openSidebarPopup =
  "[data-popup-open], [aria-haspopup][aria-expanded=true]";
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
  const [preview, setPreview] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const sidebar = useRef<HTMLElement>(null);
  const [drag, setDrag] = useState<SidebarDrag | null>(null);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const expandedWidth = Math.max(minWidth, Math.min(maxWidth, width));
  const inRail = drag?.size?.collapsed ?? collapsed;
  if (preview && (!collapsed || drag?.size)) {
    setPreview(false);
  }
  let mode: DesktopSidebarMode = "expanded";
  if (inRail) {
    mode = preview ? "preview" : "rail";
  }
  const [modeChange, setModeChange] = useState({ from: mode, to: mode });
  if (modeChange.to !== mode) {
    setModeChange({ from: modeChange.to, to: mode });
  }
  // Preview keeps the icons aligned with the rail while the labels fade out.
  const contentMode =
    mode === "rail" && modeChange.from !== "rail" ? "preview" : mode;
  const layered = mode === "preview" || modeChange.from === "preview";
  const displayWidth =
    drag?.size?.width ?? (inRail ? railWidth : expandedWidth);
  const tracking = drag !== null && modeChange.from === modeChange.to;
  const sidebarStyle: CSSProperties &
    Record<"--sidebar-width" | "--rail-width", string> = {
    "--rail-width": `${inRail ? displayWidth : railWidth}px`,
    "--sidebar-width": `${inRail ? expandedWidth : displayWidth}px`,
  };
  const cancelPreview = () => {
    window.clearTimeout(timer.current);
    setPreview(false);
  };
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    []
  );

  useEffect((): (() => void) | undefined => {
    if (modeChange.from === modeChange.to) {
      return undefined;
    }
    let active = true;
    const settle = async () => {
      const transitions = [sidebar.current, panel.current].flatMap(
        (node) => node?.getAnimations() ?? []
      );
      await Promise.allSettled(
        transitions.map(async (animation) => await animation.finished)
      );
      if (active) {
        setModeChange({ from: modeChange.to, to: modeChange.to });
      }
    };
    void settle();
    return () => {
      active = false;
    };
  }, [modeChange]);

  useEffect((): (() => void) | undefined => {
    const node = sidebar.current;
    if (!node || !preview) {
      return undefined;
    }
    const settle = () => {
      if (!node.matches(":hover") && !node.querySelector(openSidebarPopup)) {
        setPreview(false);
      }
    };
    const dismiss = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !event.isComposing &&
        (event.target === document.body ||
          (event.target instanceof Node && node.contains(event.target))) &&
        !node.querySelector(openSidebarPopup)
      ) {
        event.preventDefault();
        setPreview(false);
      }
    };
    document.addEventListener("keydown", dismiss);
    const observer = new MutationObserver(settle);
    observer.observe(node, {
      attributeFilter: ["data-popup-open", "aria-expanded"],
      subtree: true,
    });
    return () => {
      document.removeEventListener("keydown", dismiss);
      observer.disconnect();
    };
  }, [preview]);

  return (
    <aside
      aria-label={label}
      className={cn(
        "group/rail relative hidden h-full shrink-0 text-fg transition-[width] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none lg:flex",
        {
          "transition-none": tracking,
          "w-(--rail-width)": inRail,
          "w-(--sidebar-width)": !inRail,
        }
      )}
      data-workspace-rail={mode}
      style={sidebarStyle}
      onPointerDownCapture={() => {
        window.clearTimeout(timer.current);
      }}
      ref={sidebar}
      onPointerLeave={(event) => {
        if (!event.currentTarget.querySelector(openSidebarPopup)) {
          cancelPreview();
        }
      }}
    >
      <div
        className={cn(
          "@container relative h-full shrink-0 overflow-hidden transition-[width,box-shadow] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none",
          {
            "shadow-elevation": mode === "preview",
            "transition-none": tracking,
            "w-(--rail-width)": mode === "rail",
            "w-(--sidebar-width)": mode !== "rail",
            "z-30 bg-canvas": layered,
          }
        )}
        ref={panel}
      >
        <div
          className={cn("flex h-full flex-col", {
            "w-(--sidebar-width)": contentMode !== "rail",
            "w-16": contentMode === "rail",
          })}
          onPointerEnter={(event) => {
            if (collapsed && !drag && event.pointerType === "mouse") {
              timer.current = window.setTimeout(() => {
                setPreview(true);
              }, 500);
            }
          }}
        >
          {children(undefined, contentMode)}
        </div>
        <Tooltip
          disableHoverablePopup
          open={tooltipOpen || drag !== null}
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
                aria-valuetext={inRail ? "Collapsed" : undefined}
                className="focus-inset absolute inset-y-0 right-0 z-20 flex w-2 cursor-col-resize touch-none justify-end outline-none select-none after:w-px after:bg-fg/30 after:mask-y-from-90% after:mask-y-to-100% after:opacity-0 after:transition-opacity after:duration-(--app-motion-duration-feedback) hover:after:opacity-100 focus-visible:after:opacity-100 data-popup-open:after:opacity-100 motion-reduce:after:transition-none"
                onPointerEnter={() => {
                  window.clearTimeout(timer.current);
                }}
                onMouseDown={(event) => {
                  // A moving edge can put a draggable navigation link under the initial press.
                  event.preventDefault();
                  event.currentTarget.focus({ preventScroll: true });
                }}
                onKeyDown={(event) => {
                  if (drag) {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      event.currentTarget.releasePointerCapture(drag.pointerId);
                      setDrag(null);
                      setTooltipOpen(false);
                    }
                    return;
                  }
                  const next = keyboardSize(
                    event.key,
                    collapsed,
                    expandedWidth
                  );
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
                  if (event.button !== 0 || !event.isPrimary || drag) {
                    return;
                  }
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setDrag({
                    pointerId: event.pointerId,
                    size: null,
                    startWidth: mode === "rail" ? railWidth : expandedWidth,
                    startX: event.clientX,
                    startY: event.clientY,
                  });
                }}
                onPointerMove={(event) => {
                  if (drag?.pointerId !== event.pointerId) {
                    return;
                  }
                  const size = dragSize(drag, event.clientX, event.clientY);
                  if (size) {
                    setDrag({ ...drag, size });
                  }
                }}
                onPointerUp={(event) => {
                  if (drag?.pointerId !== event.pointerId) {
                    return;
                  }
                  const size = dragSize(drag, event.clientX, event.clientY);
                  setDrag(null);
                  setTooltipOpen(false);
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
                onLostPointerCapture={() => {
                  setDrag(null);
                  setTooltipOpen(false);
                }}
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An interactive splitter needs a focusable range and pointer capture.
                role="separator"
                tabIndex={0}
              />
            }
          />
          <TooltipContent side="right" sideOffset={12}>
            <div className="flex flex-col gap-1">
              <span>Drag to resize</span>
              <span className="flex items-center gap-2">
                {inRail ? "Click to expand" : "Click to collapse"}
                {shortcut}
              </span>
            </div>
          </TooltipContent>
        </Tooltip>
      </div>
    </aside>
  );
};

type WorkspaceSidebarProps = {
  children: (close?: () => void, mode?: DesktopSidebarMode) => ReactNode;
  collapsed?: boolean;
  rail?: SidebarRail;
  isMobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
  label: string;
};

export const WorkspaceSidebar = ({
  children,
  collapsed = false,
  isMobileOpen,
  onMobileOpenChange,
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
