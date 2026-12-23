import { managedMailboxSettingsQueryKeyRoot } from "@quieter/app/features/settings/components/managed-mailbox-settings-query";
import { isExpectedClientError } from "@quieter/app/lib/client-error-reporting";
import type { ListMessagesPageResult } from "@quieter/app/lib/mail";
import { subscribeToMailMutationCatchUp } from "@quieter/app/lib/mail-mutations";
import {
  liveMailboxChangeVersions,
  syncCachedMailboxWindows,
} from "@quieter/app/lib/mail/inbox-query/sync";
import {
  getGmailUnreadCountsQueryKey,
  getMailboxesQueryKey,
  mailboxesQueryOptions,
} from "@quieter/app/lib/mailboxes-query";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import { appRuntime } from "@quieter/app/runtime";
import type { ReminderNotificationEvent } from "@quieter/app/runtime";
import {
  ACCOUNT_PREFERENCES_UPDATE_SCOPE,
  MAILBOX_ACCESS_UPDATE_SCOPE,
  mailUpdateSchema,
} from "@quieter/mail/updates";
import type { MailUpdate } from "@quieter/mail/updates";
import * as Sentry from "@sentry/react";
import type { QueryClient } from "@tanstack/react-query";
import { partialMatchKey } from "@tanstack/react-query";
import { useEffect } from "react";

const RECOVERY_POLL_INTERVAL_MS = 60_000;
const HEALTHY_SOCKET_RECOVERY_INTERVAL_MS = 5 * 60_000;
const HIDDEN_TAB_GRACE_MS = 30_000;
const SOCKET_STALE_TIMEOUT_MS = 90_000;

