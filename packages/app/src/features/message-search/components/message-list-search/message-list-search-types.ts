import type { SearchFilterChip } from "@quieter/app/features/message-search/state/message-list-search-state";
import type { MailCategory } from "@quieter/mail/data-plane";
import type { ReactNode, RefObject } from "react";

export type MessageListSearchProps = {
  activeMailbox: MailCategory;
  activeMessageId: string | null | undefined;
  attachmentCount?: number;
  canSearchImportant: boolean;
  focusSearchRef?: RefObject<(() => void) | null>;
  heading: ReactNode;
  isRefreshing: boolean;
  mailboxId: string;
  mailboxProvider: "api" | "gmail" | "managed";
  onRefresh: () => void | Promise<void>;
  /** Present only where related emails can be found for one mailbox. */
  onFindRelated?: (query: string) => void;
  onScrollToTop: () => boolean | Promise<boolean>;
  onSearch: (query: string) => void;
  onSearchScopeChange: (
    mailbox: MailCategory | undefined,
    query: string
  ) => void;
  resultCount?: number;
  searchFolder?: MailCategory;
  searchQuery: string;
  /** Extra header controls rendered before the scroll-to-top button. */
  toolbarActions?: ReactNode;
  unreadCount?: number;
  wide?: boolean;
  searchMailboxes?: readonly {
    mailboxId: string;
    mailboxProvider: "gmail" | "managed";
  }[];
};

export type SearchFilterRow = {
  id: string;
  filter: SearchFilterChip;
};
