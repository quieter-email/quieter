"use client";

import { Progress as ProgressPrimitive } from "@base-ui/react/progress";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "../../lib/cn";

export const Progress = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof ProgressPrimitive.Root>) => (
  <ProgressPrimitive.Root
    className={cn("grid w-full gap-2", className)}
    {...props}
  />
);

export const ProgressTrack = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof ProgressPrimitive.Track>) => (
  <ProgressPrimitive.Track
    className={cn(
      "relative h-2.5 overflow-hidden rounded-full bg-progress-track",
      className
    )}
    {...props}
  />
);

export const ProgressIndicator = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof ProgressPrimitive.Indicator>) => (
  <ProgressPrimitive.Indicator
    className={cn(
      "h-full rounded-full bg-primary transition-[width] duration-200 ease-out",
      className
    )}
    {...props}
  />
);

// Compact progress for flow headers, e.g. onboarding and mailbox setup.
export const FlowProgress = ({
  animated = true,
  label,
  max,
  value,
}: {
  /** Turn off when a revisited step should appear without movement. */
  animated?: boolean;
  label: string;
  max: number;
  value: number;
}) => (
  <Progress aria-label={label} className="w-16 gap-0" max={max} value={value}>
    <ProgressTrack className="h-1 bg-control-hover">
      <ProgressIndicator
        className={cn("bg-fg", { "transition-none": !animated })}
      />
    </ProgressTrack>
  </Progress>
);
