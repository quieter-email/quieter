"use client";

import { LoadingSpinner } from "@quieter/app/components/loading-spinner";
import { useSettingsAnchor } from "@quieter/app/features/settings/components/use-settings-anchor";
import type { SettingsSectionId } from "@quieter/app/features/settings/domain/settings-destination";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  SettingsCard,
  SettingsRowLayout,
  SettingsSectionLayout,
} from "@quieter/ui/settings-layout";
import { Text } from "@quieter/ui/text";
import type { ReactNode } from "react";

export {
  SettingsCard,
  SettingsFieldRow,
  SettingsInlineLoading,
  SettingsInsetFieldRow,
  SettingsInsetRow,
  SettingsInsetRows,
  SettingsNavigationRow,
  SettingsPageHeader,
  SettingsRows,
  SettingsRowText,
  settingsSurfaceVariants,
} from "@quieter/ui/settings-layout";

export const SettingsSection = ({
  action,
  anchor,
  children,
  description,
  title,
}: {
  action?: ReactNode;
  anchor?: SettingsSectionId;
  children: ReactNode;
  description?: ReactNode;
  title?: string;
}) => {
  const { ref } = useSettingsAnchor(anchor);
  return (
    <SettingsSectionLayout
      action={action}
      anchorRef={ref}
      description={description}
      title={title}
    >
      {children}
    </SettingsSectionLayout>
  );
};

export const SettingsRow = ({
  action,
  anchor,
  children,
  icon,
  title,
}: {
  action?: ReactNode;
  anchor?: SettingsSectionId;
  children?: ReactNode;
  icon?: ReactNode;
  title: string;
}) => {
  const { ref, selected } = useSettingsAnchor(anchor);
  return (
    <SettingsRowLayout
      action={action}
      anchorRef={ref}
      icon={icon}
      selected={selected}
      title={title}
    >
      {children}
    </SettingsRowLayout>
  );
};

/** Stands in for one setting whose saved value failed to load. */
export const SettingsRowError = ({
  onRetry,
  title,
}: {
  onRetry: () => Promise<unknown>;
  title: string;
}) => (
  <SettingsRow
    title={title}
    action={
      <Button
        onClick={() => {
          void onRetry();
        }}
        size="sm"
        variant="outline"
      >
        Try again
      </Button>
    }
  >
    <span role="alert" className="text-destructive">
      Could not load this setting.
    </span>
  </SettingsRow>
);

export const SettingsLoadingState = ({
  className,
  label = "Loading settings",
}: {
  className?: string;
  label?: string;
}) => (
  <output
    aria-label={label}
    aria-live="polite"
    className={cn("flex min-h-24 items-center justify-center", className)}
  >
    <LoadingSpinner className="size-8 text-muted-fg" />
    <span className="sr-only">{label}</span>
  </output>
);

export const SettingsErrorState = ({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) => (
  <SettingsCard variant="error">
    <Text role="alert" tone="destructive">
      {message}
    </Text>
    <Button onClick={onRetry} size="sm" type="button" variant="outline">
      Try again
    </Button>
  </SettingsCard>
);
