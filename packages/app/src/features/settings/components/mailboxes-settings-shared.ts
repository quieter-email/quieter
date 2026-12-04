import type { MailboxGrantRole } from "@quieter/app/features/mailbox/components/mailbox-access-pill";
import { getSafeAuthReturnTo } from "@quieter/app/lib/return-to";

export const getSettingsReturnTo = (mailboxId = "", from?: string) => {
  const search = new URLSearchParams({ tab: "mailboxes" });
  if (mailboxId !== "") {
    search.set("mailboxId", mailboxId);
  }
  const destination = getSafeAuthReturnTo(from);
  if (destination !== undefined && destination !== "/") {
    search.set("from", destination);
  }
  return `/settings?${search}`;
};

export const parseMailboxGrantRole = (
  value: string
): MailboxGrantRole | null => {
  if (value === "manager" || value === "reader" || value === "responder") {
    return value;
  }
  return null;
};

export const mailboxGrantRoleOptions = [
  { label: "Reader", value: "reader" },
  { label: "Responder", value: "responder" },
  { label: "Manager", value: "manager" },
] as const;

export const mailboxGrantSelectItems = [
  { label: "No access", value: "none" },
  ...mailboxGrantRoleOptions,
];

export const getProviderLabel = (
  provider: string,
  accessMode?: string | null
) => {
  if (provider === "gmail") {
    return "Gmail";
  }
  if (provider === "managed") {
    return accessMode === "private" ? "Private mailbox" : "Shared inbox";
  }
  return "Send-only mailbox";
};

export const getMailboxDisplayTitle = (
  displayName: string | null | undefined,
  emailAddress: string
) => {
  const trimmed = displayName?.trim() ?? "";
  if (trimmed !== "") {
    return trimmed;
  }
  return emailAddress.startsWith("*@") ? emailAddress.slice(2) : emailAddress;
};

export const hasTrimmedDisplayName = (displayName: string | null | undefined) =>
  (displayName?.trim() ?? "") !== "";

export const runDetached = (task: () => Promise<void>): void => {
  void (async () => {
    try {
      await task();
    } catch {
      /* detached task failures are surfaced by the underlying operation */
    }
  })();
};
