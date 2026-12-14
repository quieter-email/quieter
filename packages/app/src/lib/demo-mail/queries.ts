import {
  isMessageInMailbox,
  isMessageUnread,
  MAILBOX_LABELS,
} from "@quieter/app/lib/mail";
import type {
  ListMessagesPageResult,
  MessageListItem,
  ThreadMessagesResult,
} from "@quieter/app/lib/mail";
import type { MailListCategory } from "@quieter/mail/data-plane";
import {
  getLatestConversationMessageId,
  getMessageSortTimestamp,
  isIncomingConversationMessage,
} from "@quieter/mail/messages";
import {
  parseAbsoluteDate,
  parseStructuredSearchQuery,
} from "@quieter/mail/search";
import type { StructuredMailSearch } from "@quieter/mail/search";

export const filterDemoMail = (
  messages: MessageListItem[],
  input: {
    category?: MailListCategory;
    labels: readonly { id: string; name: string }[];
    conditions: { search: StructuredMailSearch; matchMode: "all" | "any" }[];
  }
) => {
  const labels = new Map(
    input.labels.flatMap((label) => [
      [label.id.toLowerCase(), label.id],
      [label.name.toLowerCase(), label.id],
    ])
  );
  const now = Date.now();
  const importantThreads = new Set(
    messages
      .filter(
        (message) =>
          message.isImportant === true &&
          !(
            message.labelIds?.some(
              (id) =>
                id === MAILBOX_LABELS.spam ||
                id === MAILBOX_LABELS.trash ||
                id === MAILBOX_LABELS.drafts ||
                id === MAILBOX_LABELS.sent
            ) ?? false
          )
      )
      .map((message) => message.threadId)
  );
  const inboxIncomingIdsByThread = new Map<string, string[]>();
  for (const message of messages) {
    if (
      isMessageInMailbox(message, "inbox") &&
      message.labelIds?.some((id) =>
        ["SENT", "DRAFT", "SPAM", "TRASH"].includes(id)
      ) !== true
    ) {
      const ids = inboxIncomingIdsByThread.get(message.threadId) ?? [];
      ids.push(message.id);
      inboxIncomingIdsByThread.set(message.threadId, ids);
    }
  }
  const inboxThreads = new Set(inboxIncomingIdsByThread.keys());
  const snoozedThreads = new Set(
    messages
      .filter((message) => isMessageInMailbox(message, "later"))
      .map((message) => message.threadId)
  );
  return messages
    .map((message) => ({
      ...message,
      threadInboxIncomingMessageIds:
        inboxIncomingIdsByThread.get(message.threadId) ?? [],
      threadIsImportant: importantThreads.has(message.threadId),
    }))
    .filter((message) => {
      if (
        (input.category && !isMessageInMailbox(message, input.category)) ||
        (input.category === "done" &&
          (inboxThreads.has(message.threadId) ||
            snoozedThreads.has(message.threadId)))
      ) {
        return false;
      }
      const text = [
        message.subject,
        message.from,
        message.to,
        message.snippet,
        message.bodyText,
      ]
        .join(" ")
        .toLowerCase();
      return input.conditions.every(({ search, matchMode }) => {
        const matches = search.filters.map((filter) => {
          const value = filter.value.toLowerCase();
          const timestamp = getMessageSortTimestamp(message);
          let matched = false;
          // oxlint-disable-next-line default-case -- The typed filter union is exhaustively checked.
          switch (filter.type) {
            case "after":
            case "before": {
              const boundary = parseAbsoluteDate(filter.value)?.getTime();
              if (boundary === undefined) {
                break;
              }
              matched =
                filter.type === "after"
                  ? timestamp >= boundary
                  : timestamp < boundary;
              break;
            }
            case "older_than":
            case "newer_than": {
              const duration = /^(?<amount>\d+)(?<unit>[dmy])$/u.exec(
                value
              )?.groups;
              if (duration !== undefined) {
                const days: Record<string, number> = { d: 1, m: 30, y: 365 };
                const boundary =
                  now -
                  Number(duration.amount) * days[duration.unit] * 86_400_000;
                matched =
                  filter.type === "older_than"
                    ? timestamp < boundary
                    : timestamp >= boundary;
              }
              break;
            }
            case "has": {
              matched =
                value === "attachment" &&
                (message.attachments?.length ?? 0) > 0;
              break;
            }
            case "is": {
              const flags: Record<string, boolean> = {
                done:
                  isMessageInMailbox(message, "done") &&
                  !inboxThreads.has(message.threadId) &&
                  !snoozedThreads.has(message.threadId),
                inbound:
                  message.direction !== "outbound" &&
                  message.labelIds?.some(
                    (label) =>
                      label === MAILBOX_LABELS.sent ||
                      label === MAILBOX_LABELS.drafts
                  ) !== true,
                inbox: isMessageInMailbox(message, "inbox"),
                later: isMessageInMailbox(message, "later"),
                outbound:
                  message.direction === "outbound" ||
                  message.labelIds?.some(
                    (label) =>
                      label === MAILBOX_LABELS.sent ||
                      label === MAILBOX_LABELS.drafts
                  ) === true,
                read: !isMessageUnread(message),
                sent: isMessageInMailbox(message, "sent"),
                spam: message.labelIds?.includes(MAILBOX_LABELS.spam) ?? false,
                trash:
                  message.labelIds?.includes(MAILBOX_LABELS.trash) ?? false,
                unread: isMessageUnread(message),
              };
              matched = flags[value] ?? false;
              break;
            }
            case "label": {
              matched =
                message.labelIds?.includes(labels.get(value) ?? "") ?? false;
              break;
            }
            case "header": {
              return false;
            }
            case "bcc":
            case "cc":
            case "content":
            case "filename":
            case "from":
            case "subject":
            case "to": {
              const fields: Record<string, (string | null | undefined)[]> = {
                bcc: [message.bcc],
                cc: [message.cc],
                content: [message.bodyText, message.snippet],
                filename:
                  message.attachments?.map(
                    (attachment) => attachment.fileName
                  ) ?? [],
                from: [message.from],
                subject: [message.subject],
                to: [message.to],
              };
              matched =
                fields[filter.type]?.some(
                  (field) => field?.toLowerCase().includes(value) ?? false
                ) ?? false;
            }
          }
          return filter.negated === true ? !matched : matched;
        });
        if (search.text) {
          matches.push(text.includes(search.text.toLowerCase()));
        }
        return matchMode === "any"
          ? matches.some(Boolean)
          : matches.every(Boolean);
      });
    });
};

