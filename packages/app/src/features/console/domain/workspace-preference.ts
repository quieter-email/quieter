"use client";

import {
  useAccountPreferences,
  useUpdateAccountPreferences,
} from "../../settings/components/account-date-time-provider";

export const resolveWorkspace = (
  preference: "mail" | "console" | null | undefined,
  groups: readonly { mailboxes: readonly { provider: string }[] }[]
) => {
  if (preference) {
    return preference;
  }
  const mailboxes = groups.flatMap((group) => group.mailboxes);
  return mailboxes.length > 0 &&
    mailboxes.every((mailbox) => mailbox.provider === "api")
    ? "console"
    : "mail";
};

export const useWorkspacePreference = (userId: string) => {
  const preferences = useAccountPreferences(userId !== "");
  const mutation = useUpdateAccountPreferences("workspace-preference");
  return {
    error: preferences.error,
    home: preferences.data?.defaultWorkspace,
    isPending: preferences.isPending,
    isSaving: mutation.isPending,
    refetch: preferences.refetch,
    setHome: (defaultWorkspace: "mail" | "console") => {
      mutation.mutate({ defaultWorkspace });
    },
    setShowShortcut: (showWorkspaceShortcut: boolean) => {
      mutation.mutate({ showWorkspaceShortcut });
    },
    showShortcut: preferences.data?.showWorkspaceShortcut ?? false,
  };
};
