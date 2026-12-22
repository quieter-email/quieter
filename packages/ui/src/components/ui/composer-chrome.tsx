"use client";

import {
  Cancel01Icon,
  Loading03Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { use, useEffect, useRef } from "react";

import { cn } from "../../lib/cn";
import { Button } from "./button";
import { ComposerLayoutContext } from "./composer-layout";
import type { ComposerLayout } from "./composer-layout";
import { Field, FieldError, FieldLabel } from "./field";
import { Icon } from "./icon";
import { IconButtonTooltip } from "./icon-button-tooltip";
import { entranceMotionVariants } from "./motion";

export const PromptComposerFrame = ({
  className,
  ...props
}: ComponentPropsWithoutRef<"div">) => (
  <div
    className={cn(
      "flex min-w-0 flex-col gap-1 rounded-lg border border-fg/5 bg-section px-2.75 py-2 shadow-sm",
      className
    )}
    {...props}
  />
);

export const ComposerActionBar = ({
  className,
  ...props
}: ComponentPropsWithoutRef<"div">) => (
  <div
    className={cn(
      "flex min-w-0 flex-wrap items-center gap-1 rounded-lg bg-section p-1 shadow-sm surface-edge tray-controls",
      className
    )}
    {...props}
  />
);

export const ComposerContextChip = ({
  description,
  disabled,
  icon,
  invalid,
  label,
  onRemove,
  surface = "default",
}: {
  description?: string;
  disabled?: boolean;
  icon?: ReactNode;
  invalid?: boolean;
  label: string;
  onRemove: () => void;
  surface?: "default" | "field" | "inline";
}) => {
  const removeLabel = description
    ? `Remove ${label}, ${description}`
    : `Remove ${label}`;
  return (
    <span
      aria-invalid={invalid}
      className={cn(
        "inline-flex max-w-full min-w-0 items-center gap-1 rounded-sm border border-transparent",
        {
          "bg-detail text-muted-fg": surface === "default",
          "border-border bg-panel text-fg": surface === "field",
          "border-destructive bg-destructive/10 text-destructive": invalid,
          "pl-2 text-caption": surface !== "inline",
          "w-full gap-2 text-micro text-muted-fg": surface === "inline",
        }
      )}
    >
      {icon}
      <span
        className={cn("min-w-0 truncate", {
          "flex-1": surface === "inline",
          "max-w-1/2 shrink-0": !!description,
        })}
        title={label}
      >
        {label}
      </span>
      {description ? (
        <span className="min-w-0 truncate text-muted-fg" title={description}>
          {description}
        </span>
      ) : null}
      <IconButtonTooltip label={removeLabel}>
        <Button
          aria-label={removeLabel}
          className="relative m-0.5 size-5 rounded-xs after:absolute after:-inset-0.5 hover:bg-control-hover active:scale-100"
          disabled={disabled}
          onClick={onRemove}
          size="icon-xs"
          type="button"
          variant="ghost"
        >
          <Icon aria-hidden icon={Cancel01Icon} />
        </Button>
      </IconButtonTooltip>
    </span>
  );
};

export const ComposerInputGroup = ({
  className,
  size = "default",
  ...props
}: ComponentPropsWithoutRef<"div"> & {
  /** `sm` matches a default field, e.g. inline action conditions. */
  size?: "default" | "sm";
}) => {
  const seamless = use(ComposerLayoutContext) !== null && size === "default";
  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 flex-wrap items-center gap-1",
        {
          "border border-transparent bg-detail focus-within:bg-control-hover has-aria-invalid:border-destructive":
            !seamless,
          "min-h-10 rounded-xl px-2 py-1": !seamless && size === "default",
          "min-h-7 rounded-sm has-aria-invalid:ring-1 has-aria-invalid:ring-destructive":
            seamless,
          "min-h-8 rounded-md px-1.5 py-px": size === "sm",
        },
        className
      )}
      {...props}
    />
  );
};

/** Shared chrome for the mail composer. */
export const ComposerFrame = ({
  children,
  className,
  layout = "default",
  ...props
}: ComponentPropsWithoutRef<"div"> & {
  layout?: ComposerLayout;
}) => (
  <div
    className={cn(
      "mx-auto flex min-h-0 w-full flex-col gap-2",
      {
        "flex-none": layout === "inline",
        "max-w-[46.5rem] flex-1 px-4 pt-2 pb-4 sm:px-6 sm:pb-8":
          layout === "default",
      },
      className
    )}
    {...props}
  >
    <ComposerLayoutContext value={layout}>{children}</ComposerLayoutContext>
  </div>
);

