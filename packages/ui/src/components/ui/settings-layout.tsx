"use client";

import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { cva } from "class-variance-authority";
import type { ReactNode, Ref } from "react";

import { cn } from "../../lib/cn";
import { Icon } from "./icon";
import { Text } from "./text";

export const settingsSurfaceVariants = cva("", {
  variants: {
    variant: {
      body: "space-y-3 px-4 py-(--settings-row-padding) @md:px-6",
      form: "grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2",
      insetFieldRow:
        "flex w-full flex-col gap-4 px-4 py-(--settings-row-padding) @md:flex-row @md:items-center @md:justify-between @md:px-6",
      insetRow:
        "flex w-full items-center gap-4 px-4 py-(--settings-row-padding) @md:px-6",
      insetStackedRow:
        "flex w-full flex-col gap-3 px-4 py-(--settings-row-padding) @md:flex-row @md:items-center @md:px-6",
      padding: "px-4 py-(--settings-row-padding) @md:px-6",
      page: "@container space-y-6",
      title: "text-body-sm wrap-anywhere text-fg",
      value: "text-caption/5 wrap-anywhere text-muted-fg",
    },
  },
});

export const SettingsPageHeader = ({
  action,
  children,
  title,
}: {
  action?: ReactNode;
  children?: ReactNode;
  title: string;
}) => (
  <div className="@container">
    <header className="flex flex-col gap-3 @md:flex-row @md:items-end @md:justify-between">
      <div className="min-w-0">
        <Text as="h1" className="wrap-anywhere" size="title" weight="medium">
          {title}
        </Text>
        {children !== undefined && children !== null ? (
          <div className="mt-2 max-w-2xl text-body-sm/5 text-muted-fg">
            {children}
          </div>
        ) : null}
      </div>
      {action !== undefined && action !== null ? (
        <div className="shrink-0">{action}</div>
      ) : null}
    </header>
  </div>
);

export const SettingsSectionLayout = ({
  anchorRef,
  children,
  description,
  title,
}: {
  anchorRef?: Ref<HTMLDivElement>;
  children: ReactNode;
  description?: ReactNode;
  title?: string;
}) => (
  <section ref={anchorRef} className="space-y-3">
    {((title ?? "") !== "" ||
      (description !== undefined && description !== null)) && (
      <div>
        {(title ?? "") === "" ? null : (
          <Text as="h2" size="body" weight="medium">
            {title}
          </Text>
        )}
        {description !== undefined && description !== null ? (
          <div className="mt-1 max-w-3xl text-caption/5 text-muted-fg">
            {description}
          </div>
        ) : null}
      </div>
    )}
    {children}
  </section>
);

export const SettingsCard = ({
  children,
  className,
  variant = "default",
}: {
  children: ReactNode;
  className?: string;
  variant?: "default" | "error";
}) => (
  <div
    className={cn(
      "@container overflow-hidden rounded-section bg-section",
      {
        "flex min-h-15 items-center justify-between gap-4 px-4 py-(--settings-row-padding) @md:px-6":
          variant === "error",
      },
      className
    )}
  >
    {children}
  </div>
);

export const SettingsInsetRows = ({
  children,
  className,
  density = "default",
}: {
  children: ReactNode;
  className?: string;
  density?: "default" | "compact";
}) => (
  <div
    className={cn(className, {
      "[--settings-row-padding:--spacing(1.5)]": density === "compact",
    })}
  >
    {children}
  </div>
);

export const SettingsInsetRow = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => (
  <div
    className={cn(settingsSurfaceVariants({ variant: "insetRow" }), className)}
  >
    {children}
  </div>
);

export const SettingsInsetFieldRow = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => (
  <div
    className={cn(
      settingsSurfaceVariants({ variant: "insetFieldRow" }),
      className
    )}
  >
    {children}
  </div>
);

export const SettingsRows = ({ children }: { children: ReactNode }) => (
  <SettingsCard>
    <div>{children}</div>
  </SettingsCard>
);

export const SettingsRowText = ({
  children,
  className,
  title,
}: {
  children?: ReactNode;
  className?: string;
  title: ReactNode;
}) => (
  <div className={cn("min-w-0", className)}>
    <p className={settingsSurfaceVariants({ variant: "title" })}>{title}</p>
    {children !== undefined && children !== null ? (
      <div
        className={cn("mt-0.5", settingsSurfaceVariants({ variant: "value" }))}
      >
        {children}
      </div>
    ) : null}
  </div>
);

