"use client";

import { CodeIcon, KeyboardIcon } from "@hugeicons/core-free-icons";
import { ConsentPreferencesLink } from "@quieter/app/components/consent-preferences-link";
import { useKeyboardShortcuts } from "@quieter/app/features/hotkeys/components/keyboard-shortcuts-context";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import {
  isDemoModeAvailable,
  setDemoModeEnabled,
  useDemoModeEnabled,
} from "@quieter/app/features/settings/domain/demo-mode-setting";
import { useExternalImagesPreference } from "@quieter/app/features/settings/domain/external-images-setting";
import {
  MAIL_LAYOUT_OPTIONS,
  setMailLayout,
  useMailLayout,
} from "@quieter/app/features/settings/domain/mail-layout-setting";
import {
  setManagedDemoModeEnabled,
  useManagedDemoModeEnabled,
} from "@quieter/app/features/settings/domain/managed-demo-mode-setting";
import { supportsCookiePreferences } from "@quieter/app/features/settings/domain/settings-destination";
import {
  setCharacterShortcutsEnabled,
  setShortcutHintsEnabled,
  useCharacterShortcutsEnabled,
  useShortcutHintsEnabled,
} from "@quieter/app/features/settings/domain/shortcut-hints-setting";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { ThemePicker } from "@quieter/ui/theme-picker";

import { DateTimeSettings } from "./date-time-settings";
import { DefaultMailboxSetting } from "./default-mailbox-setting";
import { SendingSettings } from "./sending-settings";
import {
  SettingsCard,
  SettingsRow,
  SettingsRows,
  SettingsSection,
  settingsSurfaceVariants,
} from "./settings-layout";

export const PreferencesSettingsPanel = () => {
  const mailLayout = useMailLayout();
  const shortcutHintsEnabled = useShortcutHintsEnabled();
  const characterShortcutsEnabled = useCharacterShortcutsEnabled();
  const externalImages = useExternalImagesPreference();
  const { openKeyboardShortcuts } = useKeyboardShortcuts();
  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <DefaultMailboxSetting />
      <DateTimeSettings />
      <SendingSettings />
      <SettingsSection title="Appearance">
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
            Show keyboard shortcuts beside buttons and sidebar items on this
            device. Shortcuts still work when hints are hidden.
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
                <Icon
                  aria-hidden

                  icon={KeyboardIcon}
                />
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
      <SettingsSection title="Privacy and content">
        <SettingsRows>
          <SettingsRow
            action={
              <Switch
                aria-label="Allow external images"
                checked={externalImages.enabled}
                className="shrink-0"
                disabled={!externalImages.canSet}
                size="sm"
                id="external-images-toggle"
                onCheckedChange={(enabled) => {
                  externalImages.setEnabled(enabled);
                }}
              >
                <SwitchThumb />
              </Switch>
            }
            anchor="allow-external-images"
            title="Allow external images"
          >
            Loads external sender logos and message images for your account on
            this device. You can also load images for an individual message.
          </SettingsRow>
          {supportsCookiePreferences() && (
            <SettingsRow
              action={<ConsentPreferencesLink variant="button" />}
              anchor="cookie-and-analytics-preferences"
              title="Cookie and analytics preferences"
            >
              Choose which optional cookies and measurement tools quieter may
              use in this browser.
            </SettingsRow>
          )}
        </SettingsRows>
      </SettingsSection>
    </div>
  );
};

export const DevelopmentSettingsPanel = () => {
  const demoModeEnabled = useDemoModeEnabled();
  const managedDemoModeEnabled = useManagedDemoModeEnabled();

  if (!isDemoModeAvailable()) {
    return null;
  }

  return (
    <SettingsSection title="Demo mailboxes">
      <SettingsRows>
        <SettingsRow
          action={
            <Switch
              checked={demoModeEnabled}
              className="shrink-0"
              size="sm"
              id="demo-mode-toggle"
              onCheckedChange={setDemoModeEnabled}
            >
              <SwitchThumb />
            </Switch>
          }
          title="Gmail demo mailbox"
        >
          Replace real mailbox data with local Gmail demo messages while
          developing.
        </SettingsRow>
        <SettingsRow
          action={
            <Switch
              checked={managedDemoModeEnabled}
              className="shrink-0"
              size="sm"
              id="managed-demo-mode-toggle"
              onCheckedChange={setManagedDemoModeEnabled}
            >
              <SwitchThumb />
            </Switch>
          }
          title="Managed demo mailbox"
        >
          Replace real mailbox data with local managed-mail fixtures: labels,
          threads, and inbox states. Nothing is sent for real.
        </SettingsRow>
      </SettingsRows>
    </SettingsSection>
  );
};

export const DevelopmentSettingsUnavailable = () => (
  <SettingsSection title="Development">
    <SettingsCard>
      <div className={settingsSurfaceVariants({ variant: "body" })}>
        <div className="flex items-start gap-3">
          <Icon aria-hidden tone="muted" className="mt-0.5" icon={CodeIcon} />
          <p className="text-body text-muted-fg">
            Local demo mailbox options are only available in development builds.
          </p>
        </div>
      </div>
    </SettingsCard>
  </SettingsSection>
);
