"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "../../lib/cn";
import { buttonVariants } from "./button";
import { overlaySurfaceClassName } from "./overlay-chrome";

export const FullPageDialog = DialogPrimitive.Root;
export const FullPageDialogContent = ({
  children,
  className,
  container,
  ...props
}: ComponentPropsWithoutRef<typeof DialogPrimitive.Popup> & {
  container?: ComponentPropsWithoutRef<
    typeof DialogPrimitive.Portal
  >["container"];
}) => (
  <DialogPrimitive.Portal container={container}>
    {!container && (
      <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs transition-opacity duration-200 ease-(--app-motion-ease-out) data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:opacity-0" />
    )}
    <DialogPrimitive.Popup
      className={cn(
        container
          ? "absolute inset-0 bg-panel [background-image:var(--panel-gradient)]"
          : cn(
              overlaySurfaceClassName,
              "fixed inset-2 rounded-panel sm:inset-4 lg:inset-6"
            ),
        "z-50 flex flex-col overflow-hidden transition-[opacity,scale] duration-200 ease-(--app-motion-ease-out) will-change-[opacity,scale] data-ending-style:scale-[0.99] data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:scale-[0.99] data-starting-style:opacity-0 motion-reduce:transition-opacity motion-reduce:data-ending-style:scale-100 motion-reduce:data-starting-style:scale-100",
        className
      )}
      {...props}
    >
      {children}
    </DialogPrimitive.Popup>
  </DialogPrimitive.Portal>
);

export const FullPageDialogHeader = ({
  className,
  ...props
}: ComponentPropsWithoutRef<"header">) => (
  <header
    className={cn(
      "m-2 flex shrink-0 items-center gap-3 rounded-section bg-section p-3.5 surface-edge",
      className
    )}
    {...props}
  />
);

export const FullPageDialogBody = ({
  className,
  ...props
}: ComponentPropsWithoutRef<"div">) => (
  <div className={cn("min-h-0 flex-1 overflow-y-auto", className)} {...props} />
);

export const FullPageDialogTitle = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DialogPrimitive.Title>) => (
  <DialogPrimitive.Title
    className={cn("text-body-lg font-medium", className)}
    {...props}
  />
);

export const FullPageDialogClose = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DialogPrimitive.Close>) => (
  <DialogPrimitive.Close
    className={cn(
      buttonVariants({ chrome: "toolbar", size: "icon", variant: "ghost" }),
      className
    )}
    {...props}
  />
);