export const connectMailUpdates = (queryClient: QueryClient) => {
  let disposed = false;
  let suspended = true;
  let socket: WebSocket | undefined;
  let connecting = false;
  let handshake: AbortController | undefined;
  let generation = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let openTimer: ReturnType<typeof setTimeout> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let codeRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  let lastSocketActivityAt = 0;
  let lastFullRecoveryAt = 0;
  let reconnectDelay = 1000;
  let refreshing = false;
  let refreshingCodes = false;
  const pendingCodeMailboxes = new Set<string>();
  const pending = new Map<
    string,
    {
      localThreadIds: Set<string>;
      types: Set<MailUpdate["type"]>;
      version?: string | null;
      revision?: string;
      threadIds: Set<string> | null;
    }
  >();
  const seen = new Set<string>();
  const reminderWatermarks = new Map<string, number>();
  const deferredReminders = new Set<string>();
  let recoveringReminders = false;
  const notifyReminder = async (
    mailboxId: string,
    reminderId: string,
    scheduleVersion: number,
    eventId: string
  ) => {
    const native = appRuntime.reminderNotifications;
    if (!native || disposed) {
      return;
    }
    try {
      if ((await native.getStatus()) !== "enabled") {
        return;
      }
      if (!disposed) {
        const result = await native.show({
          id: eventId,
          mailboxId,
          reminderId,
          scheduleVersion,
        });
        if (result === "inactive") {
          deferredReminders.add(mailboxId);
        }
      }
    } catch (error) {
      if (!disposed && !isExpectedClientError(error)) {
        Sentry.captureException(error, {
          tags: { boundary: "reminder-notification" },
        });
      }
    }
  };
  const recoverReminderNotifications = async (retryOnly = false) => {
    const native = appRuntime.reminderNotifications;
    if (!native || disposed || recoveringReminders) {
      return;
    }
    recoveringReminders = true;
    try {
      if ((await native.getStatus()) !== "enabled" || disposed) {
        return;
      }
      const mailboxIds = new Set(deferredReminders);
      if (!retryOnly) {
        for (const query of queryClient.getQueryCache().findAll({
          predicate: ({ queryKey }) =>
            queryKey[0] === "reminders" && queryKey[2] === "remote",
        })) {
          mailboxIds.add(String(query.queryKey[1]));
        }
      }
      for (const mailboxId of mailboxIds) {
        if (disposed || suspended) {
          return;
        }
        // Consume before fetching so a live hint during recovery queues another pass.
        const retrying = deferredReminders.delete(mailboxId);
        try {
          let cursor: string | undefined;
          let checkpoint: string | undefined;
          let delivered = true;
          // Keep a short overlap for reminders that commit out of order.
          const firedSince = new Date(
            Math.max(0, (reminderWatermarks.get(mailboxId) ?? 0) - 60_000)
          ).toISOString();
          do {
            const page = await rpc.reminders.list({
              cursor,
              firedSince,
              mailboxId,
              view: "active",
            });
            if (disposed) {
              return;
            }
            checkpoint ??= page.notificationCheckpoint;
            const events: ReminderNotificationEvent[] = [];
            for (const reminder of page.items) {
              if (reminder.status !== "active" || reminder.firedAt === null) {
                continue;
              }
              events.push({
                id: crypto.randomUUID(),
                mailboxId,
                reminderId: reminder.id,
                scheduleVersion: reminder.scheduleVersion,
                ...(reminder.target.kind === "thread"
                  ? { threadId: reminder.target.threadId }
                  : {}),
              });
            }
            if (events.length > 0 && !(await native.showBatch(events))) {
              delivered = false;
              break;
            }
            if (disposed) {
              return;
            }
            cursor = page.nextCursor ?? undefined;
          } while (cursor !== undefined);
          if (!delivered) {
            deferredReminders.add(mailboxId);
            if (disposed || (await native.getStatus()) !== "enabled") {
              return;
            }
            continue;
          }
          if (checkpoint !== undefined && !deferredReminders.has(mailboxId)) {
            reminderWatermarks.set(mailboxId, Date.parse(checkpoint));
          }
        } catch (error) {
          const code =
            error instanceof Error && "code" in error ? error.code : undefined;
          if (code === "CONFLICT") {
            deferredReminders.add(mailboxId);
            continue;
          }
          if (
            retrying &&
            code !== "UNAUTHORIZED" &&
            code !== "FORBIDDEN" &&
            code !== "NOT_FOUND"
          ) {
            deferredReminders.add(mailboxId);
          }
          if (!disposed && !isExpectedClientError(error)) {
            Sentry.captureException(error, {
              tags: { boundary: "reminder-reconnect" },
            });
          }
        }
      }
    } catch (error) {
      if (!disposed && !isExpectedClientError(error)) {
        Sentry.captureException(error, {
          tags: { boundary: "reminder-reconnect" },
        });
      }
    } finally {
      recoveringReminders = false;
    }
  };

  const refreshCodes = async () => {
    codeRefreshTimer = undefined;
    if (
      refreshingCodes ||
      disposed ||
      suspended ||
      pendingCodeMailboxes.size === 0
    ) {
      return;
    }
    const mailboxIds = new Set(pendingCodeMailboxes);
    pendingCodeMailboxes.clear();
    const filters = {
      predicate: ({ queryKey }: { queryKey: readonly unknown[] }) =>
        queryKey[0] === "verification-codes" &&
        (mailboxIds.has("*") || mailboxIds.has(String(queryKey[1]))),
    };
    if (
      queryClient.getQueryCache().findAll({ ...filters, type: "active" })
        .length === 0
    ) {
      return;
    }
    refreshingCodes = true;
    try {
      await queryClient.cancelQueries(filters);
      if (!disposed && !suspended) {
        await queryClient.invalidateQueries(filters);
      } else if (!disposed) {
        for (const mailboxId of mailboxIds) {
          pendingCodeMailboxes.add(mailboxId);
        }
      }
    } finally {
      refreshingCodes = false;
      // oxlint-disable-next-line no-use-before-define -- Refresh completion schedules hints received during the request.
      scheduleCodeRefresh();
    }
  };
  const scheduleCodeRefresh = () => {
    if (
      refreshingCodes ||
      disposed ||
      suspended ||
      pendingCodeMailboxes.size === 0 ||
      codeRefreshTimer !== undefined
    ) {
      return;
    }
    codeRefreshTimer = setTimeout(() => {
      void refreshCodes();
    }, 150);
  };

  const createMailboxSummaryRefresher = (queryKey: readonly string[]) => {
    const filters = { exact: true, queryKey };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pendingRefresh: "event" | "recovery" | undefined;
    let inFlight = false;
    const schedule = () => {
      if (
        inFlight ||
        disposed ||
        suspended ||
        pendingRefresh === undefined ||
        timer !== undefined
      ) {
        return;
      }
      const refreshSummary = async () => {
        inFlight = true;
        try {
          if (pendingRefresh === "event") {
            const preEventFetch = queryClient.getQueryCache().find({
              ...filters,
              fetchStatus: "fetching",
            })?.promise;
            // A request started before the event can still return the old count.
            if (preEventFetch !== undefined) {
              await Promise.allSettled([preEventFetch]);
            }
          }
          if (!disposed && !suspended) {
            pendingRefresh = undefined;
            await queryClient.invalidateQueries(filters, {
              cancelRefetch: false,
            });
          }
        } finally {
          inFlight = false;
          schedule();
        }
      };
      timer = setTimeout(() => {
        timer = undefined;
        void refreshSummary();
      }, 150);
    };
    return {
      cancelScheduled: () => {
        clearTimeout(timer);
        timer = undefined;
      },
      request: (reason: "event" | "recovery") => {
        if (pendingRefresh !== "event") {
          pendingRefresh = reason;
        }
        schedule();
      },
    };
  };
  const mailboxListRefresher = createMailboxSummaryRefresher(
    getMailboxesQueryKey()
  );
  const gmailUnreadRefresher = createMailboxSummaryRefresher(
    getGmailUnreadCountsQueryKey()
  );

  const isRevisionSynced = (mailboxId: string, revision: string) => {
    const queries = queryClient.getQueryCache().findAll({
      predicate: ({ queryKey }) =>
        queryKey[0] === "messages" &&
        queryKey[1] === mailboxId &&
        queryKey.at(-1) === "live-sync",
      type: "active",
    });
    return (
      queries.length > 0 &&
      queries.every((query) => {
        const data = queryClient.getQueryData<ListMessagesPageResult>(
          query.queryKey
        );
        return (
          data?.historyId !== undefined &&
          /^\d+$/u.test(data.historyId) &&
          BigInt(data.historyId) >= BigInt(revision)
        );
      })
    );
  };
  const scheduleRefresh = () => {
    if (
      refreshing ||
      disposed ||
      suspended ||
      pending.size === 0 ||
      refreshTimer !== undefined
    ) {
      return;
    }
    refreshTimer = setTimeout(() => {
      // oxlint-disable-next-line no-use-before-define -- The timer runs after refresh is initialized.
      void refresh();
    }, 150);
  };
  const refresh = async () => {
    refreshTimer = undefined;
    if (refreshing || disposed || suspended || pending.size === 0) {
      return;
    }
    const changes = new Map(pending);
    pending.clear();
    const syncedRevisions = new Set<string>();
    const changeVersions = new Map<string, string>();
    for (const [mailboxId, change] of changes) {
      if (typeof change.version === "string" && !changes.has("*")) {
        changeVersions.set(mailboxId, change.version);
      }
      if (
        change.localThreadIds.size === 0 &&
        change.revision !== undefined &&
        isRevisionSynced(mailboxId, change.revision)
      ) {
        syncedRevisions.add(mailboxId);
      }
    }
    refreshing = true;
    const targets = new Map(changeVersions);
    for (const [mailboxId, change] of changes) {
      if (change.localThreadIds.size > 0) {
        targets.delete(mailboxId);
      }
    }
    liveMailboxChangeVersions.set(queryClient, targets);
    try {
      // A search read started before the write can still return the old membership.
      await queryClient.cancelQueries(
        {
          fetchStatus: "fetching",
          predicate: ({ queryKey }) => {
            const [root, mailboxId, , search] = queryKey;
            return (
              root === "messages" &&
              queryKey.length === 4 &&
              typeof search === "string" &&
              search.length > 0 &&
              (changes.get(String(mailboxId))?.localThreadIds.size ?? 0) > 0
            );
          },
          type: "active",
        },
        { revert: false }
      );
      if (disposed || suspended) {
        return;
      }
      const invalidate = queryClient.invalidateQueries(
        {
          predicate: ({ queryKey }) => {
            if (partialMatchKey(queryKey, managedMailboxSettingsQueryKeyRoot)) {
              return changes.has("*");
            }
            if (
              Array.isArray(queryKey[0]) &&
              (partialMatchKey(queryKey, orpc.mail.personalInboxList.key()) ||
                partialMatchKey(queryKey, orpc.mail.personalInboxThread.key()))
            ) {
              for (const [mailboxId, change] of changes) {
                if (mailboxId === "*") {
                  return true;
                }
                if (
                  !change.types.has("mailbox.changed") &&
                  !change.types.has("labels.changed")
                ) {
                  continue;
                }
                const filter = { input: { mailboxId } };
                if (
                  partialMatchKey(
                    queryKey,
                    orpc.mail.personalInboxList.key(filter)
                  ) ||
                  partialMatchKey(
                    queryKey,
                    orpc.mail.personalInboxThread.key(filter)
                  )
                ) {
                  return true;
                }
              }
              return false;
            }
            if (partialMatchKey(queryKey, orpc.scheduledSends.list.key())) {
              for (const [mailboxId, change] of changes) {
                if (
                  change.types.has("mailbox.changed") &&
                  (mailboxId === "*" ||
                    partialMatchKey(
                      queryKey,
                      orpc.scheduledSends.list.key({ input: { mailboxId } })
                    ))
                ) {
                  return true;
                }
              }
              return false;
            }
            if (partialMatchKey(queryKey, orpc.mailAgent.list.key())) {
              for (const [mailboxId, change] of changes) {
                if (
                  (change.types.has("mailbox.changed") ||
                    change.types.has("details.changed")) &&
                  (mailboxId === "*" ||
                    partialMatchKey(
                      queryKey,
                      orpc.mailAgent.list.key({ input: { mailboxId } })
                    ))
                ) {
                  return true;
                }
              }
              return false;
            }
            if (partialMatchKey(queryKey, orpc.mailAgent.threadResults.key())) {
              for (const [mailboxId, change] of changes) {
                if (
                  !change.types.has("mailbox.changed") &&
                  !change.types.has("details.changed")
                ) {
                  continue;
                }
                if (mailboxId === "*") {
                  return true;
                }
                if (
                  !partialMatchKey(
                    queryKey,
                    orpc.mailAgent.threadResults.key({ input: { mailboxId } })
                  )
                ) {
                  continue;
                }
                if (change.threadIds === null) {
                  return true;
                }
                for (const threadId of change.threadIds) {
                  if (
                    partialMatchKey(
                      queryKey,
                      orpc.mailAgent.threadResults.key({
                        input: { mailboxId, threadId },
                      })
                    )
                  ) {
                    return true;
                  }
                }
              }
              return false;
            }
            const [root] = queryKey;
            if (root === "reminder-suggestion") {
              return (
                changes
                  .get(String(queryKey[1]))
                  ?.types.has("reminders.changed") === true
              );
            }
            if (root === "reminders") {
              const mailboxId = String(queryKey[1]);
              return (
                changes.has("*") ||
                changes.get(mailboxId)?.types.has("reminders.changed") === true
              );
            }
            const mailboxId = String(
              root === "message-thread" ? queryKey[2] : queryKey[1]
            );
            const types =
              changes.get("*")?.types ?? changes.get(mailboxId)?.types;
            if (
              types === undefined ||
              (!types.has("mailbox.changed") && !types.has("labels.changed"))
            ) {
              return false;
            }
            if (root === "message-thread") {
              const threadId = String(queryKey[3]);
              if (
                changes.get(mailboxId)?.localThreadIds.has(threadId) === true
              ) {
                return true;
              }
              const change = changes.get("*") ?? changes.get(mailboxId);
              if (change?.threadIds && !change.threadIds.has(threadId)) {
                return false;
              }
              return (
                queryClient.getQueryCache().findAll({
                  predicate: ({ queryKey: key }) =>
                    key[0] === "messages" &&
                    key[1] === mailboxId &&
                    key[2] !== "drafts" &&
                    // Later refreshes its list without reconciling open threads.
                    key[2] !== "later" &&
                    key[3] === "" &&
                    key.at(-1) === "live-sync",
                  type: "active",
                }).length === 0
              );
            }
            if (
              root === "messages" &&
              queryKey.length === 4 &&
              // oxlint-disable-next-line unicorn/prefer-array-some -- TanStack QueryCache exposes find, not Array.some.
              queryClient.getQueryCache().find({
                exact: true,
                queryKey: [...queryKey, "live-sync"],
                type: "active",
              }) !== undefined
            ) {
              return false;
            }
            if (
              root === "messages" &&
              queryKey.at(-1) === "live-sync" &&
              syncedRevisions.has(mailboxId) &&
              !changes.has("*")
            ) {
              return false;
            }
            if (root === "messages" && queryKey[4] === "sidebar-count") {
              return changes.has("*") || types.has("mailbox.changed");
            }
            if (root === "gmail-labels" || root === "label-organization") {
              return changes.has("*") || types.has("labels.changed");
            }
            return [
              "messages",
              "label-suggestions",
              "managed-label-counts",
            ].includes(String(root));
          },
        },
        { cancelRefetch: changeVersions.size > 0 }
      );
      await Promise.all([
        invalidate,
        ...Array.from(changeVersions.keys(), async (mailboxId) => {
          await syncCachedMailboxWindows(queryClient, mailboxId);
        }),
      ]);
    } finally {
      if (liveMailboxChangeVersions.get(queryClient) === targets) {
        liveMailboxChangeVersions.delete(queryClient);
      }
      refreshing = false;
      scheduleRefresh();
    }
  };
  const requestRefresh = ({
    mailboxId = "*",
    type = "mailbox.changed",
    revision,
    threadIds,
    typedChange,
    localCommand = false,
  }: {
    mailboxId?: string;
    type?: MailUpdate["type"];
    revision?: string;
    threadIds?: readonly string[];
    typedChange?: MailUpdate["change"];
    localCommand?: boolean;
  } = {}) => {
    if (type === "details.changed") {
      if (mailboxId === ACCOUNT_PREFERENCES_UPDATE_SCOPE) {
        void queryClient.invalidateQueries({
          queryKey: orpc.accountPreferences.get.key(),
        });
        return;
      }
      if (mailboxId === MAILBOX_ACCESS_UPDATE_SCOPE) {
        void queryClient.invalidateQueries({
          queryKey: managedMailboxSettingsQueryKeyRoot,
        });
        void queryClient.invalidateQueries({
          queryKey: getMailboxesQueryKey(),
          refetchType: "all",
        });
        return;
      }
    }
    if (
      (type === "mailbox.changed" &&
        typedChange === undefined &&
        !localCommand) ||
      typedChange?.kinds.includes("verification-code.available") === true ||
      typedChange?.kinds.includes("mailbox.reconcile") === true
    ) {
      pendingCodeMailboxes.add(mailboxId);
      scheduleCodeRefresh();
    }
    if (
      typedChange?.kinds.every(
        (kind) => kind === "verification-code.available"
      ) === true
    ) {
      return;
    }
    if (type === "mailbox.changed") {
      const reason = mailboxId === "*" ? "recovery" : "event";
      if (
        (typedChange === undefined && !localCommand) ||
        queryClient
          .getQueryData(mailboxesQueryOptions().queryKey)
          ?.groups.some(({ mailboxes }) =>
            mailboxes.some(
              (mailbox) =>
                mailbox.id === mailboxId && mailbox.provider === "managed"
            )
          ) === true
      ) {
        mailboxListRefresher.request(reason);
      }
      if (
        typedChange === undefined ||
        typedChange.kinds.some(
          (kind) => kind.startsWith("message.") || kind === "mailbox.reconcile"
        )
      ) {
        gmailUnreadRefresher.request(reason);
      }
    }
    const change = pending.get(mailboxId);
    let version: string | null | undefined = typedChange?.version;
    if (
      type === "mailbox.changed" &&
      typedChange === undefined &&
      !localCommand
    ) {
      version = null;
    }
    if (change === undefined) {
      pending.set(mailboxId, {
        localThreadIds: new Set(localCommand ? threadIds : []),
        revision,
        threadIds: threadIds === undefined ? null : new Set(threadIds),
        types: new Set([type]),
        version,
      });
    } else {
      if (localCommand) {
        for (const threadId of threadIds ?? []) {
          change.localThreadIds.add(threadId);
        }
      }
      if (change.threadIds !== null) {
        if (threadIds === undefined) {
          change.threadIds = null;
        } else {
          for (const threadId of threadIds) {
            change.threadIds.add(threadId);
          }
        }
      }
      if (type === "mailbox.changed" && !localCommand) {
        if (
          version === null ||
          (version !== undefined &&
            change.version !== null &&
            (change.version === undefined ||
              BigInt(version) > BigInt(change.version)))
        ) {
          change.version = version;
        }
        change.revision =
          revision !== undefined &&
          (!change.types.has(type) ||
            (change.revision !== undefined &&
              BigInt(revision) > BigInt(change.revision)))
            ? revision
            : change.revision;
        if (revision === undefined) {
          change.revision = undefined;
        }
      }
      change.types.add(type);
    }
    if (mailboxId === "*" && !localCommand) {
      lastFullRecoveryAt = Date.now();
    }
    scheduleRefresh();
  };
  const disconnect = () => {
    generation += 1;
    connecting = false;
    handshake?.abort();
    handshake = undefined;
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
    clearInterval(heartbeatTimer);
    clearTimeout(openTimer);
    const previous = socket;
    socket = undefined;
    previous?.close();
  };
  const reconnect = () => {
    if (
      disposed ||
      suspended ||
      !navigator.onLine ||
      reconnectTimer !== undefined
    ) {
      return;
    }
    reconnectTimer = setTimeout(
      () => {
        reconnectTimer = undefined;
        // oxlint-disable-next-line no-use-before-define -- The reconnect timer runs after connection setup is initialized.
        void connect();
      },
      reconnectDelay + Math.random() * 500
    );
    reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
  };
  const connect = async () => {
    if (
      disposed ||
      suspended ||
      connecting ||
      socket !== undefined ||
      !navigator.onLine
    ) {
      return;
    }
    connecting = true;
    const attempt = generation;
    const controller = new AbortController();
    handshake = controller;
    const timeout = setTimeout(() => {
      controller.abort();
    }, 15_000);
    try {
      const connection = await rpc.mail.createUpdateConnection(undefined, {
        signal: controller.signal,
      });
      if (disposed || suspended || generation !== attempt || !connection.url) {
        return;
      }
      const next = new WebSocket(connection.url);
      socket = next;
      openTimer = setTimeout(() => {
        next.close();
      }, 15_000);
      let lastMessage = Date.now();
      next.addEventListener("open", () => {
        if (socket !== next) {
          return;
        }
        clearTimeout(openTimer);
        reconnectDelay = 1000;
        lastMessage = Date.now();
        lastSocketActivityAt = lastMessage;
        if (document.visibilityState === "visible") {
          requestRefresh();
        }
        void recoverReminderNotifications();
        heartbeatTimer = setInterval(() => {
          if (Date.now() - lastMessage > SOCKET_STALE_TIMEOUT_MS) {
            next.close();
            return;
          }
          if (next.readyState === WebSocket.OPEN) {
            next.send('{"action":"ping"}');
          }
        }, 30_000);
      });
      next.addEventListener("message", (message) => {
        if (socket !== next) {
          return;
        }
        lastMessage = Date.now();
        lastSocketActivityAt = lastMessage;
        try {
          const event = mailUpdateSchema.safeParse(
            JSON.parse(String(message.data))
          );
          if (!event.success || seen.has(event.data.eventId)) {
            return;
          }
          seen.add(event.data.eventId);
          if (seen.size > 500) {
            seen.delete(seen.values().next().value ?? "");
          }
          if (
            event.data.type === "reminders.changed" &&
            event.data.reminderId &&
            event.data.scheduleVersion !== undefined
          ) {
            void notifyReminder(
              event.data.mailboxId,
              event.data.reminderId,
              event.data.scheduleVersion,
              event.data.eventId
            );
          }
          requestRefresh({
            mailboxId: event.data.mailboxId,
            revision: event.data.revision,
            threadIds: event.data.threadIds,
            type: event.data.type,
            typedChange: event.data.change,
          });
        } catch {
          /* Ignore malformed frames. */
        }
      });
      next.addEventListener("close", () => {
        if (socket !== next) {
          return;
        }
        socket = undefined;
        clearTimeout(openTimer);
        clearInterval(heartbeatTimer);
        reconnect();
      });
      next.addEventListener("error", () => {
        next.close();
      });
    } catch {
      reconnect();
    } finally {
      clearTimeout(timeout);
      if (handshake === controller) {
        handshake = undefined;
      }
      if (generation === attempt) {
        connecting = false;
      }
    }
  };
  const resume = () => {
    if (
      !navigator.onLine ||
      (appRuntime.platform !== "desktop" &&
        document.visibilityState !== "visible")
    ) {
      return;
    }
    const wasSuspended = suspended;
    suspended = false;
    if (wasSuspended && document.visibilityState === "visible") {
      requestRefresh();
    }
    void connect();
  };
  const suspend = () => {
    suspended = true;
    clearTimeout(refreshTimer);
    refreshTimer = undefined;
    clearTimeout(codeRefreshTimer);
    codeRefreshTimer = undefined;
    mailboxListRefresher.cancelScheduled();
    gmailUnreadRefresher.cancelScheduled();
    disconnect();
  };
  let wasVisible = document.visibilityState === "visible";
  const visibilityChanged = () => {
    const visible = document.visibilityState === "visible";
    if (visible === wasVisible) {
      return;
    }
    wasVisible = visible;
    clearTimeout(hiddenTimer);
    if (visible) {
      if (navigator.onLine && !suspended) {
        requestRefresh();
      }
      resume();
    } else if (appRuntime.platform !== "desktop") {
      hiddenTimer = setTimeout(suspend, HIDDEN_TAB_GRACE_MS);
    }
  };
  window.addEventListener("online", resume);
  window.addEventListener("offline", suspend);
  document.addEventListener("visibilitychange", visibilityChanged);
  const unsubscribeReminderStatus =
    appRuntime.reminderNotifications?.onStatusChange((status) => {
      if (status === "disabled") {
        deferredReminders.clear();
      }
      if (status === "enabled" && !suspended) {
        void recoverReminderNotifications();
      }
    });
  const unsubscribeMutations = subscribeToMailMutationCatchUp(
    queryClient,
    (mailboxId, threadIds) => {
      requestRefresh({ localCommand: true, mailboxId, threadIds });
    }
  );
  resume();
  const recoveryTimer = setInterval(() => {
    // Ownership can return without a socket reconnect, even with the desktop hidden.
    if (!suspended && navigator.onLine && deferredReminders.size > 0) {
      void recoverReminderNotifications(true);
    }
    if (
      document.visibilityState === "visible" &&
      document.hasFocus() &&
      navigator.onLine
    ) {
      const currentTime = Date.now();
      const socketHealthy =
        socket?.readyState === WebSocket.OPEN &&
        currentTime - lastSocketActivityAt < SOCKET_STALE_TIMEOUT_MS;
      if (
        !socketHealthy ||
        currentTime - lastFullRecoveryAt >= HEALTHY_SOCKET_RECOVERY_INTERVAL_MS
      ) {
        requestRefresh();
      }
    }
  }, RECOVERY_POLL_INTERVAL_MS);
  return () => {
    disposed = true;
    unsubscribeReminderStatus?.();
    unsubscribeMutations();
    disconnect();
    clearTimeout(hiddenTimer);
    clearTimeout(refreshTimer);
    clearTimeout(codeRefreshTimer);
    mailboxListRefresher.cancelScheduled();
    gmailUnreadRefresher.cancelScheduled();
    clearInterval(recoveryTimer);
    window.removeEventListener("online", resume);
    window.removeEventListener("offline", suspend);
    document.removeEventListener("visibilitychange", visibilityChanged);
  };
};

export const useMailUpdates = (
  queryClient: QueryClient,
  userId: string | undefined
) => {
  useEffect((): (() => void) | undefined => {
    if (!userId) {
      return undefined;
    }
    const disconnect = connectMailUpdates(queryClient);
    return () => {
      disconnect();
      queryClient.removeQueries({ queryKey: ["reminders"] });
      queryClient.removeQueries({ queryKey: ["reminder-suggestion"] });
      queryClient.removeQueries({ queryKey: ["reminder-notifications"] });
    };
  }, [queryClient, userId]);
};
