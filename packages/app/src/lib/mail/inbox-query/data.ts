import {
  addUnreadLabel,
  MAILBOX_LABELS,
  applyLabelIdChanges,
  isMessageUnread,
  removeUnreadLabel,
} from "@quieter/app/lib/mail";
import type {
  ListMessagesPageResult,
  MessageListItem,
  ThreadMessagesResult,
} from "@quieter/app/lib/mail";
import type { MailCommand } from "@quieter/mail/data-plane";
import {
  getMessageSortTimestamp,
  isInboxPlacementMessage,
} from "@quieter/mail/messages";

export { getMessageSortTimestamp } from "@quieter/mail/messages";

export type MessagesQueryData = {
  pages: (ListMessagesPageResult & { refreshing?: true })[];
  pageParams: (string | undefined)[];
};

export type MessageMetadataMutationResult = {
  isImportant?: boolean;
  id: string;
  labelIds?: string[];
  isUnread: boolean;
};

export type ThreadMetadataMutationResult = {
  isImportant?: boolean;
  threadId: string;
  messages: MessageMetadataMutationResult[];
};

export type LabelChangeSet = {
  addLabelIds?: readonly string[];
  removeLabelIds?: readonly string[];
};

export const isMessagesQueryData = (
  value: unknown
): value is MessagesQueryData => {
  if (!(typeof value === "object" && value !== null)) {
    return false;
  }

  return (
    "pages" in value &&
    Array.isArray(value.pages) &&
    "pageParams" in value &&
    Array.isArray(value.pageParams)
  );
};

const buildCachedMessageLookup = (
  data: MessagesQueryData | undefined,
  pageCount = data?.pages.length ?? 0
) => {
  const messagesById = new Map<string, MessageListItem>();

  for (const page of data?.pages.slice(0, pageCount) ?? []) {
    for (const message of page.messages) {
      messagesById.set(message.id, message);
    }
  }

  return messagesById;
};

export const mergeMessagePreservingLoadedDetails = (
  currentMessage: MessageListItem,
  syncedMessage: MessageListItem
): MessageListItem => ({
  ...syncedMessage,
  attachments: syncedMessage.attachments ?? currentMessage.attachments,
  bodyHtml: syncedMessage.bodyHtml ?? currentMessage.bodyHtml,
  bodyText: syncedMessage.bodyText ?? currentMessage.bodyText,
  draftAnchor: syncedMessage.draftAnchor ?? currentMessage.draftAnchor,
  draftId: syncedMessage.draftId ?? currentMessage.draftId,
  inlineImages: syncedMessage.inlineImages ?? currentMessage.inlineImages,
  isImportant: syncedMessage.isImportant ?? currentMessage.isImportant,
  senderAvatarUrls:
    syncedMessage.senderAvatarUrls ??
    (currentMessage.senderAvatarUrls?.pictureId
      ? undefined
      : currentMessage.senderAvatarUrls),
  snooze: syncedMessage.snooze ?? currentMessage.snooze,
  threadAttachmentCount:
    syncedMessage.threadAttachmentCount ?? currentMessage.threadAttachmentCount,
  threadAttachmentNames:
    syncedMessage.threadAttachmentNames ?? currentMessage.threadAttachmentNames,
  threadHasIncoming:
    syncedMessage.threadHasIncoming ?? currentMessage.threadHasIncoming,
  threadInboxIncomingMessageIds:
    syncedMessage.threadInboxIncomingMessageIds ??
    currentMessage.threadInboxIncomingMessageIds,
  threadIsImportant:
    syncedMessage.threadIsImportant ?? currentMessage.threadIsImportant,
  threadLatestMessageId:
    syncedMessage.threadLatestMessageId ?? currentMessage.threadLatestMessageId,
  threadMessageCount:
    syncedMessage.threadMessageCount ?? currentMessage.threadMessageCount,
  threadUnreadMessageIds:
    syncedMessage.threadUnreadMessageIds ??
    currentMessage.threadUnreadMessageIds,
  unsubscribeKey: syncedMessage.unsubscribeKey ?? currentMessage.unsubscribeKey,
  unsubscribeMailto:
    syncedMessage.unsubscribeMailto ?? currentMessage.unsubscribeMailto,
  unsubscribeOneClick:
    syncedMessage.unsubscribeOneClick ?? currentMessage.unsubscribeOneClick,
  unsubscribeStatus:
    currentMessage.unsubscribeStatus === "requested"
      ? "requested"
      : syncedMessage.unsubscribeStatus,
  unsubscribeUrl:
    syncedMessage.unsubscribeOneClick === true
      ? undefined
      : (syncedMessage.unsubscribeUrl ?? currentMessage.unsubscribeUrl),
});

