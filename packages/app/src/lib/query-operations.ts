const queryOperations = new Set([
  "accountPreferences",
  "agentInboxes",
  "agent-inboxes",
  "ai",
  "auth",
  "billing",
  "booking-guest-result",
  "booking-guest-submit",
  "booking-guest-view",
  "calendar",
  "chat",
  "compose-draft",
  "connectors",
  "correspondentHistory",
  "first-run",
  "gmail-labels",
  "label-organization",
  "label-suggestions",
  "mail",
  "mailAgent",
  "mailDomains",
  "mailSnippets",
  "mail-domains",
  "mail-retained-conversation",
  "mailbox",
  "mailboxes",
  "managed-label-counts",
  "managed-mail-rules",
  "message-inspector",
  "message-thread",
  "messages",
  "onboarding",
  "operations",
  "organization",
  "organization-api-keys",
  "organization-mail-usage",
  "organizationMailUsage",
  "profile-picture",
  "profilePictures",
  "reminder-mutation",
  "reminder-notifications",
  "reminder-suggestion",
  "reminders",
  "scheduledSends",
  "search",
  "session",
  "unread-inbox",
  "verification-codes",
]);

export const isQueryOperation = (value: unknown): value is string =>
  typeof value === "string" && queryOperations.has(value);

export const queryOperation = (key: readonly unknown[] | undefined) => {
  const root = key?.[0];
  if (root === "booking-guest") {
    const action = key?.[2];
    if (action === "view" || action === "submit" || action === "result") {
      return `booking-guest-${action}`;
    }
  }
  const namespace: unknown = Array.isArray(root) ? root[0] : root;
  return isQueryOperation(namespace) ? namespace : undefined;
};
