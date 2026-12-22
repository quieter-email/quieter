"use client";

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "../../lib/cn";
import { CheckIcon, MinusIcon } from "./icons";

export const Checkbox = ({
  className,
  variant = "default",
  ...props
}: ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root> & {
  variant?: "default" | "completion";
}) => (
  <CheckboxPrimitive.Root
    className={cn(
      "flex shrink-0 items-center justify-center border text-primary-fg transition-colors duration-150 ease-out focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden data-disabled:cursor-not-allowed data-disabled:opacity-50 [&[data-checked]:not([data-indeterminate])]:border-primary [&[data-checked]:not([data-indeterminate])]:bg-primary",
      {
        "relative size-3.5 rounded-full border-muted-fg/75 before:absolute before:-inset-1.5 hover:border-fg":
          variant === "completion",
        "size-4 rounded-xs border-border-strong/70 hover:border-fg/60":
          variant === "default",
      },
      className
    )}
    {...props}
  />
);

export const CheckboxIndicator = ({
  children,
  className,
  ...props
}: ComponentPropsWithoutRef<typeof CheckboxPrimitive.Indicator>) => (
  <CheckboxPrimitive.Indicator
    className={cn(
      "group flex items-center justify-center text-primary-fg data-indeterminate:text-fg",
      className
    )}
    {...props}
  >
    {children ?? (
      <>
        <CheckIcon className="size-3.5 group-data-indeterminate:hidden" />
        <MinusIcon className="hidden size-3.5 group-data-indeterminate:block" />
      </>
    )}
  </CheckboxPrimitive.Indicator>
);
