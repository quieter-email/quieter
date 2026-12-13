"use client";

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { domMax, LayoutGroup, LazyMotion, m } from "motion/react";
import { useId } from "react";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "../../lib/cn";
import { SelectionIndicator } from "./selection-indicator";

export const Tabs = TabsPrimitive.Root;

export const TabsList = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof TabsPrimitive.List>) => {
  const id = useId();
  return (
    <LazyMotion features={domMax}>
      <LayoutGroup id={id}>
        <TabsPrimitive.List
          className={cn("inline-flex items-center gap-1", className)}
          // Keep the highlight anchored to the list when the panel moves.
          render={<m.div layout layoutRoot />}
          {...props}
        />
      </LayoutGroup>
    </LazyMotion>
  );
};

export const TabsTab = ({
  className,
  variant = "default",
  ...props
}: ComponentPropsWithoutRef<typeof TabsPrimitive.Tab> & {
  variant?: "default" | "compact" | "plain";
}) => (
  <TabsPrimitive.Tab
    className={cn(
      "relative isolate inline-flex min-w-0 items-center justify-center gap-2 font-normal text-muted-fg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden data-active:font-medium data-active:text-fg data-disabled:pointer-events-none data-disabled:opacity-50",
      {
        "min-h-7 rounded-sm px-1.5 text-caption hover:text-fg":
          variant === "plain",
        "min-h-7 rounded-sm px-2.5 text-caption": variant === "compact",
        "min-h-8 rounded-md px-3 text-body-sm": variant === "default",
      },
      className
    )}
    {...props}
    render={(tabProps, state) => (
      <button {...tabProps} type="button">
        {state.active && variant !== "plain" && (
          <SelectionIndicator layoutId="selection" />
        )}
        {tabProps.children}
      </button>
    )}
  />
);

export const TabsPanel = ({
  className,
  variant = "default",
  ...props
}: ComponentPropsWithoutRef<typeof TabsPrimitive.Panel> & {
  variant?: "crossfade" | "default";
}) => (
  <TabsPrimitive.Panel
    className={cn(
      "mt-4",
      {
        "col-start-1 row-start-1 min-h-0 min-w-0 transition-opacity duration-(--app-motion-duration-enter) ease-(--app-motion-ease-out) motion-safe:data-ending-style:opacity-0 motion-safe:data-starting-style:opacity-0":
          variant === "crossfade",
      },
      className
    )}
    {...props}
  />
);
