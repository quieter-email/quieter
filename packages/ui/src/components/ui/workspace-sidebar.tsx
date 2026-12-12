"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { cn } from "@quieter/ui/cn";
import { domMax, LazyMotion } from "motion/react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ComponentPropsWithoutRef, CSSProperties, ReactNode } from "react";

import { Button } from "./button";
import type { ButtonProps } from "./button";

export type DesktopSidebarMode = "expanded" | "preview" | "rail";

const primarySizes = {
  expanded: "sm",
  preview: "default",
  rail: "icon",
  standard: "default",
} as const;

export const WorkspaceSidebarButton = ({
  treatment,
  mode,
  className,
  ...props
}: ButtonProps & {
  treatment: "primary" | "switcher" | "navigation";
  mode: DesktopSidebarMode | "standard";
}) => {
  const compact = mode === "expanded" || mode === "preview";
  const size =
    treatment === "navigation" && mode === "preview" ? "default" : "sm";
  const navigationSize = treatment === "switcher" ? "auto" : size;
  const controlSize = mode === "rail" ? "icon" : navigationSize;
  return (
    <Button
      variant={treatment === "primary" ? "default" : "ghost"}
      size={treatment === "primary" ? primarySizes[mode] : controlSize}
      {...props}
      className={cn(
        {
          "aria-[current=page]:bg-panel aria-[current=page]:text-primary aria-[current=page]:shadow-surface":
            treatment === "navigation" && mode === "rail",
          "gap-2.5 rounded-sm px-2.25 text-caption font-normal text-fg":
            treatment === "navigation" && compact,
          "gap-3 px-3": treatment === "navigation" && mode === "standard",
          "px-2.25 py-0 text-left":
            treatment === "switcher" && mode === "preview",
          "px-2.25 py-1.5 text-left":
            treatment === "switcher" && mode === "expanded",
          "relative z-10 w-full justify-start bg-transparent text-left hover:bg-transparent active:scale-100 active:bg-transparent aria-[current=page]:bg-transparent aria-[current=page]:hover:bg-transparent aria-[current=page]:active:bg-transparent motion-reduce:active:scale-100":
            treatment === "navigation" && mode !== "rail",
          "relative z-10 w-full min-w-0 rounded-md hover:bg-transparent hover:text-fg active:scale-100":
            treatment === "switcher",
          "w-full justify-start px-4":
            treatment === "primary" && mode === "standard",
          "w-full justify-start rounded-sm px-2.5 text-caption font-normal":
            treatment === "primary" && compact,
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

type SidebarRail = {
  collapsed: boolean;
  width?: number;
  onResize: (width: number) => void;
};

const defaultWidth = 222;
const minWidth = 200;
const maxWidth = 360;

const ResizableSidebar = ({
  children,
  collapsed,
  label,
  onResize,
  width = defaultWidth,
}: SidebarRail & {
  children: (close?: () => void, mode?: DesktopSidebarMode) => ReactNode;
  label: string;
}) => {
  const [preview, setPreview] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const sidebar = useRef<HTMLElement>(null);
  const [drag, setDrag] = useState<{ start: number; width: number } | null>(
    null
  );
  const expandedWidth = Math.max(minWidth, Math.min(maxWidth, width));
  if (preview && !collapsed) {
    setPreview(false);
  }
  const rail = collapsed && !preview;
  const expandedMode = preview ? "preview" : "expanded";
  const sidebarStyle: CSSProperties & { "--sidebar-width": string } = {
    "--sidebar-width": `${drag?.width ?? expandedWidth}px`,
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
    const node = sidebar.current;
    if (!node || !preview) {
      return undefined;
    }
    const settle = () => {
      if (
        !node.matches(":hover") &&
        !node.querySelector(
          "[data-popup-open], [aria-haspopup][aria-expanded=true]"
        )
      ) {
        setPreview(false);
      }
    };
    const observer = new MutationObserver(settle);
    observer.observe(node, {
      attributeFilter: ["data-popup-open", "aria-expanded"],
      subtree: true,
    });
    return () => {
      observer.disconnect();
    };
  }, [preview]);

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape dismisses the rail preview from any focused descendant.
    <aside
      aria-label={label}
      className={cn("relative hidden h-full shrink-0 text-fg lg:flex", {
        "w-(--sidebar-width)": !collapsed,
        "w-16": collapsed,
      })}
      style={sidebarStyle}
      onPointerEnter={(event) => {
        if (collapsed && event.pointerType === "mouse") {
          timer.current = window.setTimeout(() => {
            setPreview(true);
          }, 500);
        }
      }}
      onPointerDownCapture={() => {
        window.clearTimeout(timer.current);
      }}
      ref={sidebar}
      onPointerLeave={(event) => {
        if (
          !event.currentTarget.querySelector(
            "[data-popup-open], [aria-haspopup][aria-expanded=true]"
          )
        ) {
          cancelPreview();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          cancelPreview();
        }
      }}
    >
      <div
        className={cn("relative flex h-full shrink-0 flex-col", {
          "w-(--sidebar-width)": !rail,
          "w-full": rail,
          "z-30 bg-canvas shadow-elevation": collapsed && preview,
        })}
      >
        {children(undefined, rail ? "rail" : expandedMode)}
      </div>
      {!collapsed && (
        <div
          aria-label={`Resize ${label}`}
          aria-orientation="vertical"
          aria-valuemax={maxWidth}
          aria-valuemin={minWidth}
          aria-valuenow={drag?.width ?? expandedWidth}
          className="absolute inset-y-0 right-0 z-20 flex w-2 cursor-col-resize touch-none justify-center outline-none select-none after:my-4 after:w-px after:rounded-full hover:after:bg-border-strong focus-visible:after:bg-ring active:after:bg-ring"
          onDoubleClick={() => {
            onResize(defaultWidth);
          }}
          onKeyDown={(event) => {
            let next: number;
            switch (event.key) {
              case "ArrowLeft": {
                next = Math.max(minWidth, expandedWidth - 8);
                break;
              }
              case "ArrowRight": {
                next = Math.min(maxWidth, expandedWidth + 8);
                break;
              }
              case "Home": {
                next = minWidth;
                break;
              }
              case "End": {
                next = maxWidth;
                break;
              }
              default: {
                return;
              }
            }
            event.preventDefault();
            onResize(next);
          }}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) {
              return;
            }
            event.currentTarget.setPointerCapture(event.pointerId);
            setDrag({ start: event.clientX, width: expandedWidth });
          }}
          onPointerMove={(event) => {
            if (
              drag &&
              event.currentTarget.hasPointerCapture(event.pointerId)
            ) {
              const next = expandedWidth + event.clientX - drag.start;
              setDrag({
                start: drag.start,
                width: Math.max(minWidth, Math.min(maxWidth, next)),
              });
            }
          }}
          onPointerUp={() => {
            if (drag) {
              onResize(drag.width);
              setDrag(null);
            }
          }}
          onLostPointerCapture={() => {
            setDrag(null);
          }}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An interactive splitter needs a focusable range and pointer capture.
          role="separator"
          tabIndex={0}
        />
      )}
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
