"use client";

import {
  isMessageExcludedFromMailbox,
  isMessageInMailbox,
} from "@quieter/app/lib/mail";
import type {
  ListMessagesPageResult,
  MessageListItem,
} from "@quieter/app/lib/mail";
import { getMessageSortTimestamp } from "@quieter/app/lib/mail/inbox-query/data";
import { isRetainedFilter } from "@quieter/app/lib/mail/inbox-query/keys";
import type { getMessagesQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import {
  getRetainedRowKey,
  mergeRetainedConversationRow,
  retainedConversationQueryOptions,
} from "@quieter/app/lib/mail/retained-conversations";
import { useQueries } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

const combineRetainedRows = (
  results: UseQueryResult<MessageListItem | null>[]
) => results.map(({ data }) => data);

type FilteredListVisit = {
  scopeKey: string;
  current: ListMessagesPageResult[] | undefined;
  visible: ListMessagesPageResult[] | undefined;
};

const retainMissingThreads = (
  pages: ListMessagesPageResult[],
  previousPages: ListMessagesPageResult[] | undefined,
  getRowKey: (row: MessageListItem) => string
): ListMessagesPageResult[] => {
  const currentThreads = new Set(
    pages.flatMap((page) => page.messages.map(getRowKey))
  );
  const previous = previousPages?.flatMap((page) => page.messages) ?? [];
  const beforeThread = new Map<string | null, MessageListItem[]>();
  let nextThreadId: string | null = null;
  let lastSharedThread: string | null = null;
  for (const message of previous.toReversed()) {
    const key = getRowKey(message);
    if (currentThreads.has(key)) {
      nextThreadId = key;
      lastSharedThread ??= nextThreadId;
      continue;
    }
    if (message.draftId || isMessageInMailbox(message, "drafts")) {
      continue;
    }
    const group = beforeThread.get(nextThreadId) ?? [];
    group.push(message);
    beforeThread.set(nextThreadId, group);
  }
  if (beforeThread.size === 0) {
    return pages;
  }

  const tail = beforeThread.get(null)?.toReversed() ?? [];
  if (lastSharedThread === null) {
    return [
      {
        messages: [...tail, ...pages.flatMap((page) => page.messages)].toSorted(
          (left, right) =>
            getMessageSortTimestamp(right) - getMessageSortTimestamp(left)
        ),
      },
    ];
  }
  const result = pages.map((page) => ({
    ...page,
    messages: page.messages.flatMap((message) => {
      const key = getRowKey(message);
      const group = beforeThread.get(key);
      beforeThread.delete(key);
      const rows = group ? [...group.toReversed(), message] : [message];
      if (key === lastSharedThread && tail.length > 0) {
        rows.push(...tail.splice(0));
      }
      return rows;
    }),
  }));
  return result;
};

export const useFilteredListPages = ({
  isRefreshing,
  pages,
  queryKey,
  scopeKey,
}: {
  isRefreshing: boolean;
  pages: ListMessagesPageResult[] | undefined;
  queryKey: ReturnType<typeof getMessagesQueryKey>;
  scopeKey: string;
}) => {
  const [, mailboxId, mailbox] = queryKey;
  const enabled = isRetainedFilter(queryKey);
  const getRowKey = useCallback(
    (row: MessageListItem) => getRetainedRowKey(mailboxId, row),
    [mailboxId]
  );
  const [visit, setVisit] = useState<FilteredListVisit>(() => ({
    current: undefined,
    scopeKey,
    visible: undefined,
  }));
  const current =
    enabled &&
    ((visit.scopeKey === scopeKey && visit.visible !== undefined) ||
      !isRefreshing)
      ? pages
      : undefined;
  if (visit.scopeKey !== scopeKey) {
    setVisit({
      current,
      scopeKey,
      visible: current,
    });
  } else if (visit.current !== current) {
    setVisit({
      current,
      scopeKey,
      visible: current
        ? retainMissingThreads(current, visit.visible, getRowKey)
        : visit.visible,
    });
  }

  const { current: matchingPages, visible } = visit;
  const { matchingKeys, retainedRows } = useMemo(() => {
    const matching = new Set(
      matchingPages?.flatMap((page) => page.messages.map(getRowKey))
    );
    const retained = new Map<string, MessageListItem>();
    if (matchingPages !== undefined && visible !== matchingPages) {
      for (const page of visible ?? []) {
        for (const row of page.messages) {
          if (row.draftId || isMessageInMailbox(row, "drafts")) {
            continue;
          }
          const key = getRowKey(row);
          if (!matching.has(key)) {
            retained.set(key, row);
          }
        }
      }
    }
    return { matchingKeys: matching, retainedRows: retained };
  }, [getRowKey, matchingPages, visible]);
  const latestRows = useQueries({
    combine: combineRetainedRows,
    queries: Array.from(retainedRows.values(), (row) =>
      retainedConversationQueryOptions(mailboxId, row)
    ),
  });

  const filteredPages = useMemo(() => {
    if (!visible || retainedRows.size === 0) {
      return visible;
    }

    const latestByKey = new Map(
      Array.from(retainedRows.keys(), (key, index) => [key, latestRows[index]])
    );
    const renderedKeys = new Set(matchingKeys);
    return visible.map((page) => ({
      ...page,
      messages: page.messages.flatMap((row) => {
        const key = getRowKey(row);
        if (!retainedRows.has(key)) {
          return [row];
        }
        const latest = latestByKey.get(key);
        if (latest === null) {
          return [];
        }
        const next =
          latest === undefined
            ? row
            : mergeRetainedConversationRow(row, latest);
        if (isMessageExcludedFromMailbox(next, mailbox)) {
          return [];
        }
        const nextKey = getRowKey(next);
        if (renderedKeys.has(nextKey)) {
          return [];
        }
        renderedKeys.add(nextKey);
        return [{ ...next, wasRetainedInSearch: true }];
      }),
    }));
  }, [getRowKey, latestRows, mailbox, matchingKeys, retainedRows, visible]);

  return {
    filteredPages,
    retainsFilteredRows: enabled,
  };
};
