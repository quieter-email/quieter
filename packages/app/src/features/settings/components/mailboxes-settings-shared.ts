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

export const getProviderLabel = (provider: string) => {
  if (provider === "gmail") {
    return "Gmail";
  }
  if (provider === "managed") {
    return null;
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
