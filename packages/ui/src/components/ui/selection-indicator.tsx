"use client";

import { m, useReducedMotion } from "motion/react";

export const SelectionIndicator = ({ layoutId }: { layoutId?: string }) => {
  const reducedMotion = useReducedMotion() === true;
  return (
    <m.span
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit] bg-selection shadow-sm"
      initial={false}
      layoutId={reducedMotion ? undefined : layoutId}
      transition={{ layout: { bounce: 0, duration: 0.24, type: "spring" } }}
    />
  );
};
