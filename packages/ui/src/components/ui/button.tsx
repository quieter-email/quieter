"use client";

import { Button as ButtonPrimitive } from "@base-ui/react/button";
import type { ButtonProps as BaseUIButtonProps } from "@base-ui/react/button";
import { Loading03Icon } from "@hugeicons/core-free-icons";
import { createLink } from "@tanstack/react-router";
import type { LinkComponent } from "@tanstack/react-router";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { useState } from "react";
import type { ComponentRef, ReactNode, Ref } from "react";

import { cn } from "../../lib/cn";
import { measurePressScale, pressScaleClassName } from "../../lib/press-scale";
import { Icon } from "./icon";

export const buttonVariants = cva(
  "inline-flex border border-transparent shrink-0 items-center justify-center gap-2 rounded-md text-body font-medium whitespace-nowrap transition-transform duration-100 ease-out select-none focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    compoundVariants: [
      {
        className: "[&_[data-slot=shortcut-hint]]:hidden",
        size: ["graphic", "grip", "icon", "icon-sm", "icon-xs", "text", "xs"],
      },
      {
        auxiliaryPress: false,
        className: pressScaleClassName,
        variant: [
          "card",
          "default",
          "destructive",
          "ghost",
          "outline",
          "result",
          "row-tile",
          "secondary",
        ],
      },
      {
        auxiliaryPress: false,
        className: "active:bg-control-active",
        variant: ["card", "ghost", "option", "outline"],
      },
      {
        auxiliaryPress: false,
        className: "active:text-fg",
        variant: ["ghost", "option"],
      },
      {
        auxiliaryPress: false,
        className: "active:bg-primary-active",
        variant: "default",
      },
      {
        auxiliaryPress: false,
        className: "active:bg-destructive-active",
        variant: "destructive",
      },
      {
        auxiliaryPress: false,
        className: "active:bg-fg/15",
        variant: "row-action",
      },
      {
        auxiliaryPress: false,
        className: "active:bg-control-active",
        variant: "row-tile",
      },
      {
        auxiliaryPress: false,
        className: "active:bg-secondary-control-active",
        variant: "secondary",
      },
      {
        chrome: "toolbar",
        className: "rounded-tray-control",
      },
      {
        chrome: "inset",
        className: "rounded-tray-control border-0 font-normal shadow-none",
      },
      {
        chrome: "inset",
        className: "gap-1.5 px-2 text-body-sm/4 [&_svg]:size-3.5",
        size: "xs",
      },
      {
        chrome: "inset",
        className: "px-3 text-body-sm/4",
        size: "sm",
      },
      {
        className: "aria-pressed:bg-secondary-control-active",
        size: "field",
        variant: "secondary",
      },
      {
        // Content supplies the fill and shape, so state fills would only show
        // as a fringe around its edges.
        className: "hover:bg-transparent active:bg-transparent",
        size: "graphic",
      },
      {
        className: "p-0 text-body-sm",
        size: "text",
        variant: ["link", "subtle-link"],
      },
    ],
    defaultVariants: {
      auxiliaryPress: false,
      chrome: "default",
      size: "default",
      variant: "default",
    },
    variants: {
      auxiliaryPress: { false: null, true: null },
      chrome: {
        default: null,
        inset: null,
        toolbar: null,
      },
      focusRing: {
        inset: "focus-inset focus-visible:ring-inset",
      },
      fullWidth: {
        true: "group relative w-full gap-3",
      },
      size: {
        auto: "h-auto justify-start px-3 py-2 text-left text-body-sm whitespace-normal [&_svg]:size-4",
        default: "h-8 px-3 text-body-sm [&_svg]:size-4",
        field: "h-10 px-3 text-body-sm [&_svg]:size-4",
        // The focus outline follows the content's corners.
        graphic:
          "h-auto rounded-lg border-0 p-0 font-normal hover:brightness-95 has-[>.rounded-sm]:rounded-sm dark:hover:brightness-115",
        grip: "size-6 p-0 [&_svg]:size-3",
        icon: "size-8 p-0 [&_svg]:size-4",
        "icon-sm": "size-7 p-0 [&_svg]:size-3.5",
        "icon-xs": "size-6 p-0 [&_svg]:size-3.5",
        sm: "h-7 px-2.5 text-body-sm [&_svg]:size-3.5",
        text: "h-auto min-h-6 px-1.5 py-0.5 text-caption font-normal",
        xs: "h-6 gap-1.5 px-2 text-caption [&_svg]:size-3",
      },
      variant: {
        // Large selectable card, e.g. the mailbox-type options.
        card: "group h-auto min-h-32 w-full flex-col items-start justify-start rounded-section border-fg/5 bg-section p-4 text-left text-fg whitespace-normal hover:bg-control-hover",
        default: "bg-primary text-primary-fg shadow-sm hover:bg-primary-hover",
        destructive:
          "bg-destructive text-destructive-fg shadow-sm hover:bg-destructive-hover",
        ghost:
          "bg-transparent text-muted-fg hover:bg-muted hover:text-fg aria-[current=page]:bg-selection aria-[current=page]:text-fg aria-[current=true]:bg-selection aria-[current=true]:text-fg",
        // Text that opens a small bordered input or inline textarea in place.
        // It shares that editor's border and padding, so the text keeps its
        // position when the editor replaces it.
        "inline-edit":
          "h-auto min-h-7 min-w-0 shrink justify-start border bg-transparent px-2 py-1 text-left text-body-sm font-normal text-fg focus-visible:ring-ring/50 focus-inset focus-visible:ring-inset active:scale-100 disabled:opacity-100",
        link: "rounded-sm border-0 bg-transparent text-left text-fg underline decoration-border-strong underline-offset-2 transition-colors duration-(--app-motion-duration-feedback) hover:decoration-current",
        // Segmented option, e.g. the rule-builder choices. The selected look
        // follows aria-pressed so callers only pass the state.
        option:
          "bg-transparent text-muted-fg hover:bg-muted hover:text-fg active:scale-100 aria-pressed:bg-selection aria-pressed:text-fg aria-pressed:shadow-sm",
        outline: "border-fg/15 bg-transparent text-fg hover:bg-control-hover",
        // Full-width result row, e.g. settings search. The active look
        // follows data-active so callers only pass the state.
        result:
          "h-auto w-full justify-start bg-transparent py-4 text-left font-normal whitespace-normal text-muted-fg hover:bg-muted hover:text-fg data-[active=true]:bg-accent",
        // Action chip revealed on a mail row. It shares the xs Pill box so it
        // lines up with the row's metadata and label pills; translucent fills
        // keep contrast on hovered, active and selected row surfaces.
        "row-action":
          "h-auto min-h-6 gap-1 rounded-sm border-0 bg-fg/8 px-2 py-1 text-micro/none text-fg hover:bg-fg/12 [&_svg]:size-3",
        // Always-visible captioned tile at a touch mail row's trailing edge.
        "row-tile":
          "size-13 flex-col gap-0.5 rounded-xl border-0 bg-detail p-0 text-micro/3.25 text-fg hover:bg-control-hover [&_svg]:size-4.5",
        // Quiet secondary action, e.g. the stop-response button.
        secondary:
          "bg-secondary-control text-secondary-fg shadow-sm hover:bg-secondary-control-hover aria-expanded:bg-secondary-control-active",
        "subtle-link":
          "rounded-sm border-0 bg-transparent text-left text-fg underline-offset-2 hover:underline",
      },
    },
  }
);

