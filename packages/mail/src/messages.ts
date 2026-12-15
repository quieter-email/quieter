import type { ComposeDraftAnchor } from "./compose/schema";
import type { MailCategory, MailListCategory } from "./data-plane";
import type { OtpToken } from "./otp-token";
import type { SenderAvatarUrls } from "./sender-avatar";
import { isMailSnoozeLiveStatus } from "./snooze";
import type { MailSnoozeState } from "./snooze";

export type { MailCategory as MailboxCategory } from "./data-plane";

export const MAILBOX_LABELS = {
  done: "DONE",
  drafts: "DRAFT",
  inbox: "INBOX",
  sent: "SENT",
  spam: "SPAM",
  trash: "TRASH",
  unread: "UNREAD",
} as const;

export const MAIL_UNREAD_LABEL = MAILBOX_LABELS.unread;

export const isInboxPlacementMessage = ({
  labelIds,
}: {
  labelIds?: readonly string[];
}): boolean =>
  labelIds?.includes(MAILBOX_LABELS.inbox) === true &&
  !labelIds.some((label) => ["DRAFT", "SPAM", "TRASH"].includes(label));

export const isIncomingInboxMessage = (message: {
  labelIds?: readonly string[];
}): boolean =>
  isInboxPlacementMessage(message) &&
  message.labelIds?.includes(MAILBOX_LABELS.sent) !== true;

export type MailConversationFolder = "active" | "spam" | "trash";

export const getMailConversationFolder = (message: {
  draftId?: string;
  labelIds?: readonly string[];
}): MailConversationFolder | undefined => {
  const { draftId, labelIds } = message;
  if (
    (draftId ?? "") !== "" ||
    labelIds?.includes(MAILBOX_LABELS.drafts) === true
  ) {
    return undefined;
  }
  if (labelIds?.includes(MAILBOX_LABELS.trash) === true) {
    return "trash";
  }
  return labelIds?.includes(MAILBOX_LABELS.spam) === true ? "spam" : "active";
};

export const isIncomingConversationMessage = (message: {
  direction?: "inbound" | "outbound";
  draftId?: string;
  labelIds?: readonly string[];
}): boolean =>
  getMailConversationFolder(message) !== undefined &&
  message.direction !== "outbound" &&
  message.labelIds?.includes(MAILBOX_LABELS.sent) !== true;

export const getConversationPlacementCategory = (
  hasIncoming: boolean,
  threadLabelIds: readonly string[]
): "done" | "inbox" | "sent" => {
  if (threadLabelIds.includes(MAILBOX_LABELS.inbox)) {
    return "inbox";
  }
  return hasIncoming ? "done" : "sent";
};

export type MessageHeader = { name: string; value: string };

export type MessagePart = {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { attachmentId?: string; size?: number; data?: string };
  parts?: MessagePart[];
};

export type MessageListItem = {
  wasRetainedInSearch?: boolean;
  scheduledSend?: { sendAt: string; timeZone: string };
  snooze?: MailSnoozeState;
  otpToken?: OtpToken;
  isImportant?: boolean;
  threadIsImportant?: boolean;
  threadHasIncoming?: boolean;
  threadUnreadMessageIds?: string[];
  receivedAt?: string;
  id: string;
  threadId: string;
  threadLabelIds?: string[];
  threadInboxIncomingMessageIds?: string[];
  threadLatestMessageId?: string;
  threadMessageCount?: number;
  threadAttachmentCount?: number;
  threadAttachmentNames?: string[];
  threadFiles?: ThreadFile[];
  draftId?: string;
  baseRevision?: string;
  sourceRevision?: string;
  draftAnchor?: ComposeDraftAnchor;
  snippet?: string;
  subject?: string;
  from?: string;
  to?: string;
  cc?: string;
  deliveredTo?: string[];
  direction?: "inbound" | "outbound";
  bcc?: string;
  inReplyTo?: string;
  replyTo?: string;
  messageHeaderId?: string;
  references?: string;
  date?: string;
  internalDate?: string;
  bodyHtml?: string;
  bodyText?: string;
  attachments?: MessageAttachment[];
  inlineImages?: (MessageAttachment & { contentId: string })[];
  apiSource?: {
    canCreateMailbox: boolean;
    canManageMailbox: boolean;
    includedInMailbox: boolean;
    organizationId: string;
    senderAddress: string;
    senderMailboxId: string | null;
  };
  unsubscribeKey?: string;
  unsubscribeStatus?: "requested" | "confirming";
  unsubscribeMailto?: string;
  unsubscribeOneClick?: boolean;
  unsubscribeUrl?: string;
  senderAvatarUrls?: SenderAvatarUrls;
  senderDomainAuthenticated?: boolean;
  labelIds?: string[];
  isUnread?: boolean;
};

