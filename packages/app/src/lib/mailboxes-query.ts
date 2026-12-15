import { rpc } from "@quieter/app/lib/orpc";
import { queryPersister } from "@quieter/app/lib/query-persister";
import type { RouterOutputs } from "@quieter/orpc";
import {
  MAILBOX_ACCOUNT_HEALTH_CHECK_INTERVAL_MS,
  MAILBOX_METADATA_STALE_MS,
  mailboxRefreshOptions,
} from "@quieter/orpc-client/query";
import { queryOptions } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

type MailboxManifest = RouterOutputs["mail"]["listMailboxes"];
const mailboxManifestListeners = new WeakMap<
  QueryClient,
  (manifest: MailboxManifest) => void
>();

export const subscribeToConfirmedMailboxes = (
  client: QueryClient,
  listener: (manifest: MailboxManifest) => void
) => {
  mailboxManifestListeners.set(client, listener);
  return () => {
    if (mailboxManifestListeners.get(client) === listener) {
      mailboxManifestListeners.delete(client);
    }
  };
};

export const optimisticallyUpdateMailbox = <T>(
  client: QueryClient,
  queryKey: readonly string[],
  update: (data: T) => T
) => {
  const previous = client.getQueryData<T>(queryKey);
  if (previous === undefined) {
    return null;
  }
  const optimistic = client.setQueryData<T>(queryKey, update(previous));
  const revision = client.getQueryState(queryKey)?.dataUpdateCount;

  return () => {
    // A refresh or access revocation supersedes the optimistic write.
    const current = client.getQueryState(queryKey);
    if (
      current &&
      current.data === optimistic &&
      current.dataUpdateCount === revision
    ) {
      client.setQueryData(queryKey, previous);
    }
  };
};

export const getMailboxesQueryKey = () => ["mailboxes"] as const;
export const getMailboxSelectionQueryKey = ({
  isDemoMode,
  isEmptyPreviewPersona,
  isManagedDemoMode,
}: {
  isDemoMode: boolean;
  isEmptyPreviewPersona: boolean;
  isManagedDemoMode: boolean;
}) => {
  if (isEmptyPreviewPersona) {
    return [...getMailboxesQueryKey(), "sandbox", "empty"] as const;
  }
  if (isManagedDemoMode) {
    return [...getMailboxesQueryKey(), "sandbox", "managed"] as const;
  }
  if (isDemoMode) {
    return [...getMailboxesQueryKey(), "sandbox", "gmail"] as const;
  }
  return getMailboxesQueryKey();
};
export const getGmailUnreadCountsQueryKey = () =>
  ["gmail-unread-counts"] as const;

export const mailboxesQueryOptions = (enabled = true) =>
  queryOptions<MailboxManifest>({
    enabled,
    networkMode: "offlineFirst",
    persister: queryPersister.persisterFn,
    queryFn: async ({ client, signal }) => {
      const manifest = await rpc.mail.listMailboxes(undefined, { signal });
      signal.throwIfAborted();
      mailboxManifestListeners.get(client)?.(manifest);
      return manifest;
    },
    queryKey: getMailboxesQueryKey(),
    ...mailboxRefreshOptions,
  });

export const gmailUnreadCountsQueryOptions = (enabled = true) =>
  queryOptions<RouterOutputs["mail"]["listGmailUnreadCounts"]>({
    enabled,
    networkMode: "offlineFirst",
    persister: queryPersister.persisterFn,
    queryFn: async ({ client, signal }) => {
      const counts = await rpc.mail.listGmailUnreadCounts(undefined, {
        signal,
      });
      if (counts.every((record) => record.unreadNonSpamCount !== null)) {
        return counts;
      }
      const previous = client.getQueryData<
        RouterOutputs["mail"]["listGmailUnreadCounts"]
      >(getGmailUnreadCountsQueryKey());
      const previousCounts = new Map(
        previous?.map(({ mailboxId, unreadNonSpamCount }) => [
          mailboxId,
          unreadNonSpamCount,
        ])
      );
      return counts.map((record) => ({
        ...record,
        unreadNonSpamCount:
          record.unreadNonSpamCount ??
          previousCounts.get(record.mailboxId) ??
          null,
      }));
    },
    queryKey: getGmailUnreadCountsQueryKey(),
    refetchInterval: MAILBOX_ACCOUNT_HEALTH_CHECK_INTERVAL_MS,
    refetchIntervalInBackground: false,
    refetchOnReconnect: true,
    refetchOnWindowFocus: true,
    staleTime: MAILBOX_METADATA_STALE_MS,
  });
