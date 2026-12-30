import { mailFeatures } from "@quieter/app/env";
import type { OrganizationSettingsView } from "@quieter/app/features/settings/domain/organization-settings-view";
import type { SettingsTab } from "@quieter/app/features/settings/domain/settings-tab";
import { appRuntime } from "@quieter/app/runtime";
import type { RouterOutputs } from "@quieter/orpc";

type Mailbox =
  RouterOutputs["mail"]["listMailboxes"]["groups"][number]["mailboxes"][number];

export type MailboxSettingsSection = "email-apps" | "intelligence";

/** Settings that search shows as working controls instead of links. */
export type SettingsControlId =
  | "allow-external-images"
  | "automatic-learning"
  | "character-shortcuts"
  | "cookie-and-analytics-preferences"
  | "default-mailbox"
  | "default-view"
  | "include-sent-in-inbox"
  | "keyboard-shortcuts"
  | "label-style"
  | "mail-layout"
  | "mobile-done-action"
  | "safety-retention"
  | "show-shortcut-hints"
  | "start-of-week"
  | "theme"
  | "time-format"
  | "undo-send"
  | "workspace"
  | "workspace-shortcut";

export type SettingsSectionId =
  | MailboxSettingsSection
  | SettingsControlId
  | "usage";

export type SettingsDestination = {
  tab: SettingsTab;
  organizationView?: OrganizationSettingsView;
  mailboxId?: string;
  organizationId?: string;
  section?: SettingsSectionId;
};

export const TEAM_SETTINGS_NAV = [
  { title: "General", view: "overview" },
  { title: "Members & invitations", view: "members" },
  { title: "Divisions", view: "divisions" },
  {
    title: "Mailbox activity",
    view: "delivery",
  },
  { title: "Usage & limits", view: "billing" },
  {
    requiresOrganizationUpdate: true,
    title: "Agent inboxes",
    view: "agent-inboxes",
  },
] as const satisfies readonly {
  requiresOrganizationUpdate?: boolean;
  title: string;
  view: OrganizationSettingsView;
}[];

export const supportsSettingsTab = (tab: SettingsTab) => {
  if (tab === "billing") {
    return mailFeatures.billing;
  }
  if (tab === "connectors" || tab === "ai") {
    return mailFeatures.assistant;
  }
  return true;
};

export const supportsTeamSettingsView = (
  view: OrganizationSettingsView | undefined
) =>
  (mailFeatures.managed && view !== "billing" && view !== "agent-inboxes") ||
  (view === "billing" && mailFeatures.billing) ||
  (view === "agent-inboxes" && mailFeatures.assistant) ||
  view === undefined ||
  view === "overview" ||
  view === "members" ||
  view === "divisions" ||
  view === "danger";

export const canAccessTeamSettingsView = (
  view: OrganizationSettingsView | undefined,
  canUpdateOrganization: boolean
) =>
  supportsTeamSettingsView(view) &&
  (canUpdateOrganization ||
    !TEAM_SETTINGS_NAV.some(
      (item) => item.view === view && "requiresOrganizationUpdate" in item
    ));

export const supportsBrowserSettings = () => appRuntime.platform !== "desktop";

export const canAccessMailboxSettingsSection = (
  mailbox: Pick<Mailbox, "grantRole" | "provider">,
  section: MailboxSettingsSection
) => {
  if (section === "email-apps") {
    return (
      mailFeatures.managed &&
      mailbox.provider === "managed" &&
      supportsBrowserSettings()
    );
  }
  return (
    mailFeatures.assistant &&
    (mailbox.provider === "gmail" ||
      (mailbox.provider === "managed" && mailbox.grantRole === "manager"))
  );
};

export const settingsTeamSection = (view: OrganizationSettingsView) => {
  if (view === "danger") {
    return "overview";
  }
  return view;
};

export const settingsDestinationSearch = (
  destination: SettingsDestination,
  teamId: string
) => ({
  agentKeyId: "",
  connectorProvider: undefined,
  domainId: "",
  mailboxId: destination.mailboxId ?? "",
  mailboxView: "list" as const,
  organizationId: destination.organizationId ?? teamId,
  organizationView: destination.organizationView ?? "overview",
  section: destination.section ?? "",
  tab: destination.tab,
});
