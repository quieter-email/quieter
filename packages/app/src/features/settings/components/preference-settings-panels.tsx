"use client";

import { CodeIcon } from "@hugeicons/core-free-icons";
import { ConsentPreferencesLink } from "@quieter/app/components/consent-preferences-link";
import { mailFeatures, selfHosted } from "@quieter/app/env";
import {
  isDemoModeAvailable,
  setDemoModeEnabled,
  useDemoModeEnabled,
} from "@quieter/app/features/settings/domain/demo-mode-setting";
import { useExternalImagesPreference } from "@quieter/app/features/settings/domain/external-images-setting";
import {
  setManagedDemoModeEnabled,
  useManagedDemoModeEnabled,
} from "@quieter/app/features/settings/domain/managed-demo-mode-setting";
import { supportsBrowserSettings } from "@quieter/app/features/settings/domain/settings-destination";
import { Icon } from "@quieter/ui/icon";
import { Switch, SwitchThumb } from "@quieter/ui/switch";

import { DateTimeSettings } from "./date-time-settings";
import { DefaultMailboxSections } from "./default-mailbox-setting";
import { SendingSettings } from "./sending-settings";
import {
  SettingsCard,
  SettingsRow,
  SettingsRows,
  SettingsSection,
  settingsSurfaceVariants,
} from "./settings-layout";

export const ExternalImagesSetting = () => {
  const externalImages = useExternalImagesPreference();
  return (
    <SettingsRow
      action={
        <Switch
          aria-label="Allow external images"
          checked={externalImages.enabled}
          className="shrink-0"
          disabled={!externalImages.canSet}
          size="sm"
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
      Loads external sender logos and message images for your account on this
      device. You can also load images for an individual message.
    </SettingsRow>
  );
};

export const PrivacyPreferencesSetting = () => (
  <SettingsRow
    action={<ConsentPreferencesLink variant="button" />}
    anchor="cookie-and-analytics-preferences"
    title="Cookie and analytics preferences"
  >
    Choose which optional cookies and measurement tools quieter may use in this
    browser.
  </SettingsRow>
);

export const PreferencesSettingsPanel = () => (
  <div className={settingsSurfaceVariants({ variant: "page" })}>
    <DefaultMailboxSections />
    <DateTimeSettings />
    {mailFeatures.deferredDelivery && <SendingSettings />}
    <SettingsSection title="Privacy and content">
      <SettingsRows>
        <ExternalImagesSetting />
        {!selfHosted && supportsBrowserSettings() && (
          <PrivacyPreferencesSetting />
        )}
      </SettingsRows>
    </SettingsSection>
  </div>
);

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
