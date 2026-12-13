import {
  getMessageSortTimestamp,
  isIncomingConversationMessage,
  isIncomingInboxMessage,
  isMessageInMailbox,
  isMessageUnread,
} from "./messages";
import type { MessageListItem } from "./messages";
import type { ScheduledSendStatus } from "./scheduled-send";
import { extractSenderEmail } from "./sender-avatar";

type MessageTimeFormat = "12h" | "24h";
const messageTimeFormatters = new Map<string, Intl.DateTimeFormat>();

const getMessageTimeFormatter = (
  timeFormat?: MessageTimeFormat,
  dateStyle?: "medium" | "long"
) => {
  const key = `${timeFormat}:${dateStyle}`;
  let formatter = messageTimeFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(undefined, {
      dateStyle,
      hour12: timeFormat === "12h" ? true : undefined,
      hourCycle: timeFormat === "24h" ? "h23" : undefined,
      timeStyle: "short",
    });
    messageTimeFormatters.set(key, formatter);
  }
  return formatter;
};

const messageListCurrentYearDateFormatter = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
});
const messageListPreviousYearDateFormatter = new Intl.DateTimeFormat(
  undefined,
  {
    day: "numeric",
    month: "short",
    year: "numeric",
  }
);

type MessageDateSource = {
  date?: string;
  internalDate?: string;
};

