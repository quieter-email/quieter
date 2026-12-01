import { isMessageUnread } from "./messages";
import type { MessageListItem } from "./messages";
import { extractSenderEmail } from "./sender-avatar";

const compactMessageDateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const fullMessageDateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "long",
  timeStyle: "short",
});
const messageListTimeFormatter = new Intl.DateTimeFormat(undefined, {
  timeStyle: "short",
});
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
  format: "compact" | "full"
): string => {
  const parsed = getParsedMessageDate(message);
  if (parsed === null) {
    return "";
  }

  return (
    format === "compact"
      ? compactMessageDateFormatter
      : fullMessageDateFormatter
  ).format(parsed);
};

export const formatMessageListDate = (
  message: MessageDateSource,
  referenceDate = new Date()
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
    return messageListTimeFormatter.format(parsed);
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
  const name = decodedName && decodedName !== email ? decodedName : "";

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
