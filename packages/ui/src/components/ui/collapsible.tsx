"use client";

import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "../../lib/cn";
import { buttonVariants } from "./button";
import { Icon } from "./icon";
import { overlayTriggerClassName } from "./overlay-chrome";
import { settingsSurfaceVariants } from "./settings-layout";

export const Collapsible = CollapsiblePrimitive.Root;

export const CollapsibleTrigger = ({
  children,
  className,
  variant = "default",
  ...props
}: ComponentPropsWithoutRef<typeof CollapsiblePrimitive.Trigger> & {
  variant?: "default" | "text" | "navigation" | "settings";
}) => {
  if (variant === "settings") {
    return (
      <CollapsiblePrimitive.Trigger
        className={cn(
          settingsSurfaceVariants({ variant: "insetRow" }),
          "group/settings focus-inset text-left active:scale-100",
          className
        )}
        {...props}
      >
        {children}
        <Icon
          aria-hidden
          className="transition-transform duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) group-data-panel-open/settings:rotate-180 motion-reduce:transition-none"
          icon={ArrowDown01Icon}
          size={14}
          tone="muted"
        />
      </CollapsiblePrimitive.Trigger>
    );
  }
  return (
    <CollapsiblePrimitive.Trigger
      className={cn(
        variant === "default"
          ? overlayTriggerClassName
          : [
              buttonVariants({ size: "text", variant: "link" }),
              "group/text-disclosure justify-start text-disclosure-fg no-underline hover:text-fg",
              variant === "navigation" &&
                "gap-1 text-caption font-medium text-muted-fg",
            ],
        className
      )}
      {...props}
    >
      {variant === "default" ? (
        children
      ) : (
        <>
          {children}
          <Icon
            className="group-data-panel-open/text-disclosure:rotate-180"
            icon={ArrowDown01Icon}
            size={12}
          />
        </>
      )}
    </CollapsiblePrimitive.Trigger>
  );
};

export const CollapsiblePanel = ({
  children,
  className,
  variant = "default",
  ...props
}: ComponentPropsWithoutRef<typeof CollapsiblePrimitive.Panel> & {
  variant?: "default" | "transcript";
}) => (
  <CollapsiblePrimitive.Panel
    className={cn(
      "h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none",
      "data-starting-style:h-0 data-starting-style:opacity-0",
      "data-ending-style:h-0 data-ending-style:opacity-0",
      className
    )}
    keepMounted
    {...props}
  >
    {variant === "transcript" ? (
      <div className="ms-2 mt-2 border-s border-border py-1 ps-4">
        {children}
      </div>
    ) : (
      children
    )}
  </CollapsiblePrimitive.Panel>
);
