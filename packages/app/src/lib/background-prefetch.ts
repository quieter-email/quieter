import {
  isUnifiedMailboxIncluded,
  readUnifiedInboxPreferences,
} from "@quieter/app/features/mailbox/domain/unified-inbox";
import { settingsTabPanels } from "@quieter/app/features/settings/components/settings-panels";
import type { SettingsTab } from "@quieter/app/features/settings/domain/settings-tab";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { mailboxSearchSchema } from "@quieter/app/route-search";
import type { QueryClient } from "@tanstack/react-query";
import { defaultParseSearch } from "@tanstack/react-router";
import type { AnyRoute, AnyRouter } from "@tanstack/react-router";

import { subscribeQuerySessionInvalidation } from "./query-persister";

const COMPOSE_SNIPPETS_STALE_MS = 60_000;
const WARM_INBOX_MAILBOX_LIMIT = 6;

const loadRouteChunkByPath = async (router: AnyRouter, path: string) => {
  const routesByPath: Partial<Record<string, AnyRoute>> = router.routesByPath;
  const route = routesByPath[path];
  if (route !== undefined) {
    await router.loadRouteChunk(route);
  }
};

export const warmSettingsDestination = async ({
  isSandboxMode = false,
  queryClient,
  router,
  signal,
  tab = "overview",
}: {
  isSandboxMode?: boolean;
  queryClient: QueryClient;
  router: AnyRouter;
  signal?: AbortSignal;
  tab?: SettingsTab;
}) => {
  if (signal?.aborted ?? false) {
    return;
  }
  await Promise.allSettled([
    loadRouteChunkByPath(router, "/settings"),
    settingsTabPanels[tab].preload(),
    isSandboxMode
      ? undefined
      : (async () => {
          const { prefetchSettingsTab } =
            await import("@quieter/app/features/settings/components/settings-prefetch");
          if (signal?.aborted !== true) {
            await prefetchSettingsTab(queryClient, tab);
          }
        })(),
  ]);
};

export const warmComposeDestination = async ({
  isSandboxMode = false,
  mailboxId,
  queryClient,
  signal,
}: {
  isSandboxMode?: boolean;
  mailboxId?: string | null;
  queryClient: QueryClient;
  signal?: AbortSignal;
}) => {
  if (signal?.aborted ?? false) {
    return;
  }
  const canWarmSnippets =
    !isSandboxMode &&
    typeof mailboxId === "string" &&
    mailboxId.length > 0 &&
    !isSandboxMailboxId(mailboxId);
  await Promise.allSettled([
    (async () => {
      const { loadComposeWorkspace } =
        await import("@quieter/app/features/mailbox/components/mailbox-workspace/workspace-component-loaders");
      if (signal?.aborted !== true) {
        await loadComposeWorkspace();
      }
    })(),
    canWarmSnippets
      ? (async () => {
          const { orpc } = await import("@quieter/app/lib/orpc");
          if (signal?.aborted !== true) {
            await queryClient.query(
              orpc.mailSnippets.list.queryOptions({
                input: { mailboxId },
                staleTime: COMPOSE_SNIPPETS_STALE_MS,
              })
            );
          }
        })()
      : undefined,
  ]);
};

export const warmCalendarDestination = async ({
  isSandboxMode = false,
  eventScope,
  queryClient,
  userId,
}: {
  isSandboxMode?: boolean;
  eventScope?: {
    route: ReturnType<typeof mailboxSearchSchema.parse>;
    signal: AbortSignal;
  };
  queryClient: QueryClient;
  userId?: string | null;
}) => {
  if (eventScope?.signal.aborted === true) {
    return;
  }
  const canWarmData =
    !isSandboxMode &&
    typeof userId === "string" &&
    userId.length > 0 &&
    userId !== "preview";
  await Promise.allSettled([
    (async () => {
      const { loadCalendarWorkspace } =
        await import("@quieter/app/features/mailbox/components/mailbox-workspace/workspace-component-loaders");
      if (eventScope?.signal.aborted !== true) {
        await loadCalendarWorkspace();
      }
    })(),
    canWarmData
      ? (async () => {
          if (eventScope === undefined) {
            const { calendarAccountsQueryOptions } =
              await import("@quieter/app/lib/calendar-query");
            await queryClient.query(calendarAccountsQueryOptions(userId));
          } else {
            const { prefetchCalendarWorkspace } =
              await import("../features/calendar/domain/calendar-prefetch");
            await prefetchCalendarWorkspace(queryClient, {
              ...eventScope,
              userId,
            });
          }
        })()
      : undefined,
  ]);
};

