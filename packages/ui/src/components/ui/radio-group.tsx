"use client";

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "../../lib/cn";

export const RadioGroup = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof RadioGroupPrimitive>) => (
  <RadioGroupPrimitive className={cn("grid gap-2.5", className)} {...props} />
);

export const Radio = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof RadioPrimitive.Root>) => (
  <RadioPrimitive.Root
    className={cn(
      "flex size-4 shrink-0 items-center justify-center rounded-full border border-transparent bg-detail shadow-xs transition-colors duration-150 ease-out focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden data-checked:border-primary data-checked:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-50",
      className
    )}
    {...props}
  />
);

export const RadioIndicator = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof RadioPrimitive.Indicator>) => (
  <RadioPrimitive.Indicator
    className={cn(
      "size-1.5 rounded-full bg-primary-fg transition-[scale] duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out) data-ending-style:scale-0 data-starting-style:scale-0 motion-reduce:transition-none",
      className
    )}
    {...props}
  />
);
