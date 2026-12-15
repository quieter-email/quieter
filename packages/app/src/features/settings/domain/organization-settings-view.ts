export const ORGANIZATION_SETTINGS_VIEWS = [
  "overview",
  "members",
  "mailbox-defaults",
  "divisions",
  "domains",
  "api-keys",
  "agent-inboxes",
  "suppressions",
  "delivery",
  "billing",
  "danger",
] as const;
export type OrganizationSettingsView =
  (typeof ORGANIZATION_SETTINGS_VIEWS)[number];
