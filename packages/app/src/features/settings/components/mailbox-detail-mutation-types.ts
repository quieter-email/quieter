import type { RouterInputs } from "@quieter/orpc";
import type { UseMutationResult } from "@tanstack/react-query";

export type SettingsMutation<TVariables> = {
  isPending: boolean;
  mutate: (
    variables: TVariables,
    options?: { onError?: (error: unknown) => void; onSettled?: () => void }
  ) => void;
};

export type ManagedMailboxUpdateInput = {
  displayName?: string;
  divisionId?: string | null;
  mailboxId: string;
};

export type ManagedMailboxPreferenceInput =
  RouterInputs["mail"]["setManagedMailboxPreference"];

export type ManagedMailboxAccessChangeInput =
  RouterInputs["mail"]["changeManagedMailboxAccess"];

export type MailboxAccessGrant = ManagedMailboxAccessChangeInput["grant"];

export type ManagedMailboxToggleInput = {
  enabled: boolean;
  mailboxId: string;
};

export const asSettingsMutation = <TVariables>(
  mutation: Pick<
    UseMutationResult<unknown, unknown, TVariables>,
    "isPending" | "mutate"
  >
): SettingsMutation<TVariables> => mutation;
