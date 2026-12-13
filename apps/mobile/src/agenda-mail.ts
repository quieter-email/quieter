import {
  getAgendaThreads,
  getScheduledReplyIds,
} from "@quieter/mail/thread-list";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

import type { MobileClient } from "./data";
import { useMailList } from "./mail-data";
import type { Mailbox } from "./sidebar";

export const useScheduledReplies = (
  client: MobileClient,
  mailboxId: string,
  enabled: boolean,
  fresh = false
) => {
  const options = client.orpc.scheduledSends.list.queryOptions({
    input: { mailboxId },
  });
  const scheduled = useQuery({
    ...options,
    enabled,
    queryFn: async ({ signal }) => {
      const prior = client.queryClient.getQueryData(options.queryKey);
      const rows = await client.rpc.scheduledSends.list(
        { mailboxId },
        { signal }
      );
      const listed = new Set(rows.map(({ id }) => id));
      // A scheduled reply leaving the list may have just overtaken its inbox source.
      if (
        prior?.some(
          (row) =>
            !!row.replySourceMessageId &&
            row.status !== "cancelled" &&
            row.status !== "failed" &&
            !listed.has(row.id)
        ) === true
      ) {
        await client.queryClient.invalidateQueries(
          { queryKey: ["mail", mailboxId, "list", "inbox"] },
          { throwOnError: true }
        );
      }
      return rows;
    },
    refetchOnMount: fresh ? "always" : true,
    staleTime: fresh ? 0 : 30_000,
  });
  const rows = enabled ? scheduled.data : undefined;
  const messageIds = useMemo(
    () => getScheduledReplyIds(mailboxId, rows),
    [mailboxId, rows]
  );
  const failed = enabled && (scheduled.isError || scheduled.isPaused);
  return {
    failed,
    isFetchedAfterMount: scheduled.isFetchedAfterMount,
    messageIds,
    pending:
      enabled &&
      !failed &&
      (scheduled.isPending ||
        scheduled.isFetching ||
        (fresh && !scheduled.isFetchedAfterMount)),
    retry: () => {
      if (enabled) {
        void scheduled.refetch();
      }
    },
  };
};

export const useAgendaMail = (
  client: MobileClient,
  mailbox: Mailbox,
  today: boolean,
  start: number,
  end: number
) => {
  const canReply =
    mailbox.capabilities.canSend &&
    mailbox.provider !== "api" &&
    mailbox.connectionStatus !== "needs_reconnect";
  const query = today ? "" : `after:${start / 1000 - 1} before:${end / 1000}`;
  const inbox = useMailList(client, mailbox.id, "inbox", query, true);
  const scheduled = useScheduledReplies(client, mailbox.id, canReply);
  const rows = useMemo(() => {
    const messages = inbox.data?.pages.flatMap((page) => page.messages) ?? [];
    return getAgendaThreads(messages, canReply, scheduled.messageIds).filter(
      (row) => today || (row.timestamp >= start && row.timestamp < end)
    );
  }, [inbox.data, canReply, scheduled.messageIds, today, start, end]);
  const failed =
    inbox.isError ||
    inbox.isPaused ||
    scheduled.failed ||
    (canReply &&
      rows.some(({ thread }) => !thread.anchorMessage.threadLatestMessageId));
  const replies =
    failed || scheduled.pending
      ? []
      : rows
          .filter((row) => row.priority)
          .toSorted(
            (left, right) =>
              Number(right.thread.isImportant) - Number(left.thread.isImportant)
          );
  const other = rows.filter((row) => !row.priority);
  const { fetchNextPage, hasNextPage } = inbox;
  const autoPage =
    canReply &&
    hasNextPage &&
    replies.length < 3 &&
    !failed &&
    !inbox.isFetching &&
    !scheduled.pending &&
    (inbox.data?.pages.length ?? 0) < 3
      ? inbox.data?.pages.length
      : undefined;
  useEffect(() => {
    if (autoPage !== undefined) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [autoPage, fetchNextPage]);
  return {
    canReply,
    failed,
    hasNextPage,
    loadMore: () => {
      if (hasNextPage && !inbox.isFetching) {
        void fetchNextPage();
      }
    },
    loading:
      inbox.isPending ||
      inbox.isFetchingNextPage ||
      scheduled.pending ||
      autoPage !== undefined,
    other,
    refresh: () => {
      scheduled.retry();
      if (inbox.isFetchNextPageError) {
        void fetchNextPage();
      } else {
        void inbox.refetch();
      }
    },
    refreshing: inbox.isRefetching,
    replies,
    threads: rows,
  };
};
