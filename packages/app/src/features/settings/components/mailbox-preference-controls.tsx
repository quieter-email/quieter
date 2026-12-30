"use client";

import {
  SettingsFieldRow,
  SettingsInsetRow,
  SettingsRowText,
} from "@quieter/app/features/settings/components/settings-layout";
import { MAILBOX_PREFERENCES } from "@quieter/app/features/settings/domain/mailbox-preferences";
import type { MailboxPreferenceKey } from "@quieter/app/features/settings/domain/mailbox-preferences";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Switch, SwitchThumb } from "@quieter/ui/switch";

const PRO_ACCESS_NOTE = " Requires Pro access for this team.";

export const MailboxPreferenceSwitchRow = ({
  canManage,
  checked,
  hasAutomationAccess,
  onCheckedChange,
  pending,
  preferenceKey,
}: {
  canManage: boolean;
  checked: boolean;
  hasAutomationAccess: boolean;
  onCheckedChange: (enabled: boolean) => void;
  pending: boolean;
  preferenceKey: MailboxPreferenceKey;
}) => {
  const preference = MAILBOX_PREFERENCES[preferenceKey];
  const canEnable = hasAutomationAccess || !preference.requiresAutomationAccess;

  return (
    <SettingsInsetRow>
      <SettingsRowText className="flex-1" title={preference.title}>
        {preference.description}
        {!canEnable && PRO_ACCESS_NOTE}
      </SettingsRowText>
      <Switch
        aria-label={preference.title}
        checked={checked}
        className="shrink-0"
        disabled={!canManage || (!checked && !canEnable)}
        onCheckedChange={onCheckedChange}
        pending={pending}
        size="sm"
      >
        <SwitchThumb />
      </Switch>
    </SettingsInsetRow>
  );
};

export const FeatureCoverage = ({
  children,
  placement,
}: {
  children: string | undefined;
  placement: "action" | "text";
}) =>
  children === undefined ? null : (
    <span
      className={
        placement === "action"
          ? "hidden shrink-0 text-caption/5 text-muted-fg @xl:inline"
          : "block text-fg @xl:hidden"
      }
    >
      {children}
    </span>
  );

type OverrideChoice = "default" | "off" | "on";

export const MailboxPreferenceOverrideRow = <Key extends MailboxPreferenceKey>({
  canTurnOn = true,
  coverage,
  description,
  emailAddress,
  hasAutomationAccess,
  onChange,
  pending,
  preferenceKey,
  preferences,
}: {
  canTurnOn?: boolean;
  /** Shown while the feature is on. */
  coverage?: string;
  description?: string;
  emailAddress: string;
  hasAutomationAccess: boolean;
  onChange: (enabled: boolean | null) => void;
  pending: boolean;
  preferenceKey: Key;
  preferences: {
    defaults: Record<Key, boolean>;
    overrides: Record<Key, boolean | null>;
  };
}) => {
  const preference = MAILBOX_PREFERENCES[preferenceKey];
  const hasAccess = hasAutomationAccess || !preference.requiresAutomationAccess;
  const canEnable = canTurnOn && hasAccess;
  const defaultEnabled = preferences.defaults[preferenceKey];
  const override = preferences.overrides[preferenceKey];
  const coverageLabel = (override ?? defaultEnabled) ? coverage : undefined;
  let value: OverrideChoice = "default";
  if (override !== null) {
    value = override ? "on" : "off";
  }
  const items: { disabled: boolean; label: string; value: OverrideChoice }[] = [
    {
      disabled: !canEnable && defaultEnabled && value !== "default",
      label: `Team preference (${defaultEnabled ? "On" : "Off"})`,
      value: "default",
    },
    { disabled: !canEnable && value !== "on", label: "On", value: "on" },
    { disabled: false, label: "Off", value: "off" },
  ];

  return (
    <SettingsFieldRow
      action={
        <div className="flex items-center gap-4">
          <FeatureCoverage placement="action">{coverageLabel}</FeatureCoverage>
          <Select
            items={items}
            onValueChange={(next) => {
              if (next === null || next === value) {
                return;
              }
              onChange(next === "default" ? null : next === "on");
            }}
            value={value}
          >
            <SelectTrigger
              aria-label={`${preference.title} for ${emailAddress}`}
              className="w-full @md:w-52"
              disabled={pending}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {items.map((item) => (
                <SelectItem
                  disabled={item.disabled}
                  key={item.value}
                  value={item.value}
                >
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      }
      label={preference.title}
      value={
        <>
          {description ??
            ("mailboxDescription" in preference
              ? preference.mailboxDescription
              : preference.description)}
          {!hasAccess && PRO_ACCESS_NOTE}
          <FeatureCoverage placement="text">{coverageLabel}</FeatureCoverage>
        </>
      }
    />
  );
};
