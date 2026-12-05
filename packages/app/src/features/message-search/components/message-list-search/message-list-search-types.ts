import type { MailCategory } from "@quieter/mail/data-plane";
import type { ReactNode, RefObject } from "react";

export type MessageListSearchProps = {
  activeMailbox: MailCategory;
  activeMessageId: string | null | undefined;
  focusSearchRef?: RefObject<(() => void) | null>;
  isRefreshing: boolean;
  mailboxId: string;
  mailboxProvider: "api" | "gmail" | "managed";
  onRefresh: () => void | Promise<void>;
  /** Present only where related emails can be found for one mailbox. */
  onFindRelated?: (query: string) => void;
  onScrollToTop: () => boolean | Promise<boolean>;
  onSearch: (query: string) => void;
  onSearchScopeChange: (mailbox: MailCategory, query: string) => void;
  searchQuery: string;
  /** Extra header controls rendered before Refresh. */
  toolbarActions?: ReactNode;
  searchMailboxes?: readonly {
    mailboxId: string;
    mailboxProvider: "gmail" | "managed";
  }[];
};

export type PendingFocusTarget =
  | { kind: "segment"; index: number; selectAll?: boolean; toEnd?: boolean }
  | { kind: "text"; index?: number; toEnd?: boolean };

export type DropdownDirection = "next" | "previous";

export type SearchOverlayState = {
  activeDateFilterIndex: number | null;
  activeDropdownIndex: number | null;
  datePopoverLeft: number;
  isDropdownOpen: boolean;
};