export const SettingsFieldRow = ({
  action,
  label,
  value,
}: {
  action: ReactNode;
  label: string;
  value: ReactNode;
}) => (
  <div className={settingsSurfaceVariants({ variant: "insetFieldRow" })}>
    <SettingsRowText title={label}>{value}</SettingsRowText>
    <div className="w-full min-w-0 @md:w-auto @md:shrink-0">{action}</div>
  </div>
);

export const SettingsRowLayout = ({
  action,
  anchorRef,
  children,
  disabled,
  icon,
  selected,
  title,
  variant = "default",
}: {
  action?: ReactNode;
  anchorRef?: Ref<HTMLDivElement>;
  children?: ReactNode;
  disabled?: boolean;
  icon?: ReactNode;
  selected?: boolean;
  title: string;
  variant?: "default" | "step";
}) => (
  <div
    aria-disabled={disabled}
    ref={anchorRef}
    className={cn(settingsSurfaceVariants({ variant: "insetRow" }), {
      "bg-selection shadow-surface": selected,
      "min-h-20 gap-3 @md:px-5": variant === "step",
    })}
  >
    {icon !== undefined && icon !== null ? (
      <div className="flex size-5 shrink-0 items-center justify-center text-muted-fg [&_svg]:size-4">
        {icon}
      </div>
    ) : null}
    <SettingsRowText
      className="flex-1"
      title={
        variant === "step" ? (
          <Text
            as="span"
            tone={disabled === true ? "muted" : "default"}
            weight="medium"
          >
            {title}
          </Text>
        ) : (
          title
        )
      }
    >
      {variant === "step" && typeof children === "string" ? (
        <Text as="span" size="sm" tone="muted">
          {children}
        </Text>
      ) : (
        children
      )}
    </SettingsRowText>
    {action !== undefined && action !== null ? (
      <div className="ml-auto shrink-0">{action}</div>
    ) : null}
  </div>
);

export const SettingsNavigationRow = ({
  badge,
  description,
  disabled,
  icon,
  meta,
  onClick,
  onIntent,
  title,
  variant = "default",
}: {
  badge?: ReactNode;
  description: string;
  disabled?: boolean;
  icon?: ReactNode;
  meta?: ReactNode;
  onClick: () => void;
  onIntent?: () => void;
  title: string;
  variant?: "default" | "choice";
}) => (
  <button
    className={cn(
      settingsSurfaceVariants({ variant: "insetRow" }),
      "group focus-inset text-left transition-colors first:rounded-t-section last:rounded-b-section hover:bg-control-hover focus-visible:outline-hidden",
      {
        "min-h-21 @md:px-5": variant === "choice",
        "pointer-events-none": disabled,
      }
    )}
    disabled={disabled}
    onFocus={onIntent}
    onMouseEnter={onIntent}
    onClick={onClick}
    onPointerDown={(event) => {
      if (event.pointerType !== "mouse") {
        onIntent?.();
      }
    }}
    type="button"
  >
    {icon !== undefined && icon !== null ? (
      <div
        className={cn(
          "flex shrink-0 items-center justify-center transition-colors",
          {
            "size-10 rounded-section bg-secondary-control text-fg [&_svg]:size-4.5":
              variant === "choice",
            "size-5 text-muted-fg group-hover:text-fg [&_svg]:size-4":
              variant === "default",
          }
        )}
      >
        {icon}
      </div>
    ) : null}
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-2">
        <span
          className={
            variant === "choice"
              ? "text-body font-medium wrap-anywhere text-fg"
              : settingsSurfaceVariants({ variant: "title" })
          }
        >
          {title}
        </span>
        {badge}
      </span>
      <span
        className={cn(
          "mt-0.5 block",
          variant === "choice"
            ? "text-body-sm/5 wrap-anywhere text-muted-fg"
            : settingsSurfaceVariants({ variant: "value" })
        )}
      >
        {description}
      </span>
    </span>
    {meta !== undefined && meta !== null ? (
      <span className="hidden text-caption text-muted-fg @sm:block">
        {meta}
      </span>
    ) : null}
    <Icon
      aria-hidden
      tone="muted"
      className="group-hover:translate-x-0.5 group-hover:text-fg"
      icon={ArrowRight01Icon}
    />
  </button>
);

export const SettingsInlineLoading = ({ label }: { label: string }) => (
  <output
    aria-label={label}
    aria-live="polite"
    className="inline-flex w-12 justify-end"
  >
    <span
      aria-hidden
      className="h-2 w-10 animate-pulse rounded-full bg-muted motion-reduce:animate-none"
    />
    <span className="sr-only">{label}</span>
  </output>
);