export const warmInboxDestination = async ({
  from = "/",
  isSandboxMode = false,
  queryClient,
  router,
  signal,
  userId,
}: {
  from?: string;
  isSandboxMode?: boolean;
  queryClient: QueryClient;
  router: AnyRouter;
  signal?: AbortSignal;
  userId?: string | null;
}) => {
  const chunkPromise = Promise.allSettled([loadRouteChunkByPath(router, "/")]);
  if (signal?.aborted ?? false) {
    await chunkPromise;
    return;
  }
  let route = mailboxSearchSchema.parse({});
  if (typeof window !== "undefined") {
    try {
      const returnUrl = new URL(from, window.location.origin);
      if (
        returnUrl.origin === window.location.origin &&
        returnUrl.pathname === "/"
      ) {
        route = mailboxSearchSchema.parse(defaultParseSearch(returnUrl.search));
      }
    } catch {
      route = mailboxSearchSchema.parse({});
    }
  }
  if (route.workspace === "calendar") {
    await Promise.allSettled([
      chunkPromise,
      warmCalendarDestination({
        eventScope: signal === undefined ? undefined : { route, signal },
        isSandboxMode,
        queryClient,
        userId,
      }),
    ]);
    return;
  }
  if (isSandboxMode) {
    await chunkPromise;
    return;
  }
  const [
    { gmailUnreadCountsQueryOptions: unreadCountsOptions, mailboxesData },
    { labelsQueryOptions },
    { labelOrganizationQueryOptions },
    { managedLabelCountsQueryOptions },
    { messagesQueryOptions },
  ] = await Promise.all([
    (async () => {
      const { gmailUnreadCountsQueryOptions, mailboxesQueryOptions } =
        await import("@quieter/app/lib/mailboxes-query");
      const options = mailboxesQueryOptions();
      const cached = queryClient.getQueryData(options.queryKey);
      if (cached !== undefined || signal?.aborted === true) {
        return { gmailUnreadCountsQueryOptions, mailboxesData: cached };
      }
      const [result] = await Promise.allSettled([queryClient.query(options)]);
      return {
        gmailUnreadCountsQueryOptions,
        mailboxesData: result.status === "fulfilled" ? result.value : undefined,
      };
    })(),
    import("@quieter/app/lib/mail/labels-query"),
    import("@quieter/app/lib/mail/label-organization-query"),
    import("@quieter/app/lib/managed-mailbox-organization-query"),
    import("@quieter/app/lib/mail/inbox-query/sync"),
  ]);
  if (mailboxesData === undefined || signal?.aborted === true) {
    await chunkPromise;
    return;
  }
  const mailboxes = mailboxesData.groups.flatMap((group) =>
    group.mailboxes.filter(
      (mailbox) => mailbox.provider !== "api" || mailbox.id === route.mailboxId
    )
  );
  const hasGmail = mailboxes.some((mailbox) => mailbox.provider === "gmail");
  const selectedMailbox =
    mailboxes.find((mailbox) => mailbox.id === route.mailboxId) ??
    mailboxes.find(
      (mailbox) => mailbox.id === mailboxesData.defaultMailboxId
    ) ??
    mailboxes.find((mailbox) => !mailbox.archived) ??
    mailboxes[0];
  const opensDefaultMailbox =
    route.view === undefined &&
    route.mailboxId === undefined &&
    route.mailbox === "inbox" &&
    !route.chatId &&
    !route.compose &&
    !route.mailto &&
    !route.messageId &&
    !route.threadId &&
    route.query === "";
  const allInboxes =
    route.view === "all-inboxes" ||
    (opensDefaultMailbox &&
      mailboxesData.defaultMailboxId === null &&
      mailboxes.some((mailbox) =>
        isUnifiedMailboxIncluded(mailbox, [], "inbox")
      ));
  const excludedIds =
    allInboxes && userId ? readUnifiedInboxPreferences(userId).excludedIds : [];
  const singleMailboxTargets =
    selectedMailbox?.connectionStatus === "connected" ? [selectedMailbox] : [];
  const targets = allInboxes
    ? mailboxes
        .filter(
          (mailbox) =>
            mailbox.connectionStatus === "connected" &&
            isUnifiedMailboxIncluded(mailbox, excludedIds, "inbox")
        )
        .slice(0, WARM_INBOX_MAILBOX_LIMIT)
    : singleMailboxTargets;
  const activeCategory =
    route.mailbox === "compose" || route.mailbox === "snippets"
      ? "inbox"
      : route.mailbox;
  const tasks: Promise<unknown>[] = [chunkPromise];
  if (hasGmail) {
    tasks.push(queryClient.query(unreadCountsOptions()));
  }
  for (const mailbox of targets) {
    if (mailbox.provider !== "api") {
      tasks.push(
        queryClient.query(labelsQueryOptions(mailbox.id)),
        queryClient.query(labelOrganizationQueryOptions(mailbox.id))
      );
    }
    if (mailbox.provider === "managed") {
      tasks.push(queryClient.query(managedLabelCountsQueryOptions(mailbox.id)));
    }
    const category = mailbox.provider === "api" ? "sent" : activeCategory;
    if (route.query === "" && category !== undefined) {
      const listOptions = messagesQueryOptions(mailbox.id, category);
      if (queryClient.getQueryData(listOptions.queryKey) === undefined) {
        tasks.push(queryClient.infiniteQuery(listOptions));
      }
    }
  }
  await Promise.allSettled(tasks);
};

