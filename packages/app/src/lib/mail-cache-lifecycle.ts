import { getManagedMailboxSettingsQueryKey } from "@quieter/app/features/settings/components/managed-mailbox-settings-query";
import type { ThreadMessagesResult } from "@quieter/app/lib/mail";
import { mailCache } from "@quieter/app/lib/mail-cache";
import { clearRegisteredMailHtmlCaches } from "@quieter/app/lib/mail-html-cache-reset";
import { pendingMailMutations } from "@quieter/app/lib/mail-mutation-state";
import { disposeMailboxMutations } from "@quieter/app/lib/mail-mutations";
import {
  getThreadQueryKey,
  getThreadWithDetailsOptions,
} from "@quieter/app/lib/mail/thread-query";
import {
  getMailboxesQueryKey,
  subscribeToConfirmedMailboxes,
} from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import {
  getMailboxCacheRevocations,
  subscribeQuerySessionInvalidation,
} from "@quieter/app/lib/query-persister";
import { isOrganizationApiMailboxId } from "@quieter/mail/messages";
import { CancelledError, partialMatchKey } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { canPrefetchInBackground } from "./background-prefetch";

const threadSchema = z.object({
  messages: z.array(z.object({ id: z.string() })),
});
const mailboxAccessSchema = z.object({
  groups: z.array(
    z.object({ mailboxes: z.array(z.object({ id: z.string() })) })
  ),
});
const mailboxIdIndex = new Map([
  ["assistant-billing-access", 1],
  ["compose-draft", 2],
  ["correspondent-history", 3],
  ["gmail-labels", 1],
  ["label-organization", 1],
  ["label-suggestions", 1],
  ["mail-retained-conversation", 1],
  ["mailbox", 1],
  ["managed-label-counts", 1],
  ["managed-mail-rules", 1],
  ["message-attachment", 1],
  ["message-delivery", 1],
  ["message-delivery-list", 1],
  ["message-inline-attachments", 1],
  ["message-inspector", 2],
  ["message-thread", 2],
  ["messages", 1],
  ["recipient-suggestions", 3],
  ["reminder-suggestion", 1],
  ["reminders", 1],
  ["unread-inbox", 1],
  ["verification-codes", 1],
]);
const readAccessibleMailboxes = (data: unknown) => {
  const parsed = mailboxAccessSchema.safeParse(data);
  return parsed.success
    ? new Set(
        parsed.data.groups.flatMap(({ mailboxes }) =>
          mailboxes.map(({ id }) => id)
        )
      )
    : undefined;
};
type MailAccessLoss = { mailboxId: string; threadId?: string };
const accessLossListeners = new WeakMap<
  QueryClient,
  Set<(loss: MailAccessLoss) => void>
>();

export const subscribeMailboxAccessLoss = (
  client: QueryClient,
  listener: (loss: MailAccessLoss) => void
) => {
  const listeners = accessLossListeners.get(client) ?? new Set();
  listeners.add(listener);
  accessLossListeners.set(client, listeners);
  return () => {
    listeners.delete(listener);
  };
};
export type ThreadPreloadCandidate = {
  mailboxId: string;
  threadId: string;
  expectedMessage: NonNullable<
    Parameters<typeof getThreadWithDetailsOptions>[3]
  >;
};

type ThreadPreloader = {
  update: (candidates: readonly ThreadPreloadCandidate[]) => void;
  intent: (candidate: ThreadPreloadCandidate | null) => void;
  dispose: () => void;
};
const preloaders = new WeakMap<
  QueryClient,
  (owner: symbol) => ThreadPreloader
>();

const preloadAttachments = new WeakMap<QueryClient, Set<() => void>>();
export const THREAD_PRELOAD_LIMIT = 10;
const MAX_INACTIVE_THREADS = 40;
const INACTIVE_THREAD_BODY_BUDGET = 32 * 1024 * 1024;

export const attachThreadPreloader = (client: QueryClient): ThreadPreloader => {
  const attachmentOwner = Symbol("thread-preloader");
  let current: ThreadPreloader | undefined;
  let latest: readonly ThreadPreloadCandidate[] = [];
  const connect = () => {
    current?.dispose();
    current = preloaders.get(client)?.(attachmentOwner);
    current?.update(latest);
  };
  const attachments = preloadAttachments.get(client) ?? new Set();
  attachments.add(connect);
  preloadAttachments.set(client, attachments);
  connect();
  return {
    dispose: () => {
      attachments.delete(connect);
      current?.dispose();
      latest = [];
    },
    intent: (candidate) => {
      current?.intent(candidate);
    },
    update: (candidates) => {
      latest = candidates.slice(0, THREAD_PRELOAD_LIMIT);
      current?.update(latest);
    },
  };
};

