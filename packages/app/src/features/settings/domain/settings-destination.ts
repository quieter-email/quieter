import type { OrganizationSettingsView } from "@quieter/app/features/settings/domain/organization-settings-view";
import type { SettingsTab } from "@quieter/app/features/settings/domain/settings-tab";
import type { ConsoleView } from "@quieter/app/route-search";
import { appRuntime } from "@quieter/app/runtime";
import type { RouterOutputs } from "@quieter/orpc";

type Mailbox =
  RouterOutputs["mail"]["listMailboxes"]["groups"][number]["mailboxes"][number];

export type MailboxSettingsSection = "email-apps" | "intelligence";

export type SettingsSectionId =
  | MailboxSettingsSection
  | "allow-external-images"
  | "character-shortcuts"
  | "cookie-and-analytics-preferences"
  | "default-mailbox"
  | "default-view"
  | "include-sent-in-inbox"
  | "keyboard-shortcuts"
  | "label-style"
  | "mail-layout"
  | "mobile-done-action"
  | "show-shortcut-hints"
  | "start-of-week"
  | "theme"
  | "time-format"
  | "undo-send"
  | "usage"
  | "workspace"
  | "workspace-shortcut";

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
    console: true,
    requiresOrganizationUpdate: true,
    title: "Domains",
    view: "domains",
  },
  {
    requiresOrganizationUpdate: true,
    title: "Mailbox activity",
    view: "delivery",
  },
  {
    console: true,
    requiresOrganizationUpdate: true,
    title: "Blocked recipients",
    view: "suppressions",
  },
  { title: "Usage & limits", view: "billing" },
  {
    console: true,
    requiresOrganizationUpdate: true,
    title: "API keys",
    view: "api-keys",
  },
] as const satisfies readonly {
  console?: boolean;
  requiresOrganizationUpdate?: boolean;
  title: string;
  view: OrganizationSettingsView;
}[];

export const canAccessTeamSettingsView = (
  view: OrganizationSettingsView | ConsoleView | "mailboxes" | undefined,
  canUpdateOrganization: boolean
) =>
  canUpdateOrganization ||
  !TEAM_SETTINGS_NAV.some(
    (item) => item.view === view && "requiresOrganizationUpdate" in item
  );

export const supportsBrowserSettings = () => appRuntime.platform !== "desktop";

export const canAccessMailboxSettingsSection = (
  mailbox: Pick<Mailbox, "grantRole" | "provider">,
  section: MailboxSettingsSection
) => {
  if (section === "email-apps") {
    return mailbox.provider === "managed" && supportsBrowserSettings();
  }
  return (
    mailbox.provider === "gmail" ||
    (mailbox.provider === "managed" && mailbox.grantRole === "manager")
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
  connectorProvider: undefined,
  domainId: "",
  mailboxId: destination.mailboxId ?? "",
  mailboxView: "list" as const,
  organizationId: destination.organizationId ?? teamId,
  organizationView: destination.organizationView ?? "overview",
  section: destination.section ?? "",
  tab: destination.tab,
});