export const mergeRefreshedMailboxPagesIntoQueryData = (
  previous: MessagesQueryData | undefined,
  refreshedPages: ListMessagesPageResult[],
  refreshedPageParams: (string | undefined)[],
  options: {
    preserveUnrefreshedPages?: boolean;
    rowScope?: "message" | "thread";
  } = {}
): MessagesQueryData => {
  if (previous === undefined || previous.pages.length === 0) {
    return { pageParams: refreshedPageParams, pages: refreshedPages };
  }

  const cachedById = buildCachedMessageLookup(previous);
  const pages = refreshedPages.map((page) => ({
    ...page,
    messages: page.messages.map((message) => {
      const previousMessage = cachedById.get(message.id);
      return previousMessage
        ? mergeMessagePreservingLoadedDetails(previousMessage, message)
        : message;
    }),
  }));
  const lastRefreshedPage = refreshedPages.at(-1);
  if (
    options.preserveUnrefreshedPages === false ||
    refreshedPages.length >= previous.pages.length ||
    (lastRefreshedPage?.nextPageToken ?? "") === ""
  ) {
    return { pageParams: refreshedPageParams, pages };
  }

  // Thread lists hold one anchor per thread, and a new reply changes the anchor id.
  const getRowKey =
    options.rowScope === "thread"
      ? (message: MessageListItem) => message.threadId
      : (message: MessageListItem) => message.id;
  const preservedRowKeys = new Set(
    pages.flatMap((page) => page.messages.map(getRowKey))
  );
  const preservedPages: ListMessagesPageResult[] = [];
  for (const page of previous.pages.slice(refreshedPages.length)) {
    const messages = page.messages.filter(
      (message) => !preservedRowKeys.has(getRowKey(message))
    );
    for (const message of messages) {
      preservedRowKeys.add(getRowKey(message));
    }
    preservedPages.push({ ...page, messages });
  }
  while (preservedPages.at(-1)?.messages.length === 0) {
    preservedPages.pop();
  }
  if (preservedPages.length === 0) {
    return { pageParams: refreshedPageParams, pages };
  }

  return {
    pageParams: [
      ...refreshedPageParams,
      ...previous.pageParams.slice(
        refreshedPages.length,
        refreshedPages.length + preservedPages.length
      ),
    ],
    pages: [...pages, ...preservedPages],
  };
};

export const updateFirstPageHistoryId = (
  data: MessagesQueryData | undefined,
  historyId: string,
  changeVersion?: string
): MessagesQueryData | undefined => {
  const firstPage = data?.pages[0];
  if (
    !data ||
    !firstPage ||
    (firstPage.historyId === historyId &&
      (changeVersion === undefined ||
        firstPage.changeVersion === changeVersion))
  ) {
    return data;
  }

  return {
    ...data,
    pages: [
      {
        ...firstPage,
        changeVersion: changeVersion ?? firstPage.changeVersion,
        historyId,
      },
      ...data.pages.slice(1),
    ],
  };
};

export const updateMessagesInQueryData = (
  data: MessagesQueryData | undefined,
  predicate: (message: MessageListItem) => boolean,
  updater: (message: MessageListItem) => MessageListItem
): MessagesQueryData | undefined => {
  if (!data) {
    return data;
  }

  let hasChanges = false;
  const pages = data.pages.map((page) => {
    let pageChanged = false;
    const messages = page.messages.map((message) => {
      if (!predicate(message)) {
        return message;
      }

      const nextMessage = updater(message);
      if (nextMessage === message) {
        return message;
      }

      hasChanges = true;
      pageChanged = true;
      return nextMessage;
    });

    return pageChanged ? { ...page, messages } : page;
  });

  return hasChanges ? { ...data, pages } : data;
};

export const updateMessageInQueryData = (
  data: MessagesQueryData | undefined,
  messageId: string,
  updater: (message: MessageListItem) => MessageListItem
) =>
  updateMessagesInQueryData(
    data,
    (message) => message.id === messageId,
    updater
  );

export const findMessageInQueryData = (
  data: MessagesQueryData | undefined,
  messageId: string
) => {
  for (const page of data?.pages ?? []) {
    for (const message of page.messages) {
      if (message.id === messageId) {
        return message;
      }
    }
  }

  return undefined;
};