export const ComposerFieldGroup = ({
  children,
  className,
  ...props
}: ComponentPropsWithoutRef<"div">) => {
  const layout = use(ComposerLayoutContext);
  return (
    <div
      className={cn(
        "flex w-full shrink-0 flex-col",
        {
          "border-b border-border pb-2": layout === "default",
          "gap-2 px-4 pt-4": layout === null,
          "px-4 pt-2.5": layout === "inline",
        },
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
};

export const ComposerFieldRow = ({
  children,
  className,
  error,
  label,
  trailing,
}: {
  children: ReactNode;
  className?: string;
  error?: string;
  label: string;
  trailing?: ReactNode;
}) => {
  const inline = use(ComposerLayoutContext) === "inline";
  return (
    <Field
      className={cn(
        "min-w-0 gap-1 [--composer-field-gap:calc(var(--spacing)*2)] [--composer-field-inset:0px] [--composer-field-label-width:calc(var(--spacing)*12)]",
        className
      )}
      invalid={error !== undefined}
    >
      <div
        className={cn("flex min-w-0 items-center gap-(--composer-field-gap)", {
          "min-h-10": !inline,
          "min-h-7": inline,
        })}
      >
        <FieldLabel
          className="w-(--composer-field-label-width) shrink-0"
          size="caption"
        >
          {label}
        </FieldLabel>
        {children}
        {trailing}
      </div>
      {error === undefined ? null : (
        <FieldError
          className="px-(--composer-field-inset) pb-2 pl-[calc(var(--composer-field-inset)+var(--composer-field-label-width)+var(--composer-field-gap))] text-caption"
          match
          role="alert"
        >
          {error}
        </FieldError>
      )}
    </Field>
  );
};

/** Body, headers, and toolbar share one quiet writing surface. */
export const ComposerEditorFrame = ({
  children,
  className,
  ...props
}: ComponentPropsWithoutRef<"div">) => {
  const layout = use(ComposerLayoutContext);
  return (
    <div
      className={cn(
        "flex min-h-0 flex-col overflow-hidden",
        {
          "flex-1": layout !== "inline",
          "flex-none rounded-lg bg-section shadow-sm surface-edge":
            layout === "inline",
          "rounded-section bg-section surface-edge": layout === null,
        },
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
};

/** The parts of an `AnalyserNode` that the waveform reads. */
type DictationMeter = Pick<AnalyserNode, "fftSize" | "getByteTimeDomainData">;

export type ComposerDictationState =
  | { phase: "recording"; analyser: DictationMeter | null }
  | { phase: "starting" | "transcribing" };

const waveformBars = Array.from({ length: 18 }, (_, index) => index);
const dictationLabels = {
  recording: "Listening",
  starting: "Starting dictation",
  transcribing: "Transcribing dictation",
};

const DictationWaveform = ({
  analyser,
}: {
  analyser: DictationMeter | null;
}) => {
  const waveformRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const element = waveformRef.current;
    if (!element || !analyser) {
      // oxlint-disable-next-line unicorn/no-useless-undefined -- Effects return an optional cleanup.
      return undefined;
    }
    const bars = [...element.children].filter(
      (bar) => bar instanceof HTMLElement
    );
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    const samples = new Uint8Array(analyser.fftSize);
    const history = Array.from({ length: waveformBars.length }, () => 0.1);
    const heights = [...history];
    let lastSample = 0;
    let frame = 0;
    const draw = (time: number) => {
      if (time - lastSample >= 50) {
        analyser.getByteTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) {
          const amplitude = (sample - 128) / 128;
          energy += amplitude * amplitude;
        }
        history.shift();
        history.push(
          Math.max(0.1, Math.min(1, Math.sqrt(energy / samples.length) * 5))
        );
        lastSample = time;
      }
      for (const [index, bar] of bars.entries()) {
        const target = history[index] ?? 0.1;
        const height =
          (heights[index] ?? 0.1) + (target - (heights[index] ?? 0.1)) * 0.3;
        heights[index] = height;
        bar.style.transform = `scaleY(${height})`;
      }
      frame = requestAnimationFrame(draw);
    };
    const updateMotion = () => {
      cancelAnimationFrame(frame);
      if (reducedMotion.matches) {
        for (const bar of bars) {
          bar.style.transform = "scaleY(0.1)";
        }
      } else {
        frame = requestAnimationFrame(draw);
      }
    };
    reducedMotion.addEventListener("change", updateMotion);
    updateMotion();
    return () => {
      cancelAnimationFrame(frame);
      reducedMotion.removeEventListener("change", updateMotion);
    };
  }, [analyser]);

  return (
    <span
      aria-hidden
      className="flex h-5 min-w-0 flex-1 items-center justify-between gap-0.5 overflow-hidden"
      ref={waveformRef}
    >
      {waveformBars.map((index) => (
        <span
          className="h-5 w-0.5 shrink-0 rounded-full bg-fg"
          key={index}
          // oxlint-disable-next-line shadcn/no-inline-styles -- Silence and live audio must write the same transform property.
          style={{ transform: "scaleY(0.1)" }}
        />
      ))}
    </span>
  );
};

export const ComposerDictationControl = ({
  disabled,
  onCancel,
  onFinish,
  state,
}: {
  disabled?: boolean;
  onCancel: () => void;
  onFinish: () => void;
  state: ComposerDictationState;
}) => (
  <div
    className={cn(
      "inline-flex h-8 w-36 shrink-0 items-center gap-2 rounded-md bg-detail p-1 on-control-fill",
      entranceMotionVariants({ effect: "pop" })
    )}
  >
    <IconButtonTooltip label="Cancel dictation">
      <Button
        aria-label="Cancel dictation"
        className="rounded-xs"
        disabled={disabled}
        onClick={onCancel}
        size="icon-xs"
        variant="secondary"
      >
        <Icon aria-hidden icon={Cancel01Icon} />
      </Button>
    </IconButtonTooltip>
    {state.phase === "recording" ? (
      <>
        <DictationWaveform analyser={state.analyser} />
        <IconButtonTooltip label="Finish dictation">
          <Button
            aria-label="Finish dictation"
            className="rounded-xs"
            disabled={disabled}
            onClick={onFinish}
            size="icon-xs"
          >
            <Icon aria-hidden icon={Tick02Icon} />
          </Button>
        </IconButtonTooltip>
      </>
    ) : (
      <span
        aria-hidden
        className="flex min-w-0 flex-1 items-center gap-1 text-micro text-muted-fg"
      >
        <Icon animation="spin" icon={Loading03Icon} size={12} />
        <span>
          {state.phase === "starting" ? "Starting…" : "Transcribing…"}
        </span>
      </span>
    )}
    <output aria-live="polite" className="sr-only">
      {dictationLabels[state.phase]}
    </output>
  </div>
);