export const getMessageSortTimestamp = (
  message: Pick<MessageListItem, "date" | "internalDate">
): number => {
  const source = message.internalDate ?? message.date;
  if (source === null || source === undefined || source === "") {
    return 0;
  }

  const numeric = Number(source);
  const parsedDate = Number.isFinite(numeric)
    ? new Date(numeric)
    : new Date(source);
  const timestamp = parsedDate.getTime();

  return Number.isNaN(timestamp) ? 0 : timestamp;
};

export const getLatestConversationMessageId = (
  messages: readonly Pick<
    MessageListItem,
    "id" | "date" | "internalDate" | "draftId" | "labelIds"
  >[]
): string | undefined => {
  let latestId: string | undefined;
  let latestTime = 0;
  for (const message of messages) {
    if (getMailConversationFolder(message) !== "active") {
      continue;
    }
    const timestamp = getMessageSortTimestamp(message);
    if (
      latestId === undefined ||
      timestamp > latestTime ||
      (timestamp === latestTime && message.id > latestId)
    ) {
      latestTime = timestamp;
      latestId = message.id;
    }
  }
  return latestId;
};

export type MessageAttachment = {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  size: number;
};

export const formatAttachmentSize = (size: number): string => {
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${Math.max(1, Math.round(size / 1024))} KB`;
  }

  const megabytes = size / (1024 * 1024);
  return `${megabytes >= 10 ? Math.round(megabytes) : megabytes.toFixed(1)} MB`;
};

export const FILE_METADATA_PAGE_LIMIT = 500;

export type ThreadFile = MessageAttachment & {
  messageId: string;
  from?: string;
  timestamp: number;
};

export type MessageInspectorResult = {
  id: string;
  snippet?: string;
  subject?: string;
  from?: string;
  to?: string;
  cc?: string;
  bcc?: string;
  replyTo?: string;
  messageHeaderId?: string;
  references?: string;
  date?: string;
  internalDate?: string;
  headers: MessageHeader[];
  payload?: MessagePart;
  raw?: string;
  rawText?: string;
};

const API_MAILBOX_ID_PREFIX = "api:";

export const getOrganizationApiMailboxId = (organizationId: string): string =>
  `${API_MAILBOX_ID_PREFIX}${organizationId}`;

export const parseOrganizationApiMailboxId = (
  mailboxId: string
): string | null => {
  const normalized = mailboxId.trim();
  return normalized.startsWith(API_MAILBOX_ID_PREFIX)
    ? normalized.slice(API_MAILBOX_ID_PREFIX.length)
    : null;
};

export const isOrganizationApiMailboxId = (mailboxId: string): boolean =>
  parseOrganizationApiMailboxId(mailboxId) !== null;

export const MAX_CONVERSATION_ROWS_BATCH_SIZE = 25;

export type ConversationListRow = {
  threadId: string;
  row: MessageListItem | null;
};

export type ListConversationRowsResult = {
  conversations: ConversationListRow[];
};

export type ListMessagesPageResult = {
  changeVersion?: string;
  messages: MessageListItem[];
  nextPageToken?: string;
  resultSizeEstimate?: number;
  historyId?: string;
};

export type ThreadMessagesResult = {
  snooze?: MailSnoozeState;
  threadId: string;
  snippet?: string;
  subject?: string;
  messages: MessageListItem[];
};

export type MailLabelListItem = { id: string; name: string; type?: string };

export type MailboxSyncDelta = {
  changeVersion?: string;
  historyId?: string;
  hasChanges: boolean;
  refreshFirstPage: boolean;
  refreshThreadIds?: string[];
  removedMessageIds: string[];
  replacedThreadIds?: string[];
  requiresFullRefresh: boolean;
  updatedMessages: MessageListItem[];
};

const normalizeLabelIds = (
  labelIds: readonly string[] | undefined
): string[] | undefined => {
  if (labelIds === undefined) {
    return undefined;
  }

  const normalized = [
    ...new Set(
      labelIds.flatMap((labelId) => {
        const normalizedLabelId = labelId.trim();
        return normalizedLabelId ? [normalizedLabelId] : [];
      })
    ),
  ];
  return normalized;
};

export const removeUnreadLabel = (
  labelIds: readonly string[] | undefined
): string[] | undefined =>
  normalizeLabelIds(
    labelIds?.filter((labelId) => labelId !== MAIL_UNREAD_LABEL)
  );

export const addUnreadLabel = (
  labelIds: readonly string[] | undefined
): string[] | undefined =>
  normalizeLabelIds([...(labelIds ?? []), MAIL_UNREAD_LABEL]);

export const applyLabelIdChanges = (
  labelIds: readonly string[] | undefined,
  changes: {
    addLabelIds?: readonly string[];
    removeLabelIds?: readonly string[];
  }
): string[] | undefined => {
  const nextLabelIds = new Set(labelIds);

  for (const labelId of changes.removeLabelIds ?? []) {
    nextLabelIds.delete(labelId);
  }

  for (const labelId of changes.addLabelIds ?? []) {
    const normalizedLabelId = labelId.trim();
    if (!normalizedLabelId) {
      continue;
    }
    nextLabelIds.add(normalizedLabelId);
  }

  return normalizeLabelIds([...nextLabelIds]);
};

export const isMessageUnread = (message: {
  isUnread?: boolean;
  labelIds?: string[];
}): boolean =>
  message.isUnread ?? message.labelIds?.includes(MAIL_UNREAD_LABEL) === true;

export const hasRenderableMessageBody = (message: {
  bodyHtml?: string | null;
  bodyText?: string | null;
}): boolean =>
  (message.bodyHtml?.trim() ?? "").length > 0 ||
  (message.bodyText?.trim() ?? "").length > 0;

export const isMessageInMailbox = (
  message: {
    labelIds?: string[];
    isImportant?: boolean;
    threadIsImportant?: boolean;
    snooze?: MailSnoozeState;
  },
  mailbox: MailListCategory
): boolean => {
  const { labelIds } = message;
  if (mailbox === "all") {
    return (
      labelIds?.some(
        (label) =>
          label === MAILBOX_LABELS.spam || label === MAILBOX_LABELS.trash
      ) !== true
    );
  }
  if (mailbox === "later") {
    return (
      message.snooze !== undefined &&
      isMailSnoozeLiveStatus(message.snooze.status) &&
      labelIds?.some((label) =>
        ["SPAM", "TRASH", "DRAFT", "SENT"].includes(label)
      ) !== true
    );
  }
  if (mailbox === "done") {
    return (
      labelIds !== undefined &&
      !labelIds.some((label) =>
        ["INBOX", "SPAM", "TRASH", "DRAFT", "SENT"].includes(label)
      )
    );
  }
  if (mailbox === "important") {
    return (
      (message.threadIsImportant ?? message.isImportant ?? false) &&
      labelIds?.some((label) =>
        ["SPAM", "TRASH", "DRAFT", "SENT"].includes(label)
      ) !== true
    );
  }
  if (labelIds?.includes(MAILBOX_LABELS[mailbox]) !== true) {
    return false;
  }

  if (mailbox === "trash") {
    return true;
  }

  if (labelIds?.includes(MAILBOX_LABELS.trash)) {
    return false;
  }

  if (mailbox !== "spam" && labelIds?.includes(MAILBOX_LABELS.spam)) {
    return false;
  }

  return true;
};

export const getMessageQuarantineFolder = (
  message: { labelIds?: string[] },
  mailbox: MailCategory
): "spam" | "trash" | null => {
  const { labelIds } = message;
  if (labelIds === undefined) {
    if (mailbox === "trash") {
      return "trash";
    }
    return mailbox === "spam" ? "spam" : null;
  }

  if (labelIds.includes(MAILBOX_LABELS.trash)) {
    return "trash";
  }

  if (labelIds.includes(MAILBOX_LABELS.spam)) {
    return "spam";
  }

  return null;
};

export const isMessageExcludedFromMailbox = (
  message: { labelIds?: string[]; threadLabelIds?: string[] },
  mailbox: MailListCategory
): boolean => {
  const { labelIds } = message;
  if (labelIds === undefined || mailbox === "drafts") {
    return false;
  }

  const inTrash = labelIds.includes(MAILBOX_LABELS.trash);
  const inSpam = !inTrash && labelIds.includes(MAILBOX_LABELS.spam);

  if (mailbox === "trash") {
    return !(
      inTrash || message.threadLabelIds?.includes(MAILBOX_LABELS.trash) === true
    );
  }

  if (mailbox === "spam") {
    return (
      inTrash ||
      !(
        inSpam || message.threadLabelIds?.includes(MAILBOX_LABELS.spam) === true
      )
    );
  }

  return inSpam || inTrash;
};

export const getMessageWebUrl = (
  webOrigin: string,
  reference: {
    mailbox?: MailCategory;
    mailboxId: string;
    messageId: string;
    threadId: string;
  }
): string => {
  const url = new URL("/", webOrigin);
  url.search = new URLSearchParams(reference).toString();
  return url.href;
};

export const describeMailAttachments = <T extends MessageAttachment | string>(
  attachments: readonly T[]
): { attachment: T; invitation: boolean; title: string }[] => {
  const items = attachments.map((attachment) => {
    const { fileName, mimeType } =
      typeof attachment === "string"
        ? { fileName: attachment, mimeType: "" }
        : attachment;
    const mime = mimeType.split(";")[0]?.trim().toLowerCase();
    const invitation =
      mime === "text/calendar" ||
      fileName.trim().toLowerCase().endsWith(".ics");
    return {
      attachment,
      invitation,
      title: invitation ? "Calendar invitation" : fileName,
    };
  });
  const invitations = items.filter((item) => item.invitation);
  if (invitations.length > 1) {
    for (const [index, item] of invitations.entries()) {
      item.title = `Calendar invitation ${index + 1}`;
    }
  }
  return items;
};

export const isPdfAttachment = (
  mimeType: string,
  fileName: string
): boolean => {
  const mime = mimeType.split(";")[0]?.trim().toLowerCase();
  return mime === "application/pdf" || /\.pdf$/iu.test(fileName.trim());
};
