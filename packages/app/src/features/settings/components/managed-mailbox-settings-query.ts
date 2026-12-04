import { rpc } from "@quieter/app/lib/orpc";
import { queryOptions } from "@tanstack/react-query";

export const managedMailboxSettingsQueryKeyRoot = [
  "mail",
  "managed-mailbox-details",
] as const;

export const getManagedMailboxSettingsQueryKey = (mailboxId: string) =>
  [...managedMailboxSettingsQueryKeyRoot, mailboxId] as const;

export const managedMailboxSettingsQueryOptions = (mailboxId: string) =>
  queryOptions({
    queryFn: async ({ signal }) =>
      await rpc.mail.getManagedMailboxDetails({ mailboxId }, { signal }),
    queryKey: getManagedMailboxSettingsQueryKey(mailboxId),
    staleTime: 30_000,
  });