export const canPrefetchInBackground = () => {
  if (document.visibilityState !== "visible" || !navigator.onLine) {
    return false;
  }
  const connection = "connection" in navigator ? navigator.connection : null;
  return !(
    typeof connection === "object" &&
    connection !== null &&
    (("saveData" in connection && connection.saveData === true) ||
      ("effectiveType" in connection &&
        (connection.effectiveType === "slow-2g" ||
          connection.effectiveType === "2g")))
  );
};

export const hasForegroundWorkspaceFetches = (queryClient: QueryClient) =>
  queryClient.isFetching({
    predicate: ({ queryKey }) =>
      queryKey[0] === "messages" ||
      queryKey[0] === "message-thread" ||
      queryKey[0] === "calendar",
    type: "active",
  }) > 0;

export const scheduleBackgroundPrefetch = (
  queryClient: QueryClient,
  run: (signal: AbortSignal) => Promise<void>
) => {
  const controller = new AbortController();
  const unsubscribe = subscribeQuerySessionInvalidation(queryClient, () => {
    controller.abort();
  });
  let ready = false;
  let started = false;
  const start = () => {
    if (
      ready &&
      !controller.signal.aborted &&
      !started &&
      canPrefetchInBackground() &&
      !hasForegroundWorkspaceFetches(queryClient)
    ) {
      started = true;
      void Promise.allSettled([run(controller.signal)]);
    }
  };
  const timer = window.setTimeout(() => {
    ready = true;
    start();
  }, 350);
  const unsubscribeQueries = queryClient.getQueryCache().subscribe(start);
  const connection = "connection" in navigator ? navigator.connection : null;
  if (connection instanceof EventTarget) {
    connection.addEventListener("change", start);
  }
  window.addEventListener("online", start);
  document.addEventListener("visibilitychange", start);
  return () => {
    controller.abort();
    unsubscribe();
    unsubscribeQueries();
    if (connection instanceof EventTarget) {
      connection.removeEventListener("change", start);
    }
    window.clearTimeout(timer);
    window.removeEventListener("online", start);
    document.removeEventListener("visibilitychange", start);
  };
};