export const removeMessagesFromQueryData = (
  data: MessagesQueryData | undefined,
  predicate: (message: MessageListItem) => boolean
): MessagesQueryData | undefined => {
  if (!data) {
    return data;
  }

  let hasChanges = false;
  const pages = data.pages.map((page) => {
    const messages = page.messages.filter((message) => !predicate(message));
    if (messages.length === page.messages.length) {
      return page;
    }

    hasChanges = true;
    return { ...page, messages };
  });

  return hasChanges ? { ...data, pages } : data;
};

export const updateMessageInThreadData = (
  data: ThreadMessagesResult | undefined,
  messageId: string,
  updater: (message: MessageListItem) => MessageListItem
): ThreadMessagesResult | undefined =>
  updateMessagesInThreadData(
    data,
    (message) => message.id === messageId,
    updater
  );

export const updateMessagesInThreadData = (
  data: ThreadMessagesResult | undefined,
  predicate: (message: MessageListItem) => boolean,
  updater: (message: MessageListItem) => MessageListItem
): ThreadMessagesResult | undefined => {
  if (!data) {
    return data;
  }

  let hasChanges = false;
  const messages = data.messages.map((message) => {
    if (!predicate(message)) {
      return message;
    }

    const nextMessage = updater(message);
    if (nextMessage === message) {
      return message;
    }

    hasChanges = true;
    return nextMessage;
  });

  return hasChanges ? { ...data, messages } : data;
};

export const upsertMessageInThreadData = (
  data: ThreadMessagesResult | undefined,
  nextMessage: MessageListItem
): ThreadMessagesResult | undefined => {
  if (!data || data.threadId !== nextMessage.threadId) {
    return data;
  }

  const currentIndex = data.messages.findIndex(
    (message) => message.id === nextMessage.id
  );
  if (currentIndex !== -1) {
    return updateMessageInThreadData(data, nextMessage.id, (message) =>
      mergeMessagePreservingLoadedDetails(message, nextMessage)
    );
  }

  const messageOrder = new Map(
    data.messages.map((message, index) => [message.id, index])
  );
  const messages = [...data.messages, nextMessage].toSorted((left, right) => {
    const timestampDifference =
      getMessageSortTimestamp(left) - getMessageSortTimestamp(right);
    if (timestampDifference !== 0) {
      return timestampDifference;
    }

    const leftOrder = messageOrder.get(left.id) ?? Number.MAX_SAFE_INTEGER;
    const rightOrder = messageOrder.get(right.id) ?? Number.MAX_SAFE_INTEGER;
    return leftOrder - rightOrder;
  });

  return { ...data, messages };
};

export const removeMessagesFromThreadData = (
  data: ThreadMessagesResult | undefined,
  predicate: (message: MessageListItem) => boolean
): ThreadMessagesResult | undefined => {
  if (!data) {
    return data;
  }

  const messages = data.messages.filter((message) => !predicate(message));
  return messages.length === data.messages.length
    ? data
    : { ...data, messages };
};

export const markMessageReadLocally = (
  message: MessageListItem
): MessageListItem => {
  if (!isMessageUnread(message)) {
    return message;
  }
  return {
    ...message,
    isUnread: false,
    labelIds: removeUnreadLabel(message.labelIds),
  };
};

export const markMessageUnreadLocally = (
  message: MessageListItem
): MessageListItem => {
  if (isMessageUnread(message)) {
    return message;
  }
  return {
    ...message,
    isUnread: true,
    labelIds: addUnreadLabel(message.labelIds),
  };
};

const areLabelIdsEquivalent = (
  left: readonly string[] | undefined,
  right: readonly string[] | undefined
) => {
  const leftLength = left?.length ?? 0;
  const rightLength = right?.length ?? 0;
  if (leftLength === 0 && rightLength === 0) {
    return true;
  }
  if (left === undefined || right === undefined || leftLength !== rightLength) {
    return false;
  }

  const rightSet = new Set(right);
  for (const labelId of left) {
    if (!rightSet.has(labelId)) {
      return false;
    }
  }

  return true;
};

export const applyMessageMetadata = (
  message: MessageListItem,
  next: {
    labelIds?: string[];
    isUnread: boolean;
    threadLabelIds?: string[];
    isImportant?: boolean;
    threadIsImportant?: boolean;
  }
): MessageListItem => {
  const threadLabelIds = next.threadLabelIds ?? message.threadLabelIds;
  if (
    message.isImportant === (next.isImportant ?? message.isImportant) &&
    message.threadIsImportant ===
      (next.threadIsImportant ?? message.threadIsImportant) &&
    message.isUnread === next.isUnread &&
    areLabelIdsEquivalent(message.labelIds, next.labelIds) &&
    areLabelIdsEquivalent(message.threadLabelIds, threadLabelIds)
  ) {
    return message;
  }

  return {
    ...message,
    isImportant: next.isImportant ?? message.isImportant,
    isUnread: next.isUnread,
    labelIds: next.labelIds,
    threadIsImportant: next.threadIsImportant ?? message.threadIsImportant,
    threadLabelIds,
  };
};

