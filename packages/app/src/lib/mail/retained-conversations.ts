import { isMessageInMailbox } from "@quieter/app/lib/mail";
import type { MessageListItem } from "@quieter/app/lib/mail";
import { getMessageSortTimestamp } from "@quieter/app/lib/mail/inbox-query/data";
import {
  getRetainedConversationQueryKey,
  isRetainedFilter,
} from "@quieter/app/lib/mail/inbox-query/keys";
import type { getMessagesQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import { getSandboxThread } from "@quieter/app/lib/mail/thread-query";
import { rpc } from "@quieter/app/lib/orpc";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import {
  isOrganizationApiMailboxId,
  MAX_CONVERSATION_ROWS_BATCH_SIZE,
} from "@quieter/mail/messages";
import { shouldRetryOrpcError } from "@quieter/orpc-client/client-errors";
import { noop, QueryObserver, queryOptions } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

export const getRetainedRowKey = (
  mailboxId: string,
  row: Pick<MessageListItem, "id" | "threadId">
) => (isSandboxMailboxId(mailboxId) ? row.id : row.threadId);

// Carry forward only loaded content fields so server clears of snooze, importance, and labels take effect.
export const mergeRetainedConversationRow = (
  current: MessageListItem,
  next: MessageListItem
): MessageListItem =>
  current.id === next.id
    ? {
        ...next,
        attachments: next.attachments ?? current.attachments,
        bodyHtml: next.bodyHtml ?? current.bodyHtml,
        bodyText: next.bodyText ?? current.bodyText,
        inlineImages: next.inlineImages ?? current.inlineImages,
        unsubscribeStatus:
          current.unsubscribeStatus === "requested"
            ? "requested"
            : next.unsubscribeStatus,
      }
    : next;

type RetainedRow = MessageListItem | null;
type RowRequest = ReturnType<typeof Promise.withResolvers<RetainedRow>> & {
  anchorMessageId?: string;
  signal: AbortSignal;
  threadId: string;
};

const mailboxBatches = new WeakMap<QueryClient, Map<string, RowRequest[]>>();

const fetchConversationChunk = async (
  mailboxId: string,
  conversations: { anchorMessageId?: string; threadId: string }[],
  requests: RowRequest[]
) => {
  const controller = new AbortController();
  const listeners = requests.map(({ signal, reject }) => {
    const abort = () => {
      reject(signal.reason);
      if (requests.every((request) => request.signal.aborted)) {
        controller.abort();
      }
    };
    signal.addEventListener("abort", abort, { once: true });
    return { abort, signal };
  });
  try {
    const { conversations: resolved } = await rpc.mail.listConversationRows(
      { conversations, mailboxId },
      { signal: controller.signal }
    );
    const rows = new Map(resolved.map(({ row, threadId }) => [threadId, row]));
    for (const request of requests) {
      const row = rows.get(request.threadId);
      if (row === undefined) {
        request.reject(
          new Error("Conversation response omitted a requested thread.")
        );
      } else {
        request.resolve(row);
      }
    }
  } catch (error) {
    for (const request of requests) {
      request.reject(error);
    }
  } finally {
    for (const { abort, signal } of listeners) {
      signal.removeEventListener("abort", abort);
    }
  }
};

const fetchConversationBatch = async (
  mailboxId: string,
  requests: RowRequest[]
) => {
  const requestsByThread = new Map<string, RowRequest[]>();
  for (const request of requests) {
    if (request.signal.aborted) {
      request.reject(request.signal.reason);
      continue;
    }
    const group = requestsByThread.get(request.threadId) ?? [];
    group.push(request);
    requestsByThread.set(request.threadId, group);
  }
  const conversations = Array.from(
    requestsByThread.entries(),
    ([threadId, group]) => {
      const anchorMessageId = group.find(
        (request) => request.anchorMessageId !== undefined
      )?.anchorMessageId;
      return anchorMessageId === undefined
        ? { threadId }
        : { anchorMessageId, threadId };
    }
  );
  const chunks: Promise<void>[] = [];
  for (
    let index = 0;
    index < conversations.length;
    index += MAX_CONVERSATION_ROWS_BATCH_SIZE
  ) {
    const slice = conversations.slice(
      index,
      index + MAX_CONVERSATION_ROWS_BATCH_SIZE
    );
    chunks.push(
      fetchConversationChunk(
        mailboxId,
        slice,
        slice.flatMap(({ threadId }) => requestsByThread.get(threadId) ?? [])
      )
    );
  }
  await Promise.all(chunks);
};

const requestConversationRow = async (
  client: QueryClient,
  mailboxId: string,
  threadId: string,
  anchorMessageId: string,
  signal: AbortSignal
) => {
  const batches = mailboxBatches.get(client) ?? new Map<string, RowRequest[]>();
  mailboxBatches.set(client, batches);
  const result = Promise.withResolvers<RetainedRow>();
  const request = { ...result, anchorMessageId, signal, threadId };
  const batch = batches.get(mailboxId);
  if (batch === undefined) {
    const requests = [request];
    batches.set(mailboxId, requests);
    queueMicrotask(() => {
      batches.delete(mailboxId);
      void fetchConversationBatch(mailboxId, requests);
    });
  } else {
    batch.push(request);
  }
  return await result.promise;
};

const retainedRowKey = (mailboxId: string, row: MessageListItem) =>
  getRetainedConversationQueryKey(
    mailboxId,
    row.threadId,
    isSandboxMailboxId(mailboxId) ? row.id : undefined
  );

export const retainedConversationQueryOptions = (
  mailboxId: string,
  snapshot: MessageListItem
) =>
  queryOptions({
    enabled: !isOrganizationApiMailboxId(mailboxId),
    gcTime: 0,
    initialData: () => snapshot,
    initialDataUpdatedAt: 0,
    queryFn: async ({ client, queryKey, signal }) => {
      const { threadId } = snapshot;
      let next: RetainedRow;
      if (isSandboxMailboxId(mailboxId)) {
        const thread = getSandboxThread(mailboxId, threadId);
        const messages = thread?.messages.filter(
          (row) => !row.draftId && !isMessageInMailbox(row, "drafts")
        );
        const row =
          messages?.find((message) => message.id === snapshot.id) ??
          messages?.toSorted(
            (left, right) =>
              getMessageSortTimestamp(right) - getMessageSortTimestamp(left)
          )[0];
        next = row === undefined ? null : { ...row, snooze: thread?.snooze };
      } else {
        next = await requestConversationRow(
          client,
          mailboxId,
          threadId,
          snapshot.id,
          signal
        );
      }
      signal.throwIfAborted();
      const current = client.getQueryData<RetainedRow>(queryKey) ?? snapshot;
      return next === null ? null : mergeRetainedConversationRow(current, next);
    },
    queryKey: retainedRowKey(mailboxId, snapshot),
    refetchOnMount: true,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: shouldRetryOrpcError,
    staleTime: (query) =>
      query.state.dataUpdatedAt === 0 ? 0 : Number.POSITIVE_INFINITY,
  });

export const invalidateRetainedConversations = async (
  client: QueryClient,
  mailboxId: string,
  target: ReadonlySet<string> | "all",
  { excludeThreadIds }: { excludeThreadIds?: ReadonlySet<string> } = {}
) => {
  await client.invalidateQueries({
    predicate: ({ queryKey }) => {
      const [, _mailboxId, threadId] = queryKey;
      return (
        typeof threadId === "string" &&
        (target === "all" || target.has(threadId)) &&
        excludeThreadIds?.has(threadId) !== true
      );
    },
    queryKey: ["mail-retained-conversation", mailboxId],
    type: "active",
  });
};

export const updateRetainedConversationQuery = (
  client: QueryClient,
  mailboxId: string,
  matches: (row: MessageListItem) => boolean,
  update: (row: MessageListItem) => MessageListItem
) => {
  for (const [key, row] of client.getQueriesData<RetainedRow>({
    queryKey: ["mail-retained-conversation", mailboxId],
  })) {
    if (row && matches(row)) {
      const next = update(row);
      if (next !== row) {
        client.setQueryData(key, next);
      }
    }
  }
};

export const seedRetainedConversationIfFiltered = (
  client: QueryClient,
  listKey: ReturnType<typeof getMessagesQueryKey>,
  previous: MessageListItem,
  next: MessageListItem
) => {
  const [, mailboxId] = listKey;
  const cache = client.getQueryCache();
  if (
    !isRetainedFilter(listKey) ||
    isOrganizationApiMailboxId(mailboxId) ||
    previous.draftId ||
    isMessageInMailbox(previous, "drafts") ||
    // oxlint-disable-next-line unicorn/prefer-array-some -- QueryCache exposes find, not some.
    cache.find({ queryKey: listKey, type: "active" }) === undefined
  ) {
    return;
  }

  const options = retainedConversationQueryOptions(mailboxId, previous);
  if (client.getQueryState(options.queryKey) !== undefined) {
    return;
  }

  const query = cache.build(client, client.defaultQueryOptions(options));
  // Keep the optimistic row alive until React subscribes after the list update.
  const unpin = new QueryObserver(client, {
    ...options,
    enabled: false,
  }).subscribe(noop);
  let release = unpin;
  const timeout = setTimeout(() => {
    release();
  }, 5000);
  const unsubscribe = cache.subscribe((event) => {
    if (
      event.query.queryHash === query.queryHash &&
      (event.type === "observerAdded" || event.type === "removed")
    ) {
      release();
    }
  });
  release = () => {
    clearTimeout(timeout);
    unsubscribe();
    unpin();
  };
  client.setQueryData(options.queryKey, next);
};
