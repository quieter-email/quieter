"use client";

import { KeyboardIcon } from "@hugeicons/core-free-icons";
import { useKeyboardShortcuts } from "@quieter/app/features/hotkeys/components/keyboard-shortcuts-context";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import {
  LABEL_STYLE_OPTIONS,
  setLabelStyle,
  useLabelStyle,
} from "@quieter/app/features/settings/domain/label-style-setting";
import type { LabelStyle } from "@quieter/app/features/settings/domain/label-style-setting";
import {
  MAIL_LAYOUT_OPTIONS,
  setInboxContents,
  setMailLayout,
  useInboxContents,
  useMailLayout,
} from "@quieter/app/features/settings/domain/mail-layout-setting";
import {
  MOBILE_DONE_ACTION_OPTIONS,
  setMobileDoneAction,
  useMobileDoneAction,
} from "@quieter/app/features/settings/domain/mobile-done-action-setting";
import {
  setCharacterShortcutsEnabled,
  setShortcutHintsEnabled,
  useCharacterShortcutsEnabled,
  useShortcutHintsEnabled,
} from "@quieter/app/features/settings/domain/shortcut-hints-setting";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { Pill } from "@quieter/ui/pill";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { ThemePicker } from "@quieter/ui/theme-picker";

import { SettingsRow, SettingsRows, SettingsSection } from "./settings-layout";

export const AppearanceSettingsPanel = () => {
  const inboxContents = useInboxContents();
  const mailLayout = useMailLayout();
  const mobileDoneAction = useMobileDoneAction();
  const labelStyle = useLabelStyle();
  const shortcutHintsEnabled = useShortcutHintsEnabled();
  const characterShortcutsEnabled = useCharacterShortcutsEnabled();
  const { openKeyboardShortcuts } = useKeyboardShortcuts();
  return (
    <SettingsSection>
      <SettingsRows>
        <SettingsRow action={<ThemePicker />} anchor="theme" title="Theme" />
        <SettingsRow
          anchor="mail-layout"
          title="Mail layout"
          action={
            <Select
              items={MAIL_LAYOUT_OPTIONS}
              value={mailLayout}
              onValueChange={(value) => {
                const option = MAIL_LAYOUT_OPTIONS.find(
                  (item) => item.value === value
                );
                if (option) {
                  setMailLayout(option.value);
                }
              }}
            >
              <SelectTrigger
                aria-label="Mail layout"
                className="w-36"
                size="sm"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {MAIL_LAYOUT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        >
          Full view opens mail full width. Split view keeps your inbox beside
          the message. Small screens use full view.
        </SettingsRow>
        <SettingsRow
          anchor="include-sent-in-inbox"
          title="Include Sent in Inbox"
          action={
            <Switch
              aria-label="Include Sent in Inbox"
              checked={inboxContents === "inbox-and-sent"}
              onCheckedChange={(checked) => {
                setInboxContents(checked ? "inbox-and-sent" : "inbox");
              }}
              size="sm"
            >
              <SwitchThumb />
            </Switch>
          }
        >
          Show sent mail in each Inbox and All inboxes on this device. Sent
          stays available separately.
        </SettingsRow>
        <SettingsRow
          anchor="mobile-done-action"
          title="Mobile Done action"
          action={
            <Select
              items={MOBILE_DONE_ACTION_OPTIONS}
              value={mobileDoneAction}
              onValueChange={(value) => {
                if (value !== null) {
                  setMobileDoneAction(value);
                }
              }}
            >
              <SelectTrigger
                aria-label="Mobile Done action"
                className="w-36"
                size="sm"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {MOBILE_DONE_ACTION_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        >
          Applies to small touch screens on this device.
        </SettingsRow>
        <SettingsRow
          anchor="label-style"
          title="Label style"
          action={
            <Select
              items={LABEL_STYLE_OPTIONS}
              value={labelStyle}
              onValueChange={(value) => {
                const option = LABEL_STYLE_OPTIONS.find(
                  (item) => item.value === value
                );
                if (option) {
                  setLabelStyle(option.value);
                }
              }}
            >
              <SelectTrigger
                aria-label="Label style"
                className="w-36"
                size="sm"
              >
                <SelectValue>
                  {(value: LabelStyle) => (
                    <Pill chrome={value} shape="round" size="xs" tone="purple">
                      {
                        LABEL_STYLE_OPTIONS.find(
                          (option) => option.value === value
                        )?.label
                      }
                    </Pill>
                  )}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="end">
                {LABEL_STYLE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    <Pill
                      chrome={option.value}
                      shape="round"
                      size="xs"
                      tone="purple"
                    >
                      {option.label}
                    </Pill>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        >
          Choose how labels look on conversations on this device.
        </SettingsRow>
        <SettingsRow
          action={
            <Switch
              aria-label="Show shortcut hints"
              checked={shortcutHintsEnabled}
              id="shortcut-hints-toggle"
              onCheckedChange={setShortcutHintsEnabled}
              size="sm"
            >
              <SwitchThumb />
            </Switch>
          }
          anchor="show-shortcut-hints"
          title="Show shortcut hints"
        >
          Show keyboard shortcuts beside actions in menus, toolbars, and the
          sidebar on this device. Shortcuts still work when hints are hidden.
        </SettingsRow>
        <SettingsRow
          action={
            <Switch
              aria-label="Character shortcuts"
              checked={characterShortcutsEnabled}
              onCheckedChange={setCharacterShortcutsEnabled}
              size="sm"
            >
              <SwitchThumb />
            </Switch>
          }
          anchor="character-shortcuts"
          title="Character shortcuts"
        >
          Use letter, number, and punctuation shortcuts on this device.
          Shortcuts that use Ctrl, Command, or Alt stay available.
        </SettingsRow>
        <SettingsRow
          action={
            <Button
              onClick={openKeyboardShortcuts}
              size="sm"
              type="button"
              variant="outline"
            >
              <Icon aria-hidden icon={KeyboardIcon} />
              View
              <ShortcutHint
                className="ml-2"
                shortcutId="show-keyboard-shortcuts"
              />
            </Button>
          }
          anchor="keyboard-shortcuts"
          title="Keyboard shortcuts"
        />
      </SettingsRows>
    </SettingsSection>
  );
};
