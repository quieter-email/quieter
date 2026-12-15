"use client";

import { cn } from "@quieter/ui/cn";
import { m, stagger as staggerChildren, useReducedMotion } from "motion/react";
import type { HTMLAttributes, ReactNode } from "react";

const motionElements = {
  div: m.div,
  h2: m.h2,
  span: m.span,
};

const ENTRANCE_DURATION = 1.15;
const EASE = [0.25, 0, 0.25, 1] as const;

const entranceVariants = {
  hidden: { opacity: 0, transform: "translateY(8px)" },
  visible: {
    opacity: 1,
    transform: "translateY(0px)",
  },
};

type RevealProps = {
  as?: keyof typeof motionElements;
  children?: ReactNode;
  className?: string;
  id?: string;
  delay?: number;
  stagger?: number;
} & Pick<
  HTMLAttributes<HTMLElement>,
  "onBlur" | "onFocus" | "onMouseEnter" | "onMouseLeave"
>;

export const Reveal = ({
  as,
  children,
  className,
  delay = 0,
  stagger,
  ...props
}: RevealProps) => {
  const reduced = useReducedMotion();
  const variants =
    stagger === undefined
      ? entranceVariants
      : {
          hidden: {},
          visible: {
            transition: {
              delayChildren:
                reduced === true
                  ? 0
                  : staggerChildren(stagger, { startDelay: delay }),
            },
          },
        };
  const Component = motionElements[as ?? "div"];

  return (
    <Component
      {...props}
      className={cn("home-reveal", className)}
      initial="hidden"
      transition={{
        delay: reduced === true ? 0 : delay,
        duration: reduced === true ? 0 : ENTRANCE_DURATION,
        ease: EASE,
      }}
      variants={variants}
      viewport={{ margin: "0px 0px 64px", once: true }}
      whileInView="visible"
    >
      {children}
    </Component>
  );
};

export const RevealChild = ({
  as,
  children,
  className,
  ...props
}: Omit<RevealProps, "delay" | "stagger">) => {
  const reduced = useReducedMotion();
  const Component = motionElements[as ?? "div"];

  return (
    <Component
      {...props}
      className={cn("home-reveal", className)}
      transition={{
        duration: reduced === true ? 0 : ENTRANCE_DURATION,
        ease: EASE,
      }}
      variants={entranceVariants}
    >
      {children}
    </Component>
  );
};
