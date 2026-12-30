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
  toast: item,
}: {
  isFront: boolean;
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
    if (!isFront || !root || !viewport) {
      return undefined;
    }
    const measure = () => {
      viewport.style.setProperty("--front-width", `${root.offsetWidth}px`);
      viewport.style.setProperty("--front-height", `${root.offsetHeight}px`);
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
        "pointer-events-none absolute inset-x-0 bottom-0 z-[calc(1000-var(--toast-index))] mx-auto w-fit max-w-full origin-bottom transform-[translateX(var(--toast-swipe-movement-x))_translateY(var(--offset-y))] rounded-[1.125rem] text-bg select-none [--behind:min(1,var(--toast-index))] [--fill-inset-top:calc(var(--behind)*(100%-var(--front-height,100%)))] [--fill-inset-x:calc(var(--behind)*(100%-var(--front-width,100%)+var(--toast-index)*1rem)/2)] [--gap:0.5rem] [--offset-y:calc(var(--toast-index)*var(--gap)*-1+var(--toast-swipe-movement-y))] [transition:transform_0.35s_cubic-bezier(0.22,1,0.36,1),opacity_0.25s_ease,scale_0.25s_cubic-bezier(0.22,1,0.36,1)] after:pointer-events-auto after:absolute after:top-full after:left-0 after:h-[calc(var(--gap)+1px)] after:w-full data-ending-style:opacity-0 data-expanded:[--behind:0] data-expanded:[--offset-y:calc(var(--toast-offset-y)*-1-var(--toast-index)*var(--gap)+var(--toast-swipe-movement-y))] data-expanded:after:content-[''] data-limited:opacity-0 data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:data-[swipe-direction=down]:transform-[translateY(calc(var(--toast-swipe-movement-y)+150%))] data-ending-style:data-[swipe-direction=left]:transform-[translateX(calc(var(--toast-swipe-movement-x)-150%))_translateY(var(--offset-y))] data-ending-style:data-[swipe-direction=right]:transform-[translateX(calc(var(--toast-swipe-movement-x)+150%))_translateY(var(--offset-y))] motion-reduce:transition-none motion-reduce:data-starting-style:scale-100 [&[data-ending-style]:not([data-swipe-direction])]:scale-90 motion-reduce:[&[data-ending-style]:not([data-swipe-direction])]:scale-100",
        {
          "toast-shake-even": shakeGeneration > 0 && shakeGeneration % 2 === 0,
          "toast-shake-odd": shakeGeneration > 0 && shakeGeneration % 2 === 1,
        }
      )}
      ref={rootRef}
      swipeDirection={["down", "left", "right"]}
      toast={item}
    >
      <span
        aria-hidden
        className="pointer-events-auto absolute inset-x-(--fill-inset-x) top-(--fill-inset-top) bottom-0 rounded-[inherit] bg-[color-mix(in_oklab,var(--bg)_calc(var(--behind)*var(--toast-index)*14%),var(--fg))] shadow-lg [transition:left_0.35s_cubic-bezier(0.22,1,0.36,1),right_0.35s_cubic-bezier(0.22,1,0.36,1),top_0.35s_cubic-bezier(0.22,1,0.36,1),background-color_0.25s_ease] motion-reduce:transition-none"
      />
      {/* The clip keeps text inside the fill while it resizes. Controls sit on the
          inverted fill, so their focus ring uses the page color. */}
      <Toast.Content className="pointer-events-auto relative flex min-h-9 items-center gap-2.5 px-4 py-2 text-body-sm font-medium opacity-[calc(1-var(--behind))] [--focus-ring:var(--bg)] [clip-path:inset(var(--fill-inset-top)_var(--fill-inset-x)_0_round_1.125rem)] [transition:opacity_0.25s_ease-out,clip-path_0.35s_cubic-bezier(0.22,1,0.36,1)] data-behind:not-data-expanded:pointer-events-none motion-reduce:transition-none">
        {item.type === "error" ? (
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full bg-inverse-destructive"
          />
        ) : null}
        {item.type === "loading" ? (
          <SpinnerIcon className="shrink-0" size="sm" />
        ) : null}
        <div className="grid min-w-0 wrap-anywhere">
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

  return toasts.map((item) => (
    <ToastItem isFront={item === front} key={item.id} toast={item} />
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
