import { flushSync } from "react-dom";

export const changeReaderLayout = (update: () => void) => {
  if (
    typeof document.startViewTransition !== "function" ||
    !CSS.supports("selector(:active-view-transition-type(mail-reader))") ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    update();
    return;
  }
  // The iframe load and sidebar updates can interrupt a pending React transition.
  document.startViewTransition({
    types: ["mail-reader"],
    update: () => {
      // oxlint-disable-next-line node/no-sync -- Commit the new pane geometry before the browser takes its second snapshot.
      flushSync(update);
    },
  });
};

export const appEaseOut = [0.23, 1, 0.32, 1] as const;
export const appEaseInOut = [0.77, 0, 0.175, 1] as const;

export const appMotionDuration = {
  enter: 0.24,
  feedback: 0.16,
  layout: 0.28,
} as const;

export const appMotionStagger = {
  step: 0.04,
} as const;

const appRevealMotion = {
  blur: 12,
  distance: 20,
  duration: 1,
  stagger: 0.09,
} as const;

/**
 * Slow staggered entrance for a full-page flow step's first view in a page load.
 * Without `animate`, the element is in place from its first frame.
 */
export const getAppRevealMotion = ({
  animate,
  index,
}: {
  animate: boolean;
  index: number;
}) => ({
  animate: {
    filter: "blur(0px)",
    opacity: 1,
    transform: "translate3d(0, 0, 0)",
    transitionEnd: { filter: "none", transform: "none" },
  },
  initial: animate && {
    filter: `blur(${appRevealMotion.blur}px)`,
    opacity: 0,
    transform: `translate3d(0, ${appRevealMotion.distance}px, 0)`,
  },
  transition: {
    delay: index * appRevealMotion.stagger,
    duration: appRevealMotion.duration,
    ease: appEaseOut,
  },
});

export const getAppPresenceMotion = ({
  distance = 6,
  reducedMotion,
}: {
  distance?: number;
  reducedMotion: boolean | null;
}) => ({
  animate: {
    opacity: 1,
    transform: "translate3d(0, 0, 0)",
  },
  exit:
    reducedMotion === true
      ? { opacity: 0 }
      : {
          opacity: 0,
          transform: `translate3d(0, ${-distance / 2}px, 0)`,
        },
  initial:
    reducedMotion === true
      ? { opacity: 0 }
      : {
          opacity: 0,
          transform: `translate3d(0, ${distance}px, 0)`,
        },
  transition: {
    duration:
      reducedMotion === true
        ? appMotionDuration.feedback
        : appMotionDuration.enter,
    ease: appEaseOut,
  },
});
