"use client";

import { Accordion as AccordionPrimitive } from "@base-ui/react/accordion";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { cn } from "../../lib/cn";
import { measurePressScale, pressScaleClassName } from "../../lib/press-scale";
import { ChevronDownIcon } from "./icons";

export const Accordion = AccordionPrimitive.Root;

export const AccordionItem = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof AccordionPrimitive.Item>) => (
  <AccordionPrimitive.Item
    className={cn(
      "rounded-section border border-transparent bg-card text-card-fg",
      className
    )}
    {...props}
  />
);

export const AccordionHeader = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof AccordionPrimitive.Header>) => (
  <AccordionPrimitive.Header className={cn("contents", className)} {...props} />
);

export const AccordionTrigger = ({
  children,
  className,
  indicator,
  onKeyDown,
  onPointerDown,
  ...props
}: ComponentPropsWithoutRef<typeof AccordionPrimitive.Trigger> & {
  indicator?: ReactNode;
}) => (
  <AccordionPrimitive.Trigger
    className={cn(
      "group/accordion-trigger flex w-full items-center justify-between gap-3 rounded-section px-4 py-3 text-left text-body font-medium text-fg transition-transform duration-100 ease-out hover:bg-muted focus-visible:bg-muted focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden motion-reduce:transition-none",
      pressScaleClassName,
      className
    )}
    onKeyDown={(event) => {
      if (event.key === "Enter" || event.key === " ") {
        measurePressScale(event.currentTarget);
      }
      onKeyDown?.(event);
    }}
    onPointerDown={(event) => {
      if (event.button === 0) {
        measurePressScale(event.currentTarget);
      }
      onPointerDown?.(event);
    }}
    {...props}
  >
    <span className="min-w-0 flex-1">{children}</span>
    <span className="shrink-0 text-muted-fg">
      {indicator ?? (
        <ChevronDownIcon className="size-4 transition-transform duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out) group-data-panel-open/accordion-trigger:rotate-180 motion-reduce:transition-none" />
      )}
    </span>
  </AccordionPrimitive.Trigger>
);

export const AccordionPanel = ({
  children,
  className,
  ...props
}: ComponentPropsWithoutRef<typeof AccordionPrimitive.Panel>) => (
  <AccordionPrimitive.Panel
    className={cn(
      "h-(--accordion-panel-height) overflow-hidden text-body text-muted-fg transition-[height,opacity] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none",
      className
    )}
    {...props}
  >
    <div className="border-t border-transparent px-4 py-3">{children}</div>
  </AccordionPrimitive.Panel>
);