export const bindMailCache = (client: QueryClient) => {
  let disposed = false;
  let pinned = new Set<string>();
  let owner: symbol | undefined;
  let candidates = new Map<string, ThreadPreloadCandidate>();
  let intent: ThreadPreloadCandidate | null = null;
  let intentTimer: ReturnType<typeof setTimeout> | undefined;
  let active = 0;
  let scheduled = false;
  const attempted = new Set<string>();
  const blockedMailboxes = new Set<string>();
  const revokedMailboxes = getMailboxCacheRevocations(client);
  const isPreloadBlocked = (mailboxId: string) =>
    revokedMailboxes.has(mailboxId) || blockedMailboxes.has(mailboxId);
  let accessibleMailboxes = readAccessibleMailboxes(
    client.getQueryData(getMailboxesQueryKey())
  );
  const removeMailboxAccess = (mailboxId: string) => {
    revokedMailboxes.add(mailboxId);
    disposeMailboxMutations(client, mailboxId);
    for (const [key, candidate] of candidates) {
      if (candidate.mailboxId === mailboxId) {
        candidates.delete(key);
      }
    }
    if (intent?.mailboxId === mailboxId) {
      clearTimeout(intentTimer);
      intent = null;
    }
    for (const listener of accessLossListeners.get(client) ?? []) {
      listener({ mailboxId });
    }
    // Keep an open settings observer attached while rechecking team administration access.
    void client.resetQueries({
      exact: true,
      queryKey: getManagedMailboxSettingsQueryKey(mailboxId),
    });
    const mailboxOperations = orpc.key({ input: { mailboxId } });
    client.removeQueries({
      predicate: ({ queryKey }) => {
        const [root] = queryKey;
        if (typeof root !== "string") {
          return partialMatchKey(queryKey, mailboxOperations);
        }
        const index = mailboxIdIndex.get(root);
        return index !== undefined && queryKey[index] === mailboxId;
      },
    });
    clearRegisteredMailHtmlCaches();
    void mailCache.removeMailbox(mailboxId);
  };
  const pump = async () => {
    scheduled = false;
    if (
      disposed ||
      typeof document === "undefined" ||
      typeof navigator === "undefined" ||
      document.visibilityState !== "visible" ||
      !navigator.onLine
    ) {
      return;
    }
    const fetching = client.isFetching({ queryKey: ["message-thread"] });
    if (active >= 3 || fetching >= 3) {
      return;
    }
    const intentional = intent;
    intent = null;
    const next =
      intentional && !isPreloadBlocked(intentional.mailboxId)
        ? [intentional]
        : [];
    if (canPrefetchInBackground() && active < 2 && fetching === active) {
      for (const [key, entry] of candidates) {
        if (!attempted.has(key) && !isPreloadBlocked(entry.mailboxId)) {
          next.push(entry);
        }
      }
    }
    const candidate = next.find((entry) => {
      const query = client.getQueryCache().find({
        queryKey: getThreadQueryKey(entry.mailboxId, entry.threadId),
      });
      return query?.isActive() !== true;
    });
    if (!candidate) {
      return;
    }
    const candidateKey = JSON.stringify([
      candidate.mailboxId,
      candidate.threadId,
      candidate.expectedMessage,
    ]);
    if (candidates.has(candidateKey)) {
      attempted.add(candidateKey);
    }
    active += 1;
    // oxlint-disable-next-line no-use-before-define -- Fill available capacity through the same queue.
    schedule();
    try {
      await client.query(
        getThreadWithDetailsOptions(
          candidate.mailboxId,
          candidate.threadId,
          true,
          candidate.expectedMessage,
          { prefetch: true }
        )
      );
    } catch (error) {
      if (error instanceof CancelledError) {
        attempted.delete(candidateKey);
      } else if (
        !(
          typeof error === "object" &&
          error !== null &&
          "status" in error &&
          error.status === 404
        )
      ) {
        blockedMailboxes.add(candidate.mailboxId);
      }
    }
    active -= 1;
    // oxlint-disable-next-line no-use-before-define -- Completion schedules the same bounded queue.
    schedule();
  };
  const schedule = () => {
    if (!scheduled && !disposed) {
      scheduled = true;
      queueMicrotask(() => {
        void pump();
      });
    }
  };
  const attach = (nextOwner: symbol): ThreadPreloader => {
    owner = nextOwner;
    candidates.clear();
    attempted.clear();
    blockedMailboxes.clear();
    intent = null;
    clearTimeout(intentTimer);
    return {
      dispose: () => {
        if (owner === nextOwner) {
          owner = undefined;
          candidates.clear();
          attempted.clear();
          intent = null;
          clearTimeout(intentTimer);
        }
      },
      intent: (candidate) => {
        if (owner !== nextOwner || disposed) {
          return;
        }
        clearTimeout(intentTimer);
        intent = null;
        if (candidate && !isPreloadBlocked(candidate.mailboxId)) {
          intentTimer = setTimeout(() => {
            intent = candidate;
            schedule();
          }, 200);
        }
      },
      update: (next) => {
        if (owner !== nextOwner || disposed) {
          return;
        }
        candidates = new Map(
          next
            .filter((entry) => !isPreloadBlocked(entry.mailboxId))
            .map((entry) => [
              JSON.stringify([
                entry.mailboxId,
                entry.threadId,
                entry.expectedMessage,
              ]),
              entry,
            ])
        );
        for (const key of attempted) {
          if (!candidates.has(key)) {
            attempted.delete(key);
          }
        }
        schedule();
      },
    };
  };
  preloaders.set(client, attach);
  for (const connect of preloadAttachments.get(client) ?? []) {
    connect();
  }
  globalThis.document?.addEventListener("visibilitychange", schedule);
  globalThis.window?.addEventListener("online", schedule);
  const connection =
    typeof navigator !== "undefined" && "connection" in navigator
      ? navigator.connection
      : null;
  if (connection instanceof EventTarget) {
    connection.addEventListener("change", schedule);
  }

  const cache = client.getQueryCache();
  let threadCacheScheduled = false;
  const scheduleThreadCacheReconciliation = () => {
    if (threadCacheScheduled) {
      return;
    }
    threadCacheScheduled = true;
    queueMicrotask(() => {
      if (disposed) {
        return;
      }
      const nextPinned = new Set<string>();
      const inactive = [];
      const pending = pendingMailMutations.get(client);
      let inactiveBytes = 0;
      for (const query of cache.findAll({ queryKey: ["message-thread"] })) {
        const data = client.getQueryData<ThreadMessagesResult>(query.queryKey);
        const [_root, _version, mailboxId] = query.queryKey;
        if (query.isActive()) {
          nextPinned.add(`quieter-cache-${query.queryHash}`);
          for (const { id } of data?.messages ?? []) {
            nextPinned.add(`body-${JSON.stringify([mailboxId, id])}`);
          }
        } else if (
          query.getObserversCount() === 0 &&
          query.state.fetchStatus === "idle" &&
          data !== undefined &&
          typeof mailboxId === "string" &&
          pending?.has(mailboxId) !== true
        ) {
          let bytes = 0;
          for (const { bodyHtml, bodyText } of data.messages) {
            bytes += 2 * ((bodyHtml?.length ?? 0) + (bodyText?.length ?? 0));
          }
          inactiveBytes += bytes;
          inactive.push({ bytes, query });
        }
      }
      for (const entry of pinned) {
        if (!nextPinned.has(entry)) {
          mailCache.protect(entry, false);
        }
      }
      for (const entry of nextPinned) {
        if (!pinned.has(entry)) {
          mailCache.protect(entry, true);
        }
      }
      pinned = nextPinned;
      if (
        inactive.length > MAX_INACTIVE_THREADS ||
        inactiveBytes > INACTIVE_THREAD_BODY_BUDGET
      ) {
        inactive.sort(
          (left, right) =>
            right.query.state.dataUpdatedAt - left.query.state.dataUpdatedAt
        );
        let kept = 0;
        let keptBytes = 0;
        for (const { bytes, query } of inactive) {
          if (
            kept === MAX_INACTIVE_THREADS ||
            keptBytes + bytes > INACTIVE_THREAD_BODY_BUDGET
          ) {
            cache.remove(query);
          } else {
            kept += 1;
            keptBytes += bytes;
          }
        }
      }
      threadCacheScheduled = false;
    });
  };
  scheduleThreadCacheReconciliation();

  const unsubscribe = cache.subscribe((event) => {
    const rawKey: unknown = event.query.queryKey;
    if (!Array.isArray(rawKey)) {
      return;
    }
    const key: readonly unknown[] = rawKey;
    if (
      key.length === 1 &&
      key[0] === "mailboxes" &&
      event.type === "updated" &&
      event.action.type === "success"
    ) {
      const next = readAccessibleMailboxes(event.query.state.data);
      if (next !== undefined) {
        const previous = accessibleMailboxes;
        accessibleMailboxes = next;
        for (const mailboxId of previous ?? []) {
          if (!next.has(mailboxId)) {
            removeMailboxAccess(mailboxId);
          }
        }
        for (const mailboxId of next) {
          if (previous?.has(mailboxId) !== true) {
            blockedMailboxes.delete(mailboxId);
          }
        }
      }
    }
    const index =
      typeof key[0] === "string" ? mailboxIdIndex.get(key[0]) : undefined;
    const mailboxId = index === undefined ? undefined : key[index];
    if (
      event.type === "updated" &&
      event.action.type === "error" &&
      typeof mailboxId === "string" &&
      (key[0] === "message-thread" ||
        key[0] === "mail-retained-conversation" ||
        key[0] === "messages" ||
        key[0] === "verification-codes" ||
        key[0] === "gmail-labels" ||
        key[0] === "label-organization" ||
        (isOrganizationApiMailboxId(mailboxId) &&
          (key[0] === "message-delivery" ||
            key[0] === "message-delivery-list" ||
            key[0] === "message-inline-attachments" ||
            key[0] === "message-inspector")))
    ) {
      const error: unknown = event.action.error;
      if (
        typeof error === "object" &&
        error !== null &&
        "status" in error &&
        ([401, 403].includes(Number(error.status)) ||
          ("data" in error &&
            z.object({ resource: z.literal("mailbox") }).safeParse(error.data)
              .success))
      ) {
        removeMailboxAccess(mailboxId);
        void (async () => {
          const manifest = { exact: true, queryKey: getMailboxesQueryKey() };
          await client.cancelQueries(manifest);
          if (!disposed) {
            await client.invalidateQueries(manifest);
          }
        })();
      } else if (
        typeof error === "object" &&
        error !== null &&
        "status" in error &&
        Number(error.status) === 404
      ) {
        void mailCache.removeItem(`quieter-cache-${event.query.queryHash}`);
        if (key[0] === "message-thread") {
          if (typeof key[3] === "string") {
            for (const listener of accessLossListeners.get(client) ?? []) {
              listener({ mailboxId, threadId: key[3] });
            }
          }
          clearRegisteredMailHtmlCaches();
          const thread = threadSchema.safeParse(event.query.state.data);
          if (thread.success) {
            for (const message of thread.data.messages) {
              void mailCache.removeItem(
                `body-${JSON.stringify([mailboxId, message.id])}`
              );
            }
          }
        }
      }
    }
    if (key[0] === "message-thread") {
      if (
        event.type === "observerAdded" ||
        event.type === "observerRemoved" ||
        event.type === "observerOptionsUpdated" ||
        event.type === "removed" ||
        (event.type === "updated" && event.query.state.fetchStatus === "idle")
      ) {
        scheduleThreadCacheReconciliation();
      }
      schedule();
    }
  });
  const unsubscribeSession = subscribeQuerySessionInvalidation(client, () => {
    disposed = true;
    clearTimeout(intentTimer);
  });
  const unsubscribeManifest = subscribeToConfirmedMailboxes(
    client,
    (manifest) => {
      if (!disposed) {
        for (const { mailboxes } of manifest.groups) {
          for (const { id } of mailboxes) {
            revokedMailboxes.delete(id);
          }
        }
      }
    }
  );
  return () => {
    disposed = true;
    candidates.clear();
    intent = null;
    clearTimeout(intentTimer);
    preloaders.delete(client);
    globalThis.document?.removeEventListener("visibilitychange", schedule);
    globalThis.window?.removeEventListener("online", schedule);
    if (connection instanceof EventTarget) {
      connection.removeEventListener("change", schedule);
    }
    unsubscribe();
    unsubscribeManifest();
    unsubscribeSession();
    for (const key of pinned) {
      mailCache.protect(key, false);
    }
  };
};
