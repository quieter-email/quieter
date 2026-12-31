import type { SettingsLocation } from "@quieter/app/route-search";

/** The page a nested settings page belongs to, or null for a page in the menu. */
export const settingsParent = (
  location: SettingsLocation
): Partial<SettingsLocation> | null => {
  const {
    agentKeyId,
    connectorProvider,
    divisionId,
    mailboxId,
    mailboxView,
    organizationId,
    organizationView,
    tab,
  } = location;
  if (tab === "connectors") {
    return connectorProvider === undefined ? null : { organizationId, tab };
  }
  if (tab === "mailboxes") {
    return mailboxView === "add" || mailboxId !== ""
      ? { organizationId, tab }
      : null;
  }
  if (tab !== "organization" || organizationId === "") {
    return null;
  }
  if (organizationView === "mailbox-defaults") {
    return { organizationId, tab: "mailboxes" };
  }
  if (
    (organizationView === "agent-inboxes" && agentKeyId !== "") ||
    (organizationView === "divisions" && divisionId !== "")
  ) {
    return { organizationId, organizationView, tab };
  }
  return null;
};
