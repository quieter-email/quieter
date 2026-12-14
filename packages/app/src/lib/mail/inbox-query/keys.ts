import type { MailboxCategory } from "@quieter/app/lib/mail";
import type { MailListCategory } from "@quieter/mail/data-plane";
import { isOrganizationApiMailboxId } from "@quieter/mail/messages";
import {
  parseStructuredSearchQuery,
  serializeStructuredSearchState,
} from "@quieter/mail/search";

export const normalizeSearchQuery = (
  searchQuery: string | null | undefined,
  mailboxId: string
) => {
  if (isOrganizationApiMailboxId(mailboxId)) {
    return searchQuery?.trim() || undefined;
  }
  const normalized = serializeStructuredSearchState(
    parseStructuredSearchQuery(searchQuery?.trim() ?? "")
  );
  return normalized && normalized.length > 0 ? normalized : undefined;
};

export const getMessagesQueryKey = (
  mailboxId: string,
  mailbox: MailListCategory,
  searchQuery?: string | null
) =>
  [
    "messages",
    mailboxId,
    mailbox,
    normalizeSearchQuery(searchQuery, mailboxId) ?? "",
  ] as const;

export const getSidebarMailCountQueryKey = (
  mailboxId: string,
  mailbox: MailboxCategory
) => [...getMessagesQueryKey(mailboxId, mailbox), "sidebar-count"] as const;

export const getRetainedConversationQueryKey = (
  mailboxId: string,
  threadId: string,
  sandboxMessageId?: string
) =>
  [
    "mail-retained-conversation",
    mailboxId,
    threadId,
    ...(sandboxMessageId === undefined ? [] : [sandboxMessageId]),
  ] as const;

export const isRetainedFilter = (
  queryKey: ReturnType<typeof getMessagesQueryKey>
) => {
  const [, _mailboxId, category, search] = queryKey;
  return (
    category !== "drafts" &&
    (search !== "" ||
      category === "important" ||
      category === "later" ||
      category === "unread")
  );
};

export const getLiveSyncQueryKey = (
  mailboxId: string,
  mailbox: MailListCategory,
  searchQuery?: string | null
) =>
  [
    ...getMessagesQueryKey(mailboxId, mailbox, searchQuery),
    "live-sync",
  ] as const;

export const parsePageToken = (value: unknown): string | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
};
