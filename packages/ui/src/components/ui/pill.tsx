"use client";

import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import type { ComponentPropsWithoutRef, CSSProperties, Ref } from "react";

import { cn } from "../../lib/cn";

export const pillVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1 font-medium whitespace-nowrap",
  {
    // Compound classes follow every variant, so tailwind-merge lets them drop
    // the tone's fill. `outline` tints an inset ring from the text color and
    // keeps the soft size; `none` leaves only the colored text.
    compoundVariants: [
      {
        chrome: "dot",
        className:
          "gap-1.5 bg-transparent px-1.5 py-1 font-normal text-muted-fg before:size-1.5 before:shrink-0 before:rounded-full before:bg-(--selected-color) @3xl:px-1.5 dark:bg-transparent",
      },
      { chrome: "none", className: "bg-transparent dark:bg-transparent" },
      {
        chrome: "outline",
        className:
          "bg-transparent ring-1 ring-current/30 ring-inset dark:bg-transparent",
      },
    ],
    defaultVariants: {
      chrome: "soft",
      shape: "square",
      size: "sm",
      tone: "gray",
    },
    variants: {
      chrome: {
        dot: "",
        none: "",
        outline: "",
        soft: "",
        "soft-dot": "before:size-1.5 before:rounded-full before:bg-current",
      },
      shape: {
        round: "rounded-full",
        square: "rounded-sm",
      },
      // Padding, not a fixed height: the label should sit in the pill rather
      // than fill it, and the box grows from the type instead of cropping it.
      // The leading rides on the size token because tailwind-merge drops a
      // standalone `leading-*` that a font size later in the merge overrides.
      size: {
        adaptive:
          "px-2 py-1 text-micro/none @3xl:px-2.5 @3xl:text-caption/none",
        sm: "px-2.5 py-1.5 text-micro/none",
        xs: "px-2 py-1 text-micro/none",
      },
      tone: {
        blue: "bg-q-blue/65 text-q-blue-fg dark:bg-q-blue/15",
        cyan: "bg-q-cyan/65 text-q-cyan-fg dark:bg-q-cyan/15",
        destructive: "bg-destructive/10 text-destructive",
        gray: "bg-q-gray/65 text-q-gray-fg dark:bg-q-gray/15",
        green: "bg-q-green/65 text-q-green-fg dark:bg-q-green/15",
        neutral: "bg-muted text-muted-fg",
        orange: "bg-q-orange/65 text-q-orange-fg dark:bg-q-orange/15",
        pink: "bg-q-pink/65 text-q-pink-fg dark:bg-q-pink/15",
        purple: "bg-q-purple/65 text-q-purple-fg dark:bg-q-purple/15",
        red: "bg-q-red/65 text-q-red-fg dark:bg-q-red/15",
        success: "bg-success/15 text-success",
        yellow: "bg-q-yellow/65 text-q-yellow-fg dark:bg-q-yellow/15",
      },
    },
  }
);

const customColorClassName = {
  dot: "",
  none: "text-fg",
  outline: "q-custom-color-outline",
  soft: "q-custom-color-surface text-fg",
  "soft-dot": "q-custom-color-surface text-fg",
} as const;

export type PillTone = NonNullable<VariantProps<typeof pillVariants>["tone"]>;
export type PillChrome = NonNullable<
  VariantProps<typeof pillVariants>["chrome"]
>;

type PillProps = ComponentPropsWithoutRef<"span"> &
  VariantProps<typeof pillVariants> & { customColor?: string };

const pillDotColor = (tone: PillTone | null) => {
  if (tone === "success" || tone === "destructive") {
    return `var(--${tone})`;
  }
  return `var(--q-${tone && tone !== "neutral" ? tone : "gray"})`;
};

export const Pill = ({
  chrome = "soft",
  className,
  customColor,
  shape = "square",
  size = "sm",
  tone = "gray",
  style,
  ...props
}: PillProps) => {
  const pillStyle: CSSProperties & { "--selected-color": string | undefined } =
    {
      "--selected-color":
        customColor ?? (chrome === "dot" ? pillDotColor(tone) : undefined),
      ...style,
    };
  return (
    <span
      className={cn(
        pillVariants({ chrome, shape, size, tone }),
        customColor ? customColorClassName[chrome ?? "soft"] : undefined,
        className
      )}
      style={pillStyle}
      {...props}
    />
  );
};

/**
 * A pill that opens or edits what it shows, e.g. a conversation label. The
 * hover tint layers over the tone fill, so custom label colors keep their hue.
 */
export const PillButton = ({
  chrome = "soft",
  className,
  customColor,
  ref,
  shape = "square",
  size = "sm",
  tone = "gray",
  style,
  ...props
}: Omit<ComponentPropsWithoutRef<"button">, "type"> &
  VariantProps<typeof pillVariants> & {
    customColor?: string;
    ref?: Ref<HTMLButtonElement>;
  }) => {
  const pillStyle: CSSProperties & { "--selected-color": string | undefined } =
    {
      "--selected-color":
        customColor ?? (chrome === "dot" ? pillDotColor(tone) : undefined),
      ...style,
    };
  return (
    <button
      className={cn(
        pillVariants({ chrome, shape, size, tone }),
        "min-h-6 min-w-6 cursor-default bg-linear-to-r from-fg/0 to-fg/0 transition-transform duration-100 ease-(--app-motion-ease-out) select-none hover:from-fg/8 hover:to-fg/8 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden active:scale-[0.97] aria-expanded:from-fg/8 aria-expanded:to-fg/8 motion-reduce:transition-none motion-reduce:active:scale-100",
        customColor ? customColorClassName[chrome ?? "soft"] : undefined,
        className
      )}
      ref={ref}
      style={pillStyle}
      type="button"
      {...props}
    />
  );
};
