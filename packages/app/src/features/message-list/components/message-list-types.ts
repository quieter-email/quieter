import type { IconSvgElement } from "@hugeicons/react";
import type { KeyboardShortcutId } from "@quieter/app/features/hotkeys/domain/keyboard-shortcuts";
import type {
  MailboxActions,
  MailboxPendingActions,
} from "@quieter/app/features/mailbox/components/mailbox-action-handlers";
import type {
  MessageLabelsTarget,
  MessageLabelsUpdate,
} from "@quieter/app/features/message-labels/domain/message-label-updates";
import type {
  ListMessagesPageResult,
  MailboxCategory,
  MessageListItem,
} from "@quieter/app/lib/mail";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import type { ReactNode, RefObject } from "react";

import type { ScheduledSentSource } from "../../scheduled-send/components/use-scheduled-sent-rows";

export type ThreadPressGesture = {
  additive: boolean;
  range: boolean;
};

export type MessageListMailboxContext = {
  badge: ReactNode;
  emailAddress: string;
  displayName?: string | null;
  mailboxActions: MailboxActions;
  mailboxId: string;
  mailboxProvider: "api" | "gmail" | "managed";
  originalMessageIds: ReadonlyMap<string, string>;
  originalThreadId: string;
  pendingActions: MailboxPendingActions;
};

export type ReaderNavigation = {
  onNext?: () => void;
  onPrevious?: () => void;
  position?: number;
  total?: number;
};

export type MessageListProps = {
  queueNavigation?: ReaderNavigation;
  renderDetail: (navigation: ReaderNavigation) => ReactNode;
  searchHandle?: RefObject<(() => void) | null>;
  wideCompactRows?: boolean;
  activeMailbox: MailboxCategory;
  activeMessageId?: string | null;
  activeThreadId?: string | null;
  canSearchImportant?: boolean;
  mailboxId: string;
  mailboxProvider: "api" | "gmail" | "managed";
  error: unknown;
  focusedBulkJobId?: string | null;
  hasNextPage: boolean;
  hasPendingSources?: boolean;
  incompleteSources?: boolean;
  headerAddon?: ReactNode;
  isError: boolean;
  isFetchingNextPage: boolean;
  isPending: boolean;
  isRefreshing: boolean;
  suppressEmptyState?: boolean;
  suppressInboxZero?: boolean;
  mailboxActions: MailboxActions;
  mailboxContextsByThreadId?: ReadonlyMap<string, MessageListMailboxContext>;
  messages: ListMessagesPageResult[];
  listNotices?: ReactNode;
  scheduledSentSources?: readonly ScheduledSentSource[];
  onActivateMessage: (messageId: string, threadId: string) => Promise<boolean>;
  onClearFocusedBulkJob?: () => void;
  /** Plain row click on the already-open thread closes the reading pane (same as back). */
  onDeactivateActiveMessage: () => void;
  onFilterByLabel?: (label: MailboxLabel, mailboxId: string) => void;
  onLoadMore: () => void;
  onKeyboardOpenMessage?: () => void;
  onOpenSidebar?: () => void;
  onOpenDraft: (message: MessageListItem) => void;
  onRefresh: () => void;
  onSearch: (query: string) => void;
  pendingActions: MailboxPendingActions;
  searchQuery: string;
  searchMailboxes?: readonly {
    mailboxId: string;
    mailboxProvider: "gmail" | "managed";
  }[];
  selectionScopeKey?: string;
};

export type MessageListBulkLabels = {
  isPending: boolean;
  labels?: readonly MailboxLabel[];
  mailboxId: string;
  onApply: (updates: MessageLabelsUpdate[]) => Promise<void>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  targets: readonly MessageLabelsTarget[];
};

export type MessageListMatchingLabels = {
  disabledReason?: string;
  isPending?: boolean;
  labels?: readonly MailboxLabel[];
  mailboxId: string;
  onApply: (change: {
    kind: "add-labels" | "remove-labels";
    labelId: string;
  }) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
};

export type MessageListSelectionScope = {
  allMatching: boolean;
  disabled: boolean;
  loadedCount: number;
  matchingDescription: string;
  matchingLabel: string;
  onSelectMatching: () => void;
  onSelectPicked: () => void;
  pickedCount: number;
  unavailableReason: string | null;
};

export type MessageListBulkAction = {
  destructive?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  icon: IconSvgElement;
  id: string;
  label: string;
  onSelect?: () => void | Promise<void>;
  /** Gets its own header button whenever the row is wide enough to hold one. */
  promoted?: boolean;
  shortcutId?: KeyboardShortcutId;
};
