import {
  settingsScreen,
  settingsTabPanels,
} from "@quieter/app/features/settings/components/settings-panels";
import type { SettingsTab } from "@quieter/app/features/settings/domain/settings-tab";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import type { mailboxSearchSchema } from "@quieter/app/route-search";
import type { QueryClient } from "@tanstack/react-query";

import { subscribeQuerySessionInvalidation } from "./query-persister";

const COMPOSE_SNIPPETS_STALE_MS = 60_000;

export const warmSettingsDestination = async ({
  isSandboxMode = false,
  queryClient,
  signal,
  tab = "overview",
}: {
  isSandboxMode?: boolean;
  queryClient: QueryClient;
  signal?: AbortSignal;
  tab?: SettingsTab;
}) => {
  if (signal?.aborted ?? false) {
    return;
  }
  await Promise.allSettled([
    settingsScreen.preload(),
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
