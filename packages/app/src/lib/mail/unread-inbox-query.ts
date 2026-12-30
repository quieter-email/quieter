import { getDemoUnreadInboxThreadIds } from "@quieter/app/lib/gmail/demo-mail";
import type { CountedRows } from "@quieter/app/lib/mail/inbox-query/counted-rows";
import { getUnreadInboxQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import { getManagedDemoUnreadInboxThreadIds } from "@quieter/app/lib/managed-mail/demo-managed-mail";
import { rpc } from "@quieter/app/lib/orpc";
import { queryPersister } from "@quieter/app/lib/query-persister";
import {
  isManagedSandboxMailboxId,
  isSandboxMailboxId,
} from "@quieter/app/lib/sandbox-mailbox";
import { queryOptions } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

const BATCH_WINDOW_MS = 10;
const BATCH_LIMIT = 100;
const REFETCH_INTERVAL_MS = 1000 * 60 * 30;
const STALE_MS = 1000 * 60;

type UnreadRequest = ReturnType<typeof Promise.withResolvers<CountedRows>> & {
  mailboxId: string;
};

const batches = new WeakMap<QueryClient, UnreadRequest[]>();

const fetchBatch = async (requests: readonly UnreadRequest[]) => {
  try {
    const results = await rpc.mail.listUnreadInboxThreads({
      mailboxIds: [...new Set(requests.map(({ mailboxId }) => mailboxId))],
    });
    const unreadByMailbox = new Map(
      results.map(({ mailboxId, unread }) => [mailboxId, unread])
    );
    for (const { mailboxId, reject, resolve } of requests) {
      const unread = unreadByMailbox.get(mailboxId);
      if (unread) {
        resolve(unread);
      } else {
        // Failing keeps the last known count on screen.
        reject(new Error("Unread conversations are unavailable."));
      }
    }
  } catch (error) {
    for (const { reject } of requests) {
      reject(error);
    }
  }
};

const requestUnreadInbox = async (client: QueryClient, mailboxId: string) => {
  const request = { ...Promise.withResolvers<CountedRows>(), mailboxId };
  const batch = batches.get(client);
  if (batch !== undefined && batch.length < BATCH_LIMIT) {
    batch.push(request);
  } else {
    const requests = [request];
    batches.set(client, requests);
    setTimeout(() => {
      if (batches.get(client) === requests) {
        batches.delete(client);
      }
      void fetchBatch(requests);
    }, BATCH_WINDOW_MS);
  }
  return await request.promise;
};

/** Each mailbox has its own entry so one mailbox can roll back alone. */
export const unreadInboxQueryOptions = (mailboxId: string) =>
  queryOptions<CountedRows>({
    networkMode: "offlineFirst",
    persister: isSandboxMailboxId(mailboxId)
      ? undefined
      : queryPersister.persisterFn,
    queryFn: async ({ client, signal }) => {
      if (isSandboxMailboxId(mailboxId)) {
        return {
          ids: isManagedSandboxMailboxId(mailboxId)
            ? getManagedDemoUnreadInboxThreadIds()
            : getDemoUnreadInboxThreadIds(mailboxId),
          more: false,
        };
      }
      const unread = await requestUnreadInbox(client, mailboxId);
      signal.throwIfAborted();
      return unread;
    },
    queryKey: getUnreadInboxQueryKey(mailboxId),
    refetchInterval: REFETCH_INTERVAL_MS,
    refetchIntervalInBackground: false,
    refetchOnReconnect: true,
    refetchOnWindowFocus: true,
    staleTime: STALE_MS,
  });