export const toMessageMetadataById = (
  updates: readonly MessageMetadataMutationResult[]
) => new Map(updates.map((update) => [update.id, update] as const));

export const applyMessageLabelChangesLocally = (
  message: MessageListItem,
  changes: LabelChangeSet
) => {
  const labelIds = applyLabelIdChanges(message.labelIds, changes);
  return applyMessageMetadata(message, {
    isUnread: isMessageUnread({ labelIds }),
    labelIds,
  });
};

export const applyThreadLabelChangesLocally = (
  message: MessageListItem,
  changes: LabelChangeSet
) => {
  const labelIds = applyLabelIdChanges(message.labelIds, changes);
  const threadLabelIds = applyLabelIdChanges(
    message.threadLabelIds ?? message.labelIds,
    changes
  );
  return applyMessageMetadata(message, {
    isUnread: isMessageUnread({ labelIds }),
    labelIds,
    threadLabelIds,
  });
};

const mergeSyncedMessages = (
  currentMessages: readonly MessageListItem[],
  updatedMessages: readonly MessageListItem[],
  removedMessageIds: readonly string[],
  replacedThreadIds: readonly string[],
  hasContinuation: boolean
) => {
  const updatedMessagesById = new Map(
    updatedMessages.map((message) => [message.id, message] as const)
  );
  const removedMessageIdsSet = new Set(removedMessageIds);
  const replacedThreads = new Set(replacedThreadIds);
  const loadedReplacedThreads = new Set<string>();
  const nextMessages = currentMessages.flatMap((message) => {
    if (replacedThreads.has(message.threadId)) {
      loadedReplacedThreads.add(message.threadId);
    }
    const synced = updatedMessagesById.get(message.id);
    if (
      removedMessageIdsSet.has(message.id) ||
      (replacedThreads.has(message.threadId) && synced === undefined)
    ) {
      return [];
    }

    return [
      synced ? mergeMessagePreservingLoadedDetails(message, synced) : message,
    ];
  });
  const nextMessageIds = new Set(nextMessages.map((message) => message.id));
  const oldestLoadedMessage = currentMessages.at(-1);
  const oldestLoadedTimestamp = oldestLoadedMessage
    ? getMessageSortTimestamp(oldestLoadedMessage)
    : Number.NEGATIVE_INFINITY;

  for (const updatedMessage of updatedMessages) {
    if (
      !nextMessageIds.has(updatedMessage.id) &&
      (!hasContinuation ||
        loadedReplacedThreads.has(updatedMessage.threadId) ||
        getMessageSortTimestamp(updatedMessage) >= oldestLoadedTimestamp)
    ) {
      nextMessages.push(updatedMessage);
      nextMessageIds.add(updatedMessage.id);
    }
  }

  return nextMessages;
};

const sortMessages = (
  messages: MessageListItem[],
  currentMessages: readonly MessageListItem[]
) => {
  const currentMessageOrder = new Map(
    currentMessages.map((message, index) => [message.id, index] as const)
  );

  messages.sort((left, right) => {
    const timestampDifference =
      getMessageSortTimestamp(right) - getMessageSortTimestamp(left);
    if (timestampDifference !== 0) {
      return timestampDifference;
    }

    const leftOrder =
      currentMessageOrder.get(left.id) ?? Number.MAX_SAFE_INTEGER;
    const rightOrder =
      currentMessageOrder.get(right.id) ?? Number.MAX_SAFE_INTEGER;
    return leftOrder - rightOrder;
  });
};

const paginateMessages = (
  data: MessagesQueryData,
  messages: MessageListItem[]
): ListMessagesPageResult[] => {
  const pages: ListMessagesPageResult[] = [];
  let messageIndex = 0;

  for (const [pageIndex, page] of data.pages.entries()) {
    const remainingMessageCount = messages.length - messageIndex;
    if (pageIndex > 0 && remainingMessageCount <= 0) {
      break;
    }

    const basePageSize =
      page.messages.length > 0 || pageIndex > 0
        ? page.messages.length
        : remainingMessageCount;
    const pageSize =
      pageIndex === data.pages.length - 1
        ? Math.max(basePageSize, remainingMessageCount)
        : basePageSize;
    const pageMessages = messages.slice(messageIndex, messageIndex + pageSize);

    pages.push({ ...page, messages: pageMessages });
    messageIndex += pageMessages.length;
  }

  if (pages.length === 0) {
    pages.push({ ...data.pages[0], messages: [] });
  }

  return pages;
};

