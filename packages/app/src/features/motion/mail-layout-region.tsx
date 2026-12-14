"use client";

import { cn } from "@quieter/ui/cn";
import { m, useIsPresent, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

import { appEaseOut, appMotionDuration } from "./app-motion";

// Grid tracks follow content that changes mid-transition, such as labels arriving while their submenu opens.
const regions = {
  block: {
    closed: { gridTemplateRows: "0fr", opacity: 0 },
    open: { gridTemplateRows: "1fr", opacity: 1 },
  },
  inline: {
    closed: { gridTemplateColumns: "0fr", opacity: 0 },
    open: { gridTemplateColumns: "1fr", opacity: 1 },
  },
};

export const MailLayoutRegion = ({
  axis = "block",
  children,
  className,
  id,
}: {
  axis?: keyof typeof regions;
  children: ReactNode;
  className?: string;
  id?: string;
}) => {
  const { closed, open } = regions[axis];
  const isPresent = useIsPresent();
  const reducedMotion = useReducedMotion() === true;

  return (
    <m.div
      animate={open}
      className={cn(
        "grid",
        { "grid-cols-1": axis === "block", "motion-reduce:hidden": !isPresent },
        className
      )}
      exit={reducedMotion ? undefined : closed}
      id={id}
      inert={!isPresent}
      initial={reducedMotion ? false : closed}
      transition={{ duration: appMotionDuration.enter, ease: appEaseOut }}
    >
      <div className="min-h-0 min-w-0 overflow-clip">{children}</div>
    </m.div>
  );
};
