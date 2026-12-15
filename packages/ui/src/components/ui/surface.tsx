"use client";

import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "../../lib/cn";
import { popupSurfaceClassName } from "./popup-surface";

export const surfaceVariants = cva("", {
  compoundVariants: [
    {
      chrome: ["default", "inset"],
      className: "surface-edge",
      variant: ["section", "detail"],
    },
    {
      chrome: "bubble",
      className: "rounded-2xl",
    },
    // Consecutive end-aligned bubbles tighten the corners where they meet.
    { bubbleStack: "first", chrome: "bubble", className: "rounded-br-sm" },
    { bubbleStack: "middle", chrome: "bubble", className: "rounded-r-sm" },
    { bubbleStack: "last", chrome: "bubble", className: "rounded-tr-sm" },
    {
      chrome: "inset",
      className: "rounded-[calc(var(--radius-section)_-_var(--spacing)*0.5)]",
    },
    // Keeps floating tray controls concentric with its corners.
    { className: "p-1 tray-controls", variant: "floating" },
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
      default: null,
      inset: null,
    },
    padding: {
      compact: "p-2",
      default: "p-4",
      none: "p-0",
      snug: "p-3",
    },
    variant: {
      detail: "rounded-md bg-detail on-control-fill",
      // Control tray that floats over scrolling content, e.g. the mail
      // selection actions. It shares the popup fill so it reads above the list.
      floating: `${popupSurfaceClassName} flex min-w-0 items-center gap-1 rounded-section on-surface-fill`,
      section: "rounded-section bg-section on-surface-fill",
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
