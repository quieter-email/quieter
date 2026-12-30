"use client";

import { Toast } from "@base-ui/react/toast";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { useLayoutEffect, useRef, useState } from "react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { cn } from "../../lib/cn";
import { Icon } from "./icon";
import { SpinnerIcon } from "./spinner-icon";
import { DEFAULT_TOAST_TIMEOUT, toastManager } from "./toast";
import type { ToastData } from "./toast";

const ToastItem = ({
  isFront,
  isNewest,
  toast: item,
}: {
  isFront: boolean;
  isNewest: boolean;
  toast: Toast.Root.ToastObject<ToastData>;
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const previousTypeRef = useRef(item.type);
  const previousUpdateKeyRef = useRef(item.updateKey ?? 0);
  const [shakeGeneration, setShakeGeneration] = useState(0);

  useLayoutEffect(() => {
    const updateKey = item.updateKey ?? 0;

    if (
      item.data?.animateOnUpdate !== false &&
      updateKey > previousUpdateKeyRef.current &&
      item.type === previousTypeRef.current
    ) {
      setShakeGeneration((generation) => generation + 1);
    }

    previousTypeRef.current = item.type;
    previousUpdateKeyRef.current = updateKey;
  }, [item.data?.animateOnUpdate, item.type, item.updateKey]);

  // Pills fit their message, so collapsed toasts take the front pill's size.
  // Otherwise a longer message would stick out behind a shorter one.
  useLayoutEffect((): (() => void) | undefined => {
    const root = rootRef.current;
    const viewport = root?.parentElement;
    if (!root || !viewport) {
      return undefined;
    }
    const measure = () => {
      const width = `${root.offsetWidth}px`;
      const height = `${root.offsetHeight}px`;
      root.style.setProperty("--own-width", width);
      root.style.setProperty("--own-height", height);
      if (isFront) {
        viewport.style.setProperty("--front-width", width);
        viewport.style.setProperty("--front-height", height);
      }
      // Commit the size before the entrance starts so it does not grow from zero.
      root.getBoundingClientRect();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => {
      observer.disconnect();
    };
  }, [isFront]);

  const hasDescription =
    item.description !== null &&
    item.description !== undefined &&
    item.description !== "";
  // Timed toasts leave on their own. An error that waits for the user needs a
  // visible way out.
  const persistentError = item.type === "error" && item.timeout === 0;

  return (
    <Toast.Root
      data-toast
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-0 z-[calc(1000-var(--toast-index))] mx-auto w-fit max-w-full origin-bottom transform-[translateX(var(--toast-swipe-movement-x))_translateY(var(--offset-y))] rounded-[1.125rem] text-bg drop-shadow-lg will-change-transform select-none [--behind:min(1,var(--toast-index))] [--gap:0.5rem] [--offset-y:calc(var(--toast-index)*var(--gap)*-1+var(--toast-swipe-movement-y))] [--toast-ease:cubic-bezier(0.32,0.72,0,1)] [--toast-pill-height:calc(var(--own-height)+var(--behind)*(var(--front-height)-var(--own-height)))] [--toast-pill-width:calc(var(--own-width)+var(--behind)*(var(--front-width)-var(--toast-index)*1rem-var(--own-width)))] [--toast-time:0.5s] [transition:transform_var(--toast-time)_var(--toast-ease),--toast-pill-width_var(--toast-time)_var(--toast-ease),--toast-pill-height_var(--toast-time)_var(--toast-ease),opacity_0.2s_ease] after:pointer-events-auto after:absolute after:top-full after:left-0 after:h-[calc(var(--gap)+1px)] after:w-full data-ending-style:[--toast-time:0.35s] data-expanded:[--behind:0] data-expanded:[--offset-y:calc(var(--toast-offset-y)*-1-var(--toast-index)*var(--gap)+var(--toast-swipe-movement-y))] data-expanded:after:content-[''] data-limited:opacity-0 data-starting-style:transform-[translateY(calc(100%+2rem))] data-starting-style:transition-none data-ending-style:data-[swipe-direction=down]:transform-[translateY(calc(var(--toast-swipe-movement-y)+100%+2rem))] data-ending-style:data-[swipe-direction=left]:transform-[translateX(calc(var(--toast-swipe-movement-x)-100%))_translateY(var(--offset-y))] data-ending-style:data-[swipe-direction=left]:opacity-0 data-ending-style:data-[swipe-direction=right]:transform-[translateX(calc(var(--toast-swipe-movement-x)+100%))_translateY(var(--offset-y))] data-ending-style:data-[swipe-direction=right]:opacity-0 motion-reduce:[transition:opacity_0.2s_ease] motion-reduce:data-ending-style:opacity-0 motion-reduce:data-starting-style:transform-none motion-reduce:data-starting-style:opacity-0",
        // The newest toast leaves the way it came. Older ones fade in place.
        isNewest
          ? "data-ending-style:z-[1001] [&[data-ending-style]:not([data-swipe-direction])]:transform-[translateY(calc(100%+2rem))] motion-reduce:[&[data-ending-style]:not([data-swipe-direction])]:transform-none"
          : "[&[data-ending-style]:not([data-swipe-direction])]:opacity-0",
        {
          "toast-shake-even": shakeGeneration > 0 && shakeGeneration % 2 === 0,
          "toast-shake-odd": shakeGeneration > 0 && shakeGeneration % 2 === 1,
        }
      )}
      ref={rootRef}
      swipeDirection={["down", "left", "right"]}
      toast={item}
    >
      {/* The fill and the content clip to the same animated size, so the text
          always stays inside the pill while it changes shape. */}
      <span
        aria-hidden
        className="pointer-events-auto absolute bottom-0 left-[calc(50%-14rem)] h-96 w-md bg-[color-mix(in_oklab,var(--bg)_calc(var(--behind)*var(--toast-index)*14%),var(--fg))] transition-colors duration-(--toast-time) ease-(--toast-ease) [clip-path:inset(calc(100%-var(--toast-pill-height))_calc((100%-var(--toast-pill-width))/2)_0_round_1.125rem)] motion-reduce:transition-none"
      />
      {/* Controls sit on the inverted fill, so their focus ring uses the page color. */}
      <Toast.Content className="pointer-events-auto relative flex min-h-9 items-center gap-2.5 px-4 py-2 text-body-sm font-medium opacity-[calc(1-var(--behind))] transition-opacity duration-150 ease-out [--focus-ring:var(--bg)] [clip-path:inset(calc(100%-var(--toast-pill-height))_calc((100%-var(--toast-pill-width))/2)_0_round_1.125rem)] data-behind:not-data-expanded:pointer-events-none data-expanded:delay-75 data-expanded:duration-250 motion-reduce:transition-none">
        {item.type === "error" ? (
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full bg-inverse-destructive"
          />
        ) : null}
        {item.type === "loading" ? (
          <SpinnerIcon className="shrink-0" size="sm" />
        ) : null}
        <div
          className={cn("grid min-w-0 wrap-anywhere", {
            "toast-text-in": (item.updateKey ?? 0) > 0,
          })}
          key={typeof item.title === "string" ? item.title : "title"}
        >
          {item.title !== null &&
          item.title !== undefined &&
          item.title !== "" ? (
            <Toast.Title className="text-body-sm font-medium" />
          ) : null}
          {hasDescription ? (
            <Toast.Description className="text-caption font-normal text-bg/75" />
          ) : null}
        </div>
        {item.actionProps === undefined ? null : (
          <>
            <span aria-hidden className="ms-1 h-3.5 w-px shrink-0 bg-bg/20" />
            <Toast.Action
              className={cn(
                "focus-inset relative -my-1 -ms-1.5 h-7 shrink-0 rounded-full px-2.5 font-semibold whitespace-nowrap transition-opacity duration-100 ease-out after:absolute after:inset-x-0 after:-inset-y-1 hover:opacity-75 active:opacity-60 disabled:opacity-50 motion-reduce:transition-none",
                persistentError ? "-me-1.5" : "-me-2.5"
              )}
              disabled={item.actionProps.disabled}
            />
          </>
        )}
        {persistentError ? (
          <Toast.Close
            aria-label="Dismiss"
            className="focus-inset -my-1 -me-2 flex size-7 shrink-0 items-center justify-center rounded-full transition-opacity duration-100 ease-out hover:opacity-75 active:opacity-60 motion-reduce:transition-none"
          >
            <Icon aria-hidden size={14} icon={Cancel01Icon} />
          </Toast.Close>
        ) : null}
      </Toast.Content>
    </Toast.Root>
  );
};

const ToastList = () => {
  const { toasts } = Toast.useToastManager();

  const front = toasts.find((item) => item.transitionStatus !== "ending");

  return toasts.map((item, index) => (
    <ToastItem
      isFront={item === front}
      isNewest={index === 0}
      key={item.id}
      toast={item}
    />
  ));
};

export const Toaster = ({
  children,
  className,
  ...props
}: ComponentPropsWithoutRef<"div"> & { children?: ReactNode }) => (
  <Toast.Provider
    limit={3}
    timeout={DEFAULT_TOAST_TIMEOUT}
    toastManager={toastManager}
  >
    {children}
    <Toast.Portal>
      <Toast.Viewport
        className={cn(
          "fixed inset-x-0 top-auto bottom-4 z-50 mx-auto w-[min(28rem,calc(100vw-2rem))]",
          className
        )}
        {...props}
      >
        <ToastList />
      </Toast.Viewport>
    </Toast.Portal>
  </Toast.Provider>
);