export const applySyncDeltaToQueryData = (
  data: MessagesQueryData | undefined,
  updatedMessages: readonly MessageListItem[],
  removedMessageIds: readonly string[],
  replacedThreadIds: readonly string[] = []
): MessagesQueryData | undefined => {
  if (data === undefined || data.pages.length === 0) {
    return data;
  }

  const currentMessages = data.pages.flatMap((page) => page.messages);
  if (
    !currentMessages.length &&
    !updatedMessages.length &&
    !removedMessageIds.length &&
    !replacedThreadIds.length
  ) {
    return data;
  }

  const nextMessages = mergeSyncedMessages(
    currentMessages,
    updatedMessages,
    removedMessageIds,
    replacedThreadIds,
    Boolean(data.pages.at(-1)?.nextPageToken)
  );
  sortMessages(nextMessages, currentMessages);
  const nextPages = paginateMessages(data, nextMessages);

  return {
    ...data,
    pageParams: data.pageParams.slice(0, nextPages.length),
    pages: nextPages,
  };
};

/** Puts a row back into a list that held it, even past the loaded window. */
export const restoreMessageInQueryData = (
  data: MessagesQueryData | undefined,
  message: MessageListItem
): MessagesQueryData | undefined => {
  if (
    data === undefined ||
    data.pages.length === 0 ||
    findMessageInQueryData(data, message.id)
  ) {
    return data;
  }
  const currentMessages = data.pages.flatMap((page) => page.messages);
  const nextMessages = [...currentMessages, message];
  sortMessages(nextMessages, currentMessages);
  return { ...data, pages: paginateMessages(data, nextMessages) };
};

export const getMailCommandUpdater =
  (command: MailCommand) => (message: MessageListItem) => {
    if (command.kind === "set-importance") {
      if (
        message.labelIds?.some(
          (id) => id === MAILBOX_LABELS.sent || id === MAILBOX_LABELS.drafts
        ) ??
        false
      ) {
        return message;
      }
      return { ...message, isImportant: command.important };
    }
    if (command.kind === "set-placement") {
      if (
        command.placement === "done"
          ? !isInboxPlacementMessage(message)
          : message.labelIds === undefined ||
            message.labelIds.some(
              (id) =>
                id === MAILBOX_LABELS.sent ||
                id === MAILBOX_LABELS.drafts ||
                id === MAILBOX_LABELS.spam ||
                id === MAILBOX_LABELS.trash
            )
      ) {
        return message;
      }
      const next = applyMessageLabelChangesLocally(message, {
        addLabelIds:
          command.placement === "inbox" ? [MAILBOX_LABELS.inbox] : [],
        removeLabelIds:
          command.placement === "done" ? [MAILBOX_LABELS.inbox] : [],
      });
      return {
        ...next,
        threadLabelIds:
          command.placement === "inbox"
            ? [
                ...new Set([
                  ...(message.threadLabelIds ?? []),
                  MAILBOX_LABELS.inbox,
                ]),
              ]
            : message.threadLabelIds,
      };
    }
    if (command.kind === "set-read") {
      return command.read
        ? markMessageReadLocally(message)
        : markMessageUnreadLocally(message);
    }
    if (command.kind === "set-labels") {
      return applyMessageLabelChangesLocally(message, {
        addLabelIds: command.addIds,
        removeLabelIds: command.removeIds,
      });
    }
    if (command.kind === "delete-permanently") {
      return message;
    }
    if (command.destination === "spam") {
      return applyThreadLabelChangesLocally(message, {
        addLabelIds: [MAILBOX_LABELS.spam],
        removeLabelIds: [MAILBOX_LABELS.inbox],
      });
    }
    if (command.destination === "trash") {
      return applyThreadLabelChangesLocally(message, {
        addLabelIds: [MAILBOX_LABELS.trash],
        removeLabelIds: [
          MAILBOX_LABELS.inbox,
          MAILBOX_LABELS.spam,
          MAILBOX_LABELS.sent,
          MAILBOX_LABELS.drafts,
        ],
      });
    }
    return applyThreadLabelChangesLocally(message, {
      addLabelIds: [MAILBOX_LABELS.inbox],
      removeLabelIds: [MAILBOX_LABELS.spam, MAILBOX_LABELS.trash],
    });
  };