export const getParsedMessageDate = (
  message: MessageDateSource
): Date | null => {
  const source = message.internalDate ?? message.date;
  if (!source) {
    return null;
  }

  const numeric = Number(source);
  const parsed = Number.isFinite(numeric)
    ? new Date(numeric)
    : new Date(source);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

export const formatMessageDate = (
  message: MessageDateSource,
  format: "compact" | "full",
  timeFormat?: MessageTimeFormat
): string => {
  const parsed = getParsedMessageDate(message);
  if (parsed === null) {
    return "";
  }

  return getMessageTimeFormatter(
    timeFormat,
    format === "compact" ? "medium" : "long"
  ).format(parsed);
};

export const formatMessageListDate = (
  message: MessageDateSource,
  referenceDate = new Date(),
  timeFormat?: MessageTimeFormat
): string => {
  const parsed = getParsedMessageDate(message);
  if (!parsed) {
    return "";
  }

  const isCurrentYear = parsed.getFullYear() === referenceDate.getFullYear();
  const isToday =
    isCurrentYear &&
    parsed.getMonth() === referenceDate.getMonth() &&
    parsed.getDate() === referenceDate.getDate();

  if (isToday) {
    return getMessageTimeFormatter(timeFormat).format(parsed);
  }

  return (
    isCurrentYear
      ? messageListCurrentYearDateFormatter
      : messageListPreviousYearDateFormatter
  ).format(parsed);
};

export type ParsedSender = {
  display: string;
  email: string;
  name: string;
};

export const parseSender = (from?: string): ParsedSender => {
  if (!from) {
    return { display: "", email: "", name: "" };
  }

  const display = from.trim();
  const email = extractSenderEmail(display) ?? "";
  const bracketMatch = /^(?<name>.*?)<\s*[^<>@\s]+@[^<>@\s]+\s*>/u.exec(
    display
  );
  const rawNameSource =
    bracketMatch?.groups?.name ??
    (email ? display.replace(email, "") : display);
  const rawName = rawNameSource.trim();
  const decodedName = (
    rawName.startsWith('"') && rawName.endsWith('"')
      ? rawName
          .slice(1, -1)
          .replaceAll(/\\(?<character>["\\])/gu, "$<character>")
      : rawName.replaceAll(/[<>]/gu, "")
  ).trim();
  const name = decodedName.toLowerCase() === email ? "" : decodedName;

  return { display, email, name };
};

export type ThreadParticipant = {
  label: string;
  email?: string;
  avatarUrlLight?: string;
  avatarUrlDark?: string;
  fallbackLabel: string;
};

export type ThreadListEntry = {
  isImportant: boolean;
  threadId: string;
  anchorMessage: MessageListItem;
  messages: MessageListItem[];
  threadLabelIds: string[];
  participants: ThreadParticipant[];
  subject: string;
  preview: string;
  messageCount: number;
  attachmentCount: number;
  attachmentNames: string[];
  unreadCount: number;
};

const buildParticipant = (message: MessageListItem): ThreadParticipant => {
  const sender = parseSender(message.from);
  const label =
    sender.name || sender.email || sender.display || "Unknown sender";

  return {
    avatarUrlDark: message.senderAvatarUrls?.dark,
    avatarUrlLight: message.senderAvatarUrls?.light,
    email: sender.email || undefined,
    fallbackLabel: (label.trim().charAt(0) || "?").toUpperCase(),
    label,
  };
};

const getParticipantKey = (participant: ThreadParticipant): string =>
  participant.email ?? participant.label.toLowerCase();

export const getThreadLabelIds = (
  messages: readonly { labelIds?: string[]; threadLabelIds?: string[] }[]
): string[] => [
  ...new Set(
    messages.flatMap(
      (message) => message.threadLabelIds ?? message.labelIds ?? []
    )
  ),
];

const createThreadEntry = (message: MessageListItem): ThreadListEntry => {
  const participant = buildParticipant(message);
  const preview = message.snippet?.trim();
  const subject = message.subject?.trim();

  return {
    anchorMessage: message,
    attachmentCount:
      message.threadAttachmentCount ?? message.attachments?.length ?? 0,
    attachmentNames:
      message.threadAttachmentNames ??
      message.attachments?.map((attachment) => attachment.fileName) ??
      [],
    isImportant: message.threadIsImportant ?? message.isImportant ?? false,
    messageCount: Math.max(1, message.threadMessageCount ?? 0),
    messages: [message],
    participants: [participant],
    preview: preview ?? "",
    subject: subject === undefined || subject === "" ? "(No subject)" : subject,
    threadId: message.threadId,
    threadLabelIds: getThreadLabelIds([message]),
    unreadCount:
      message.threadUnreadMessageIds?.length ??
      Number(isMessageUnread(message)),
  };
};

const updateThreadEntry = (
  existingThread: ThreadListEntry,
  message: MessageListItem
) => {
  existingThread.messages.push(message);
  existingThread.isImportant ||=
    message.threadIsImportant ?? message.isImportant ?? false;
  existingThread.threadLabelIds = getThreadLabelIds(existingThread.messages);
  existingThread.messageCount = Math.max(
    existingThread.messageCount,
    existingThread.messages.length,
    message.threadMessageCount ?? 0
  );
  const countSummary = existingThread.messages.find(
    (threadMessage) => threadMessage.threadAttachmentCount !== undefined
  );
  existingThread.attachmentCount =
    countSummary?.threadAttachmentCount ??
    existingThread.messages.reduce(
      (count, threadMessage) =>
        count + (threadMessage.attachments?.length ?? 0),
      0
    );
  const attachmentSummary = existingThread.messages.find(
    (threadMessage) => threadMessage.threadAttachmentNames !== undefined
  );
  existingThread.attachmentNames =
    attachmentSummary?.threadAttachmentNames ??
    existingThread.messages.flatMap(
      (threadMessage) =>
        threadMessage.attachments?.map((attachment) => attachment.fileName) ??
        []
    );

  const snippet = message.snippet?.trim();
  if (
    existingThread.preview === "" &&
    snippet !== undefined &&
    snippet !== ""
  ) {
    existingThread.preview = snippet;
  }

  const subject = message.subject?.trim();
  if (
    existingThread.subject === "(No subject)" &&
    subject !== undefined &&
    subject !== ""
  ) {
    existingThread.subject = subject;
  }

  if (
    existingThread.anchorMessage.threadUnreadMessageIds === undefined &&
    isMessageUnread(message)
  ) {
    existingThread.unreadCount += 1;
  }

  const participant = buildParticipant(message);
  const participantKey = getParticipantKey(participant);
  const hasParticipant = existingThread.participants.some(
    (currentParticipant) =>
      getParticipantKey(currentParticipant) === participantKey
  );
  if (!hasParticipant) {
    existingThread.participants.push(participant);
  }
};

// Reuse ThreadListEntry objects when a thread's immutable message references are unchanged
// so memoized list rows skip re-rendering on single-thread mutations like mark-as-read.
const threadEntryCache = new WeakMap<MessageListItem, ThreadListEntry>();

export const buildThreadListEntries = (
  messages: readonly MessageListItem[]
): ThreadListEntry[] => {
  const groupsById = new Map<string, MessageListItem[]>();
  const orderedGroups: MessageListItem[][] = [];

  for (const message of messages) {
    const existingGroup = groupsById.get(message.threadId);
    if (existingGroup === undefined) {
      const nextGroup = [message];
      groupsById.set(message.threadId, nextGroup);
      orderedGroups.push(nextGroup);
      continue;
    }
    existingGroup.push(message);
  }

  return orderedGroups.map((group) => {
    const [anchor] = group;
    const cached = threadEntryCache.get(anchor);
    if (
      cached !== undefined &&
      cached.messages.length === group.length &&
      cached.messages.every((entry, index) => entry === group[index])
    ) {
      return cached;
    }

    const nextThread = createThreadEntry(anchor);
    for (let index = 1; index < group.length; index += 1) {
      updateThreadEntry(nextThread, group[index]);
    }
    threadEntryCache.set(anchor, nextThread);
    return nextThread;
  });
};

export const getAgendaThreads = (
  messages: readonly MessageListItem[],
  canReply: boolean,
  scheduledReplies: ReadonlySet<string>
): { thread: ThreadListEntry; priority: boolean; timestamp: number }[] =>
  buildThreadListEntries(messages).flatMap((thread) => {
    const message = thread.anchorMessage;
    if (
      !isIncomingInboxMessage(message) ||
      !isIncomingConversationMessage(message) ||
      isMessageInMailbox(message, "later") ||
      message.threadInboxIncomingMessageIds?.includes(message.id) === false
    ) {
      return [];
    }
    const recipient = message.replyTo
      ? parseSender(message.replyTo).email
      : thread.participants[0].email;
    const priority =
      canReply &&
      message.threadLatestMessageId === message.id &&
      !scheduledReplies.has(message.id) &&
      !!recipient &&
      !/^(?:(?:no|do[._-]?not)[._-]?reply|notifications?|alerts?)@/iu.test(
        recipient
      ) &&
      (thread.isImportant || thread.unreadCount > 0) &&
      !message.otpToken &&
      message.unsubscribeKey?.startsWith("list:") !== true &&
      !message.unsubscribeUrl &&
      !message.unsubscribeMailto;
    return [{ priority, thread, timestamp: getMessageSortTimestamp(message) }];
  });

export const getScheduledReplyIds = (
  mailboxId: string | null,
  rows:
    | readonly {
        mailboxId: string;
        replySourceMessageId: string | null;
        status: ScheduledSendStatus;
      }[]
    | undefined
): ReadonlySet<string> =>
  new Set(
    rows?.flatMap((row) =>
      row.mailboxId === mailboxId &&
      row.replySourceMessageId &&
      (row.status === "preparing" ||
        row.status === "scheduled" ||
        row.status === "sending" ||
        row.status === "uncertain")
        ? [row.replySourceMessageId]
        : []
    )
  );
