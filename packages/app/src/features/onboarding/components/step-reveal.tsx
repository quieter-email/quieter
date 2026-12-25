"use client";

import { getAppRevealMotion } from "@quieter/app/features/motion/app-motion";
import { m, useReducedMotion } from "motion/react";
import { createContext, use } from "react";
import type { ReactNode } from "react";

/** True while a step is on screen for the first time since the page loaded. */
export const FirstStepVisitContext = createContext(false);

/**
 * Fades a step element in from below on the first visit. Motion reads the
 * starting point only at mount, so content that updates in place stays put.
 */
export const StepReveal = ({
  children,
  className,
  index,
}: {
  children: ReactNode;
  className?: string;
  index: number;
}) => {
  const isFirstVisit = use(FirstStepVisitContext);
  const reducedMotion = useReducedMotion();

  return (
    <m.div
      className={className}
      {...getAppRevealMotion({
        animate: isFirstVisit && reducedMotion !== true,
        index,
      })}
    >
      {children}
    </m.div>
  );
};
