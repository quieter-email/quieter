"use client";

import type { ComponentPropsWithoutRef } from "react";
import { Drawer as DrawerPrimitive } from "vaul";

import { cn } from "../../lib/cn";
import { buttonFooterClassName, buttonVariants } from "./button";
import type { ButtonProps } from "./button";
import { DialogBody } from "./dialog";
import {
  overlayDescriptionClassName,
  overlayScrimClassName,
  overlaySurfaceClassName,
  overlayTitleClassName,
  overlayTriggerClassName,
} from "./overlay-chrome";

export {
  DialogFooter as DrawerFooter,
  DialogHeader as DrawerHeader,
} from "./dialog";

export const Drawer = DrawerPrimitive.Root;

export const DrawerTrigger = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DrawerPrimitive.Trigger>) => (
  <DrawerPrimitive.Trigger
    className={cn(className, overlayTriggerClassName)}
    {...props}
  />
);

// Vaul injects unlayered slide keyframes, so the reduced-motion fade needs
// `!` to win the cascade. It only replaces animations Vaul chose to run.
export const DrawerContent = ({
  children,
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DrawerPrimitive.Content>) => (
  <DrawerPrimitive.Portal>
    <DrawerPrimitive.Overlay className={overlayScrimClassName} />
    <DrawerPrimitive.Content
      className={cn(
        overlaySurfaceClassName,
        "fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[calc(100dvh-3rem)] w-full max-w-xl flex-col rounded-t-panel pb-[env(safe-area-inset-bottom)] outline-hidden motion-reduce:data-[vaul-animate=true]:[animation-duration:150ms]! motion-reduce:data-[vaul-animate=true]:data-[state=closed]:[animation-name:fadeOut]! motion-reduce:data-[vaul-animate=true]:data-[state=open]:[animation-name:fadeIn]!",
        className
      )}
      {...props}
    >
      <div
        aria-hidden
        className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-fg/20"
        data-slot="drawer-handle"
      />
      {children}
    </DrawerPrimitive.Content>
  </DrawerPrimitive.Portal>
);

export const DrawerBody = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DialogBody>) => (
  <DialogBody
    className={cn(
      "min-h-0 flex-1 overflow-y-auto overscroll-contain",
      className
    )}
    {...props}
  />
);

export const DrawerTitle = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DrawerPrimitive.Title>) => (
  <DrawerPrimitive.Title
    className={cn(overlayTitleClassName, className)}
    {...props}
  />
);

export const DrawerDescription = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DrawerPrimitive.Description>) => (
  <DrawerPrimitive.Description
    className={cn(overlayDescriptionClassName, className)}
    {...props}
  />
);

export const DrawerCloseButton = ({
  className,
  variant = "secondary",
  ...props
}: ComponentPropsWithoutRef<typeof DrawerPrimitive.Close> & {
  variant?: Exclude<ButtonProps["variant"], "card" | "option" | "result">;
}) => (
  <DrawerPrimitive.Close
    className={cn(
      buttonVariants({ variant }),
      buttonFooterClassName,
      className
    )}
    {...props}
  />
);
