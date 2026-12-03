"use client";

import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "../../lib/cn";
import { popupSurfaceClassName } from "./popup-surface";

export const surfaceVariants = cva("", {
  compoundVariants: [
    { chrome: "compact", className: "rounded-lg" },
    {
      chrome: "bubble",
      className: "rounded-section",
    },
    // Consecutive end-aligned bubbles tighten the corners where they meet.
    { bubbleStack: "first", chrome: "bubble", className: "rounded-br-sm" },
    { bubbleStack: "middle", chrome: "bubble", className: "rounded-r-sm" },
    { bubbleStack: "last", chrome: "bubble", className: "rounded-tr-sm" },
    {
      chrome: "inset",
      className: "rounded-[calc(var(--radius-section)_-_var(--spacing)*0.5)]",
    },
    {
      className:
        "[--tray-control-radius:max(0px,var(--radius-section)_-_1px_-_var(--spacing))]",
      padding: "tray",
      variant: "floating",
    },
  ],
  defaultVariants: {
    bubbleStack: "single",
    chrome: "default",
    padding: "default",
    variant: "section",
  },
  variants: {
    bubbleStack: {
      first: null,
      last: null,
      middle: null,
      single: null,
    },
    chrome: {
      bubble: null,
      compact: null,
      default: null,
      inset: null,
    },
    padding: {
      comfortable: "p-6",
      compact: "p-2",
      default: "p-4",
      dense: "p-2",
      none: "p-0",
      snug: "p-3",
      // Keeps floating tray controls concentric with its corners.
      tray: "p-1",
    },
    variant: {
      detail: "rounded-md bg-detail",
      // Control tray that floats over scrolling content, e.g. the mail
      // selection actions. It shares the popup fill so it reads above the list.
      floating: `${popupSurfaceClassName} flex min-w-0 items-center gap-1 rounded-section`,
      panel: "rounded-panel bg-panel",
      section: "rounded-section bg-section",
      selection: "rounded-md bg-selection",
    },
  },
});

export const Surface = ({
  bubbleStack,
  className,
  chrome,
  padding,
  variant,
  ...props
}: ComponentPropsWithoutRef<"div"> & VariantProps<typeof surfaceVariants>) => (
  <div
    className={cn(
      surfaceVariants({ bubbleStack, chrome, padding, variant }),
      className
    )}
    {...props}
  />
);
