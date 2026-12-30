import {
  settingsTeamSection,
  TEAM_SETTINGS_NAV,
} from "@quieter/app/features/settings/domain/settings-destination";
import { SETTINGS_TITLES } from "@quieter/app/features/settings/domain/settings-navigation";
import type { SettingsLocation } from "@quieter/app/route-search";
import { connectorDisplayNames } from "@quieter/orpc/connector-contracts";

/** The title a page will set, so the header is right before the page loads. */
export const settingsTitle = (
  {
    connectorProvider,
    mailboxId,
    mailboxView,
    organizationId,
    organizationView,
    tab,
  }: SettingsLocation,
  mailboxTitle: string | undefined
) => {
  if (tab === "connectors" && connectorProvider !== undefined) {
    return connectorDisplayNames[connectorProvider];
  }
  if (tab === "mailboxes") {
    if (mailboxView === "add") {
      return "Add mailbox";
    }
    return mailboxId === "" ? SETTINGS_TITLES[tab] : (mailboxTitle ?? "");
  }
  if (tab !== "organization") {
    return SETTINGS_TITLES[tab];
  }
  if (organizationId === "") {
    return "Teams";
  }
  if (organizationView === "mailbox-defaults") {
    return "Mailbox defaults";
  }
  if (organizationView === "members") {
    return "Members";
  }
  return (
    TEAM_SETTINGS_NAV.find(
      ({ view }) => view === settingsTeamSection(organizationView)
    )?.title ?? SETTINGS_TITLES[tab]
  );
};

/** Whether a page starts with a line of text under its title. */
export const settingsHasIntro = ({
  organizationId,
  organizationView,
  tab,
}: SettingsLocation) =>
  tab === "billing" ||
  tab === "connectors" ||
  tab === "mailboxes" ||
  (tab === "organization" &&
    organizationId !== "" &&
    organizationView !== "overview" &&
    organizationView !== "billing");
