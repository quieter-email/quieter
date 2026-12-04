"use client";

import { Toggle as TogglePrimitive } from "@base-ui/react/toggle";
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { domMax, LazyMotion, m } from "motion/react";
import { createContext, use, useId } from "react";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "../../lib/cn";
import { SelectionIndicator } from "./selection-indicator";

const ToggleSelectionContext = createContext<string | undefined>(undefined);

const toggleGroupVariants = cva(
  "inline-flex items-center gap-1 rounded-lg border border-border bg-bg shadow-sm",
  {
    defaultVariants: { size: "default", variant: "default" },
    variants: {
      size: { compact: "p-0.5", default: "p-1", flush: "p-0" },
      variant: {
        default: "",
        plain: "border-0 bg-transparent shadow-none",
        subtle: "border-0 bg-section shadow-none",
      },
    },
  }
);

const toggleVariants = cva(
  "relative isolate inline-flex shrink-0 items-center justify-center gap-2 rounded-md bg-transparent font-medium whitespace-nowrap text-muted-fg select-none hover:text-fg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden active:text-fg disabled:pointer-events-none disabled:opacity-50 data-pressed:text-fg [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    defaultVariants: { size: "default" },
    variants: {
      size: {
        compact: "h-6 px-2.5 text-caption",
        default: "h-8 px-3.5 text-body-sm",
        sm: "h-7 px-2.5 text-body-sm",
      },
    },
  }
);

export const ToggleGroup = ({
  className,
  multiple = false,
  size = "default",
  variant = "default",
  ...props
}: ComponentPropsWithoutRef<typeof ToggleGroupPrimitive> &
  VariantProps<typeof toggleGroupVariants>) => {
  const id = useId();
  return (
    <ToggleSelectionContext value={multiple ? undefined : id}>
      <LazyMotion features={domMax}>
        <ToggleGroupPrimitive
          className={cn(toggleGroupVariants({ size, variant }), className)}
          render={multiple ? undefined : <m.div layout layoutRoot />}
          {...props}
          multiple={multiple}
        />
      </LazyMotion>
    </ToggleSelectionContext>
  );
};

export const Toggle = ({
  className,
  size = "default",
  ...props
}: ComponentPropsWithoutRef<typeof TogglePrimitive> &
  VariantProps<typeof toggleVariants>) => {
  const selectionId = use(ToggleSelectionContext);
  return (
    <TogglePrimitive
      className={cn(toggleVariants({ size }), className)}
      {...props}
      render={(toggleProps, state) => (
        <button {...toggleProps} type="button">
          {state.pressed && <SelectionIndicator layoutId={selectionId} />}
          {toggleProps.children}
        </button>
      )}
    />
  );
};
