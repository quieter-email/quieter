"use client";

import {
  CharacterShortcutsSetting,
  InboxContentsSetting,
  KeyboardShortcutsSetting,
  LabelStyleSetting,
  MailLayoutSetting,
  MobileDoneActionSetting,
  ShortcutHintsSetting,
  ThemeSetting,
} from "@quieter/app/features/settings/components/appearance-settings-panel";
import {
  DefaultMailboxSetting,
  DefaultViewSetting,
  StartupWorkspaceSetting,
  WorkspaceShortcutSetting,
} from "@quieter/app/features/settings/components/default-mailbox-setting";
import {
  ExternalImagesSetting,
  PrivacyPreferencesSetting,
} from "@quieter/app/features/settings/components/preference-settings-panels";
import {
  SettingsNavigationRow,
  SettingsPageHeader,
  SettingsRows,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { SettingsAnchorsEnabled } from "@quieter/app/features/settings/components/use-settings-anchor";
import type { SettingsControlId } from "@quieter/app/features/settings/domain/settings-destination";
import { groupSettingsEntries } from "@quieter/app/features/settings/domain/settings-search";
import type {
  SettingsPageEntry,
  SettingsSearchEntry,
} from "@quieter/app/features/settings/domain/settings-search";
import type { ComponentType, ReactNode } from "react";

import {
  AutomaticLearningSetting,
  SafetyRetentionSetting,
} from "./ai-setting-rows";
import { StartOfWeekSetting, TimeFormatSetting } from "./date-time-settings";
import { UndoSendSetting } from "./sending-settings";

const insetRow = settingsSurfaceVariants({ variant: "insetRow" });

const SETTINGS_CONTROLS: Record<SettingsControlId, ComponentType> = {
  "allow-external-images": ExternalImagesSetting,
  "automatic-learning": () => <AutomaticLearningSetting className={insetRow} />,
  "character-shortcuts": CharacterShortcutsSetting,
  "cookie-and-analytics-preferences": PrivacyPreferencesSetting,
  "default-mailbox": DefaultMailboxSetting,
  "default-view": DefaultViewSetting,
  "include-sent-in-inbox": InboxContentsSetting,
  "keyboard-shortcuts": KeyboardShortcutsSetting,
  "label-style": LabelStyleSetting,
  "mail-layout": MailLayoutSetting,
  "mobile-done-action": MobileDoneActionSetting,
  "safety-retention": () => <SafetyRetentionSetting className={insetRow} />,
  "show-shortcut-hints": ShortcutHintsSetting,
  "start-of-week": StartOfWeekSetting,
  theme: ThemeSetting,
  "time-format": TimeFormatSetting,
  "undo-send": UndoSendSetting,
  workspace: StartupWorkspaceSetting,
  "workspace-shortcut": WorkspaceShortcutSetting,
};

const resultsTitle = (count: number, query: string) => {
  if (count === 0) {
    return `No results for “${query}”`;
  }
  return `${count} ${count === 1 ? "result" : "results"} for “${query}”`;
};

export const SettingsSearchResults = ({
  entries,
  footer,
  onOpen,
  query,
}: {
  entries: readonly SettingsSearchEntry[];
  footer?: ReactNode;
  onOpen: (entry: SettingsPageEntry) => void;
  query: string;
}) => (
  <SettingsAnchorsEnabled value={false}>
    <SettingsPageHeader title={resultsTitle(entries.length, query)}>
      {entries.length === 0 ? "Try a different word." : null}
    </SettingsPageHeader>
    {groupSettingsEntries(entries).map((group) => (
      <SettingsSection key={group.id} title={group.title}>
        <SettingsRows>
          {group.entries.map((entry) => {
            if (entry.control !== undefined) {
              const Control = SETTINGS_CONTROLS[entry.control];
              return <Control key={entry.control} />;
            }
            return (
              <SettingsNavigationRow
                description={entry.description}
                key={entry.id}
                onClick={() => {
                  onOpen(entry);
                }}
                title={entry.title}
              />
            );
          })}
        </SettingsRows>
      </SettingsSection>
    ))}
    {footer}
    <span aria-live="polite" className="sr-only">
      {resultsTitle(entries.length, query)}
    </span>
  </SettingsAnchorsEnabled>
);
