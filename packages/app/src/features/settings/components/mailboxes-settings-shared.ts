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