// Merged variant classes keyed by variant tuple, so plain buttons skip
// tailwind-merge on every render.
const buttonClassNameCache = new Map<string, string>();

export const buttonFooterClassName =
  "min-w-20 px-3.5 font-medium [&_svg]:size-3.5";

export type ButtonProps = BaseUIButtonProps &
  Omit<VariantProps<typeof buttonVariants>, "auxiliaryPress"> & {
    pending?: boolean;
    pendingLabel?: ReactNode;
    ref?: Ref<ComponentRef<typeof ButtonPrimitive>>;
  };

export const Button = ({
  chrome = "default",
  className,
  focusRing,
  fullWidth = false,
  onKeyDown,
  onPointerDown,
  pending = false,
  pendingLabel,
  ref,
  size = "default",
  type = "button",
  variant = "default",
  ...props
}: ButtonProps) => {
  const [isAuxiliaryPress, setIsAuxiliaryPress] = useState(false);
  const variantKey = `${isAuxiliaryPress}|${chrome}|${focusRing}|${fullWidth}|${size}|${variant}`;
  const cachedClassName = buttonClassNameCache.get(variantKey);
  const baseClassName =
    cachedClassName ??
    cn(
      buttonVariants({
        auxiliaryPress: isAuxiliaryPress,
        chrome,
        focusRing,
        fullWidth,
        size,
        variant,
      })
    );
  if (cachedClassName === undefined) {
    buttonClassNameCache.set(variantKey, baseClassName);
  }
  let resolvedClassName: ButtonProps["className"] = baseClassName;
  if (typeof className === "function") {
    resolvedClassName = (state) => cn(baseClassName, className(state));
  } else if (className !== undefined) {
    resolvedClassName = cn(baseClassName, className);
  }
  const content = pending ? (
    <span className="inline-grid place-items-center">
      <span
        aria-hidden
        className="invisible col-start-1 row-start-1 inline-flex items-center gap-2"
      >
        {props.children}
      </span>
      <span className="col-start-1 row-start-1 inline-flex items-center gap-2">
        <Icon aria-hidden animation="spin" icon={Loading03Icon} />
        {pendingLabel}
      </span>
      {pendingLabel === undefined ? (
        <span className="sr-only">{props.children}</span>
      ) : null}
    </span>
  ) : (
    props.children
  );

  return (
    <ButtonPrimitive
      {...props}
      aria-busy={pending || undefined}
      className={resolvedClassName}
      disabled={pending || props.disabled}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          setIsAuxiliaryPress(false);
          measurePressScale(event.currentTarget);
        }
        onKeyDown?.(event);
      }}
      onPointerDown={(event) => {
        setIsAuxiliaryPress(event.button !== 0);
        if (event.button === 0) {
          measurePressScale(event.currentTarget);
        }
        onPointerDown?.(event);
      }}
      ref={ref}
      type={type}
    >
      {content}
    </ButtonPrimitive>
  );
};

const LinkButtonComponent = createLink(Button);

export const LinkButton: LinkComponent<typeof Button> = (props) => {
  const linkProps = {
    ...props,
    className: cn("cursor-pointer", props.className),
    preload: props.preload ?? "viewport",
  };

  return <LinkButtonComponent {...linkProps} />;
};