export const listDemoMail = (
  messages: MessageListItem[],
  input: {
    category: MailListCategory;
    historyId: string;
    labels: readonly { id: string; name: string }[];
    maxResults?: number;
    pageToken?: string;
    query?: string;
  }
): ListMessagesPageResult => {
  const search = parseStructuredSearchQuery(input.query ?? "");
  let matching = filterDemoMail(messages, {
    category: input.category,
    conditions: [{ matchMode: "all", search }],
    labels: input.labels,
  });
  if (input.category === "all") {
    const publishedThreadIds = new Set(
      matching
        .filter((message) => !isMessageInMailbox(message, "drafts"))
        .map(({ threadId }) => threadId)
    );
    matching = matching.filter(
      (message) =>
        !isMessageInMailbox(message, "drafts") ||
        !publishedThreadIds.has(message.threadId)
    );
  }
  const draftResultThreads = new Set(
    matching
      .filter((message) => isMessageInMailbox(message, "drafts"))
      .map(({ threadId }) => threadId)
  );
  const threadSummaries = new Map<
    string,
    {
      attachmentNames: string[];
      hasIncoming: boolean;
      labelIds: Set<string>;
      messageCount: number;
      members: MessageListItem[];
    }
  >();
  for (const message of messages) {
    const summary = threadSummaries.get(message.threadId) ?? {
      attachmentNames: [],
      hasIncoming: false,
      labelIds: new Set<string>(),
      members: [],
      messageCount: 0,
    };
    summary.members.push(message);
    for (const id of message.labelIds ?? []) {
      summary.labelIds.add(id);
    }
    summary.hasIncoming ||= isIncomingConversationMessage(message);
    if (
      input.category === "drafts" ||
      draftResultThreads.has(message.threadId) ||
      message.labelIds?.includes(MAILBOX_LABELS.drafts) !== true
    ) {
      summary.attachmentNames.push(
        ...(message.attachments?.map((attachment) => attachment.fileName) ?? [])
      );
      summary.messageCount += 1;
    }
    threadSummaries.set(message.threadId, summary);
  }
  const offset = Number(input.pageToken ?? 0);
  const start = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
  const limit = Math.min(100, Math.max(1, input.maxResults ?? 50));
  const page = matching.slice(start, start + limit).map((message) => {
    const summary = threadSummaries.get(message.threadId);
    return {
      ...message,
      threadAttachmentCount: summary?.attachmentNames.length,
      threadAttachmentNames: summary?.attachmentNames,
      threadHasIncoming: summary?.hasIncoming,
      threadLabelIds: [...(summary?.labelIds ?? [])],
      threadLatestMessageId: getLatestConversationMessageId(
        summary?.members ?? []
      ),
      threadMessageCount: summary?.messageCount,
    };
  });
  return {
    historyId: input.historyId,
    messages: page,
    nextPageToken:
      start + limit < matching.length ? String(start + limit) : undefined,
    resultSizeEstimate: matching.length,
  };
};

export const getDemoMailThread = (
  messages: MessageListItem[],
  threadId: string
): ThreadMessagesResult => {
  const thread = messages.filter((message) => message.threadId === threadId);
  const threadIsImportant = thread.some(
    (message) =>
      message.isImportant === true &&
      !(
        message.labelIds?.some(
          (id) =>
            id === MAILBOX_LABELS.spam ||
            id === MAILBOX_LABELS.trash ||
            id === MAILBOX_LABELS.drafts ||
            id === MAILBOX_LABELS.sent
        ) ?? false
      )
  );
  const threadLabelIds = [
    ...new Set(thread.flatMap((message) => message.labelIds ?? [])),
  ];
  const threadInboxIncomingMessageIds = thread
    .filter(
      (message) =>
        isMessageInMailbox(message, "inbox") &&
        message.labelIds?.some((id) =>
          ["SENT", "DRAFT", "SPAM", "TRASH"].includes(id)
        ) !== true
    )
    .map((message) => message.id);
  return {
    messages: thread.toReversed().map((message) => ({
      ...message,
      threadInboxIncomingMessageIds,
      threadIsImportant,
      threadLabelIds,
    })),
    snippet: thread[0]?.snippet,
    snooze: thread
      .map((message) => message.snooze)
      .filter((state) => state !== undefined)
      .toSorted((left, right) => right.version - left.version)
      .at(0),
    subject: thread[0]?.subject,
    threadId,
  };
};
