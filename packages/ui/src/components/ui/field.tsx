"use client";

import { Field as FieldPrimitive } from "@base-ui/react/field";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { use } from "react";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "../../lib/cn";
import { ComposerLayoutContext } from "./composer-layout";
import {
  ghostInputClassName,
  inputControlClassName,
  inputControlSizeVariants,
} from "./input-chrome";
import { entranceMotionVariants } from "./motion";

const fieldControlVariants = cva(inputControlClassName, {
  compoundVariants: [
    { chrome: "ghost", className: "px-2.5" },
    {
      chrome: "composer",
      className:
        "h-10 rounded-xl border border-transparent bg-detail px-3 text-body-sm read-only:bg-detail focus-visible:bg-control-hover focus-visible:ring-0",
      inComposer: false,
    },
    {
      chrome: "composer",
      className:
        "focus-inset -ms-1.5 h-8 rounded-sm bg-transparent px-1.5 text-body font-medium aria-invalid:ring-1 aria-invalid:ring-destructive",
      inComposer: true,
    },
    { chrome: "composer-token", className: "h-7 w-auto text-body-sm" },
    { chrome: "composer-token", className: "px-1", inComposer: false },
    { chrome: "composer-token", className: "px-0", inComposer: true },
  ],
  defaultVariants: {
    chrome: "default",
    size: "default",
  },
  variants: {
    chrome: {
      composer:
        "min-w-0 flex-1 text-ellipsis shadow-none focus-visible:outline-none",
      "composer-token":
        "min-w-20 flex-1 bg-transparent shadow-none focus-visible:ring-0 aria-invalid:focus-visible:ring-0",
      default:
        "rounded-md border border-border bg-input shadow-sm read-only:cursor-default read-only:bg-input dark:border-transparent",
      ghost: ghostInputClassName,
    },
    inComposer: { false: null, true: null },
    size: inputControlSizeVariants,
  },
});

export const Field = ({
  className,
  reveal = false,
  ...props
}: ComponentPropsWithoutRef<typeof FieldPrimitive.Root> & {
  reveal?: boolean;
}) => (
  <FieldPrimitive.Root
    className={cn(
      "grid w-full gap-1.5",
      { [entranceMotionVariants()]: reveal },
      className
    )}
    {...props}
  />
);

export const FieldLabel = ({
  className,
  size = "default",
  ...props
}: ComponentPropsWithoutRef<typeof FieldPrimitive.Label> & {
  size?: "default" | "caption";
}) => (
  <FieldPrimitive.Label
    className={cn(
      {
        "text-body font-medium text-fg": size === "default",
        "text-caption font-normal text-muted-fg": size === "caption",
      },
      className
    )}
    {...props}
  />
);

export const FieldDescription = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof FieldPrimitive.Description>) => (
  <FieldPrimitive.Description
    className={cn("text-body text-muted-fg", className)}
    {...props}
  />
);

export const FieldError = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof FieldPrimitive.Error>) => (
  <FieldPrimitive.Error
    className={cn("text-body text-destructive", className)}
    {...props}
  />
);

export const FieldControl = ({
  chrome,
  className,
  size,
  ...props
}: Omit<ComponentPropsWithoutRef<typeof FieldPrimitive.Control>, "size"> &
  Omit<VariantProps<typeof fieldControlVariants>, "inComposer">) => (
  <FieldPrimitive.Control
    className={cn(
      fieldControlVariants({
        chrome,
        inComposer: use(ComposerLayoutContext) !== null,
        size,
      }),
      className
    )}
    {...props}
  />
);
