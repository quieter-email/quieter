"use client";

import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import { useState } from "react";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "../../lib/cn";

export const Slider = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof SliderPrimitive.Root>) => (
  <SliderPrimitive.Root
    className={cn(
      "group flex w-full touch-none items-center gap-3 data-[orientation=vertical]:h-48 data-[orientation=vertical]:w-auto data-[orientation=vertical]:flex-col",
      className
    )}
    {...props}
  />
);

export const SliderValue = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof SliderPrimitive.Value>) => (
  <SliderPrimitive.Value
    className={cn("min-w-10 text-body text-muted-fg", className)}
    {...props}
  />
);

export const SliderControl = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof SliderPrimitive.Control>) => (
  <SliderPrimitive.Control
    className={cn(
      "relative flex-1 data-[orientation=horizontal]:h-5 data-[orientation=vertical]:h-full data-[orientation=vertical]:w-5",
      className
    )}
    {...props}
  />
);

export const SliderTrack = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof SliderPrimitive.Track>) => (
  <SliderPrimitive.Track
    className={cn(
      "relative overflow-hidden rounded-full bg-muted data-[orientation=horizontal]:top-1/2 data-[orientation=horizontal]:h-2 data-[orientation=horizontal]:-translate-y-1/2 data-[orientation=vertical]:mx-auto data-[orientation=vertical]:h-full data-[orientation=vertical]:w-2",
      className
    )}
    {...props}
  />
);

export const SliderIndicator = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof SliderPrimitive.Indicator>) => (
  <SliderPrimitive.Indicator
    className={cn(
      "absolute rounded-full bg-primary data-[orientation=horizontal]:h-full data-[orientation=vertical]:w-full",
      className
    )}
    {...props}
  />
);

export const SliderThumb = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof SliderPrimitive.Thumb>) => (
  <SliderPrimitive.Thumb
    className={cn(
      "block size-4 rounded-full border-2 border-primary bg-primary-fg shadow-sm transition-transform duration-150 ease-out focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50 motion-safe:hover:scale-105",
      className
    )}
    {...props}
  />
);

/** Typed values apply right away, snapped to the step and kept in range. */
export const SliderInput = ({
  className,
  label,
  max,
  min,
  onValueChange,
  step,
  value,
}: {
  className?: string;
  label: string;
  max: number;
  min: number;
  onValueChange: (value: number) => void;
  step: number;
  value: number;
}) => {
  const [draft, setDraft] = useState<string | null>(null);
  const decimals = String(step).split(".")[1]?.length ?? 0;
  return (
    <input
      aria-label={label}
      autoComplete="off"
      className={cn(
        "w-12 bg-transparent text-right text-body-sm text-fg tabular-nums outline-hidden",
        className
      )}
      inputMode="decimal"
      onBlur={() => {
        setDraft(null);
      }}
      onChange={(event) => {
        const text = event.target.value;
        setDraft(text);
        const typed = Number(text.replace(",", "."));
        if (text.trim() !== "" && Number.isFinite(typed)) {
          const snapped = min + Math.round((typed - min) / step) * step;
          onValueChange(
            Math.min(max, Math.max(min, Number(snapped.toFixed(decimals))))
          );
        }
      }}
      onFocus={(event) => {
        event.target.select();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur();
        }
      }}
      value={draft ?? value.toFixed(decimals)}
    />
  );
};

/** One row holds the label, the track and an editable value, for dense tuning panels. */
export const SliderField = ({
  defaultValue,
  label,
  max,
  min,
  onValueChange,
  step,
  value,
}: {
  /** Double-click returns to this value. */
  defaultValue?: number;
  label: string;
  max: number;
  min: number;
  onValueChange: (value: number) => void;
  step: number;
  value: number;
}) => (
  <div className="group relative">
    <SliderPrimitive.Root
      max={max}
      min={min}
      onDoubleClick={() => {
        if (defaultValue !== undefined) {
          onValueChange(defaultValue);
        }
      }}
      onValueChange={(next) => {
        if (typeof next === "number") {
          onValueChange(next);
        }
      }}
      step={step}
      thumbAlignment="edge"
      value={value}
    >
      <SliderPrimitive.Control className="h-8 w-full cursor-ew-resize touch-none overflow-hidden rounded-md bg-section select-none has-focus-visible:ring-1 has-focus-visible:ring-ring">
        <SliderPrimitive.Track className="h-full">
          <SliderPrimitive.Indicator className="bg-fg/10 transition-[width,background-color] duration-150 ease-out group-hover:bg-fg/14 data-dragging:bg-fg/18 data-dragging:transition-none motion-reduce:transition-none" />
          <SliderPrimitive.Thumb
            aria-label={label}
            className="h-4 w-0.5 rounded-full transition-[inset-inline-start,background-color] duration-150 ease-out group-hover:bg-fg/50 data-dragging:bg-fg data-dragging:transition-none motion-reduce:transition-none"
          />
        </SliderPrimitive.Track>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
    <span
      aria-hidden
      className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-body-sm text-muted-fg"
    >
      {label}
    </span>
    <SliderInput
      className="absolute inset-y-0 right-2.5"
      label={`${label} value`}
      max={max}
      min={min}
      onValueChange={onValueChange}
      step={step}
      value={value}
    />
  </div>
);
