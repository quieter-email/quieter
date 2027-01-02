"use client";

import {
  ArrowTurnForwardIcon,
  Attachment01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  InboxIcon,
  ReplyIcon,
} from "@hugeicons/core-free-icons";
import {
  DELIVERY_PILL_TONES,
  getDeliveryStatusLabel,
  getDeliveryStatusTone,
} from "@quieter/app/features/message-delivery/domain/delivery-status";
import type { MessageDeliveryStatus } from "@quieter/app/features/message-delivery/domain/delivery-status";
import { ConversationLabels } from "@quieter/app/features/message-labels/components/conversation-labels";
import type {
  MessageListMailboxContext,
  MessageListProps,
} from "@quieter/app/features/message-list/components/message-list-types";
import type { useMessageListSelection } from "@quieter/app/features/message-list/components/use-message-list-selection";
import { createMailboxThreadMessageActionHandlers } from "@quieter/app/features/message-thread/components/message-action-handlers";
import type { MessageActionsContextMenuTarget } from "@quieter/app/features/message-thread/components/message-actions";
import { CopyVerificationCode } from "@quieter/app/features/verification-codes/components/copy-verification-code";
import { formatMessageListDate } from "@quieter/app/lib/gmail/message-utils";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import { MAILBOX_LABELS } from "@quieter/app/lib/mail";
import { describeMailAttachments } from "@quieter/app/lib/mail/attachments";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import {
  getConversationPlacementCategory,
  getMailConversationFolder,
  isIncomingConversationMessage,
} from "@quieter/mail/messages";
import { isMailSnoozeLiveStatus } from "@quieter/mail/snooze";
import { getParsedMessageDate } from "@quieter/mail/thread-list";
import type { RouterOutputs } from "@quieter/orpc";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import {
  MailListRowDetails,
  MailListRowSelectionMark,
  mailListRowFrameVariants,
  mailListRowParts,
  mailListRowSelectionCellVariants,
} from "@quieter/ui/mail-list-row";
import { Pill } from "@quieter/ui/pill";
import { Text } from "@quieter/ui/text";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { memo, useState } from "react";

import {
  getSenderInitials,
  MailSenderAvatar,
} from "../../../components/mail-sender-avatar";
import { MailSnoozeRowStatus } from "../../mailbox/components/mail-snooze-popover";
import {
  getMailSnoozeAction,
  getMailSnoozeStatusText,
} from "../../mailbox/domain/mail-snooze";
import { getMessageRowSummary } from "../domain/message-row-summary";
import type { MessageRowSummary } from "../domain/message-row-summary";
import { MailSearchHighlight } from "./mail-search-highlight";
import { createMessageRowHandlers } from "./message-row-handlers";
import { useMessageRowSwipe } from "./use-message-row-swipe";

type MessageRowSelectionGesture = {
  additive: boolean;
  range: boolean;
};

type MessageRowGestureEvent = {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
};

const getSelectionGesture = (
  event: MessageRowGestureEvent
): MessageRowSelectionGesture => ({
  additive: event.metaKey || event.ctrlKey,
  range: event.shiftKey,
});

const scheduledSendFormatters = new Map<string, Intl.DateTimeFormat>();

const getMessageRowOpenAriaLabel = (
  isActive: boolean,
  isDraftMailbox: boolean,
  description: string,
  mailboxEmailAddress?: string
) => {
  const sourceLabel = mailboxEmailAddress ? `, in ${mailboxEmailAddress}` : "";
  if (isDraftMailbox) {
    return `Open draft: ${description}${sourceLabel}`;
  }
  return `${isActive ? "Close" : "Open"} conversation: ${description}${sourceLabel}`;
};

const rowTimes = {
  "12h": new Intl.DateTimeFormat(undefined, {
    hour12: true,
    timeStyle: "short",
  }),
  "24h": new Intl.DateTimeFormat(undefined, {
    hourCycle: "h23",
    timeStyle: "short",
  }),
};
const weekdays = {
  long: new Intl.DateTimeFormat(undefined, { weekday: "long" }),
  short: new Intl.DateTimeFormat(undefined, { weekday: "short" }),
};

export const getMessageDayLabel = (
  date: Date,
  style: "long" | "short",
  reference = new Date()
) => {
  if (date.toDateString() === reference.toDateString()) {
    return null;
  }
  const boundary = new Date(reference);
  boundary.setHours(0, 0, 0, 0);
  boundary.setDate(boundary.getDate() - 1);
  if (date.toDateString() === boundary.toDateString()) {
    return "Yesterday";
  }
  boundary.setDate(boundary.getDate() - 5);
  if (date >= boundary && date < reference) {
    return weekdays[style].format(date);
  }
  return formatMessageListDate(
    { internalDate: String(date.getTime()) },
    reference
  );
};

type MessageRowProps = {
  dayHeading?: { count: number; label: string };
  searchQuery: string;
  wideCompactRows?: boolean;
  activeMailbox: MessageListProps["activeMailbox"];
  deliveryStatus?: MessageDeliveryStatus | null;
  gmailLabels: MailboxLabel[];
  isActive: boolean;
  isSelected: boolean;
  isSelectionMode: boolean;
  isThreadActionPending: boolean;
  mailboxActions: MessageListProps["mailboxActions"];
  mailboxContext?: MessageListMailboxContext;
  mailboxEmailAddress?: string;
  mailboxDisplayName?: string | null;
  mailboxId: string;
  mailboxProvider: MessageListProps["mailboxProvider"];
  /** How touch phones reach Done; undefined keeps the hover and focus action. */
  mobileDoneAction?: "button" | "swipe";
  offsetY: number;
  keepOpenOnPlacement?: boolean;
  onCloseExcluded?: () => void;
  onFilterByLabel?: MessageListProps["onFilterByLabel"];
  onOpenDraft: MessageListProps["onOpenDraft"];
  onKeyboardOpen?: () => void;
  onThreadFocus: (threadId: string | null) => void;
  onThreadIntent: (threadId: string | null) => void;
  onThreadPress: ReturnType<
    typeof useMessageListSelection
  >["handleThreadPress"];
  onThreadSelectionPress:
    | ReturnType<typeof useMessageListSelection>["handleThreadSelectionPress"]
    | null;
  className?: string;
  rowRef?: (element: HTMLLIElement | null) => void;
  dataIndex?: number;
  thread: ThreadListEntry;
  verificationCode?: RouterOutputs["mail"]["listVerificationCodes"]["items"][number];
  entrance?: MessageRowEntrance | null;
};

/** Delay in seconds from `startedAt`, the time in ms the batch was first seen. */
export type MessageRowEntrance = {
  delay: number;
  startedAt: number;
};

// Seconds. A batch of ten spreads across the full step; larger batches
// compress it so every visible row starts within `maxDelay`. `duration` is
// the longest `.message-row-arrival` animation in styles.css.
export const messageRowArrival = {
  duration: 0.44,
  maxDelay: 0.45,
  step: 0.05,
} as const;

type MessageRowContentProps = Omit<
  MessageRowProps,
  "className" | "dataIndex" | "dayHeading" | "entrance" | "offsetY" | "rowRef"
>;

const createRowThreadActions = ({
  activeMailbox,
  anchorMessage,
  mailboxActions,
  mailboxContext,
  mailboxProvider,
  keepOpenOnPlacement,
  onCloseExcluded,
  onOpenDraft,
}: {
  activeMailbox: MessageListProps["activeMailbox"];
  anchorMessage: ThreadListEntry["anchorMessage"];
  mailboxActions: MessageListProps["mailboxActions"];
  mailboxContext?: MessageListMailboxContext;
  mailboxProvider: MessageListProps["mailboxProvider"];
  keepOpenOnPlacement?: boolean;
  onCloseExcluded?: () => void;
  onOpenDraft: MessageListProps["onOpenDraft"];
}) => {
  const rowMailboxActions = mailboxContext?.mailboxActions ?? mailboxActions;
  const rowMailboxProvider = mailboxContext?.mailboxProvider ?? mailboxProvider;
  return {
    rowMailboxActions,
    threadActions: createMailboxThreadMessageActionHandlers({
      activeMailbox: anchorMessage.draftId ? "drafts" : activeMailbox,
      conversationFolder: getMailConversationFolder(anchorMessage),
      keepOpenOnPlacement,
      mailboxActions: rowMailboxActions,
      onCloseExcluded,
      onOpenDraft,
      restoreTrashLabel:
        rowMailboxProvider === "managed" ? "Restore from Trash" : undefined,
      supportsFolders: rowMailboxProvider !== "api",
      supportsLabels: rowMailboxProvider !== "api",
      supportsReadState: rowMailboxProvider !== "api",
      supportsUnsubscribe: rowMailboxProvider === "gmail",
    }),
  };
};

/** The row's actions for the list-level context menu. */
export const getMessageRowContextMenuTarget = ({
  activeMailbox,
  mailboxActions,
  mailboxContext,
  mailboxContextsByThreadId,
  mailboxId,
  mailboxProvider,
  keepOpenOnPlacement,
  onCloseExcluded,
  onDelete,
  onOpenDraft,
  onThreadSnooze,
  pendingActions,
  thread,
}: {
  activeMailbox: MessageListProps["activeMailbox"];
  mailboxActions: MessageListProps["mailboxActions"];
  mailboxContext?: MessageListMailboxContext;
  mailboxContextsByThreadId?: MessageListProps["mailboxContextsByThreadId"];
  mailboxId: string;
  mailboxProvider: MessageListProps["mailboxProvider"];
  keepOpenOnPlacement?: boolean;
  onCloseExcluded?: () => void;
  onDelete: (threads: ThreadListEntry[]) => void;
  onOpenDraft: MessageListProps["onOpenDraft"];
  onThreadSnooze: (thread: ThreadListEntry) => void;
  pendingActions: MessageListProps["pendingActions"];
  thread: ThreadListEntry;
}): MessageActionsContextMenuTarget => {
  const { anchorMessage } = thread;
  const snoozeAction = getMailSnoozeAction(
    anchorMessage.snooze,
    thread.messages
  );
  const { threadActions } = createRowThreadActions({
    activeMailbox,
    anchorMessage,
    keepOpenOnPlacement,
    mailboxActions,
    mailboxContext,
    mailboxProvider,
    onCloseExcluded,
    onOpenDraft,
  });
  if (threadActions.onDeleteDraft) {
    threadActions.onDeleteDraft = () => {
      onDelete([thread]);
    };
  }
  if (
    mailboxProvider === "managed" &&
    (mailboxContext?.mailboxActions ?? mailboxActions).canDeletePermanently
  ) {
    threadActions.onDeletePermanently = () => {
      onDelete([thread]);
    };
  }
  return {
    actions: threadActions,
    incomingSender:
      mailboxProvider !== "api" && activeMailbox !== "sent"
        ? (thread.messages.findLast(isIncomingConversationMessage)?.from ??
          undefined)
        : undefined,
    isMessageActionPending: pendingActions.isMessageActionPending(
      anchorMessage.id
    ),
    isThreadActionPending: pendingActions.isThreadActionPending(
      thread.threadId
    ),
    mailbox: anchorMessage.draftId ? "drafts" : activeMailbox,
    mailboxContextsByThreadId,
    mailboxId,
    message: { ...anchorMessage, threadIsImportant: thread.isImportant },
    snoozeEntry:
      snoozeAction === null
        ? undefined
        : {
            action: snoozeAction,
            onOpen: () => {
              onThreadSnooze(thread);
            },
          },
    threadLabelIds: thread.threadLabelIds,
  };
};

const MessageRowAvatar = ({
  isSelected,
  layout,
  onThreadSelectionPress,
  selectionAriaLabel,
  summary,
  showCheckbox,
  thread,
}: {
  isSelected: boolean;
  layout: "adaptive" | "stacked";
  onThreadSelectionPress: MessageRowProps["onThreadSelectionPress"];
  selectionAriaLabel: string;
  summary: MessageRowSummary;
  showCheckbox: boolean;
  thread: ThreadListEntry;
}) => {
  const avatar = (
    <MailSenderAvatar
      pictureId={summary.avatar?.pictureId}
      avatarUrlDark={summary.avatar?.dark}
      avatarUrlLight={summary.avatar?.light}
      size="xs"
      fallbackLabel={getSenderInitials(summary.avatarLabel)}
    />
  );
  if (!onThreadSelectionPress) {
    return (
      <div
        aria-hidden
        className={cn(
          mailListRowSelectionCellVariants({ layout }),
          "pointer-events-none"
        )}
      >
        <span className="flex size-9.5 items-center justify-center">
          {avatar}
        </span>
      </div>
    );
  }
  const handleSelectionPress = (event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    onThreadSelectionPress(thread, getSelectionGesture(event));
  };
  const handleSelectionKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== " " && event.key !== "Enter") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onThreadSelectionPress(thread, getSelectionGesture(event));
  };

  return (
    <div className={mailListRowSelectionCellVariants({ layout })}>
      <button
        aria-label={
          thread.anchorMessage.draftId && thread.preview
            ? `${selectionAriaLabel}, ${thread.preview}`
            : selectionAriaLabel
        }
        aria-pressed={isSelected}
        className={cn("group/selection", mailListRowParts.selectionButton)}
        onKeyDown={handleSelectionKeyDown}
        onMouseDown={handleSelectionPress}
        onMouseEnter={(event) => {
          event.currentTarget.dataset.hovered = "";
        }}
        onMouseLeave={(event) => {
          delete event.currentTarget.dataset.hovered;
        }}
        tabIndex={-1}
        type="button"
      >
        <span
          className={cn(
            "flex items-center justify-center transition duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out) group-data-hovered/selection:opacity-0 motion-safe:group-data-hovered/selection:scale-92",
            {
              "max-lg:opacity-0": showCheckbox && !isSelected,
              "opacity-0 motion-safe:scale-92": isSelected,
            }
          )}
        >
          {avatar}
        </span>

        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-0 flex items-center justify-center transition duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out)",
            {
              "max-lg:scale-100 max-lg:opacity-100":
                showCheckbox && !isSelected,
              "opacity-0 group-data-hovered/selection:opacity-100 motion-safe:scale-80 motion-safe:group-data-hovered/selection:scale-100":
                !isSelected,
            }
          )}
        >
          <MailListRowSelectionMark selected={isSelected} />
        </span>
      </button>
    </div>
  );
};

const MessageRowDetails = ({
  wideCompactRows,
  actions,
  deliveryStatus,
  isActive,
  isDraftMailbox,
  labels,
  searchQuery,
  mailboxName,
  summary,
  thread,
  touchActions,
  trailing,
  unread,
  verificationCode,
}: {
  actions?: ReactNode;
  deliveryStatus?: MessageDeliveryStatus | null;
  isActive: boolean;
  isDraftMailbox: boolean;
  labels?: ReactNode;
  searchQuery: string;
  mailboxName?: string;
  summary: MessageRowSummary;
  thread: ThreadListEntry;
  touchActions?: ReactNode;
  trailing?: ReactNode;
  unread: boolean;
  verificationCode?: MessageRowProps["verificationCode"];
  wideCompactRows?: boolean;
}) => {
  const outgoing =
    isDraftMailbox ||
    thread.anchorMessage.direction === "outbound" ||
    thread.anchorMessage.labelIds?.includes(MAILBOX_LABELS.sent) === true;
  const search = wideCompactRows !== true && searchQuery !== "";
  const { timeFormat } = useDateTimePreferences();
  const timestamp = getParsedMessageDate(thread.anchorMessage);
  const time = timestamp ? rowTimes[timeFormat].format(timestamp) : "--";
  const date = timestamp
    ? (getMessageDayLabel(timestamp, "short") ?? time)
    : "--";
  const attachmentNames = describeMailAttachments(thread.attachmentNames).map(
    (item) => item.title
  );
  const attachmentName =
    thread.attachmentCount === 1
      ? attachmentNames[0] || "1 attachment"
      : `${thread.attachmentCount} attachments`;
  const wideFilename = wideCompactRows === true && !summary.action;
  const attachment = thread.attachmentCount > 0 && (
    <span
      className="flex min-w-0 items-center gap-1.5 text-micro text-muted-fg"
      title={attachmentNames.join(", ") || attachmentName}
    >
      <Icon aria-hidden icon={Attachment01Icon} size={12} />
      <span
        className={cn("min-w-0 truncate", {
          "hidden @3xl:inline": wideFilename,
          "hidden lg:inline": search,
          "sr-only": !search && !wideFilename,
        })}
      >
        <MailSearchHighlight field="filename" text={attachmentName} />
      </span>
    </span>
  );
  const preview = <MailSearchHighlight field="content" text={thread.preview} />;
  const title = <MailSearchHighlight field="subject" text={summary.subject} />;
  return (
    <MailListRowDetails
      important={thread.isImportant}
      inset="list"
      actions={actions}
      active={isActive}
      badge={
        thread.anchorMessage.wasRetainedInSearch === true ? (
          <span className="text-caption text-muted-fg">Previous match</span>
        ) : undefined
      }
      senderSuffix={
        mailboxName ? `${outgoing ? "from" : "to"} ${mailboxName}` : undefined
      }
      layout={wideCompactRows === true ? "adaptive" : "stacked"}
      labels={labels}
      messageCount={isDraftMailbox ? undefined : thread.messageCount}
      preview={isDraftMailbox ? undefined : preview}
      footer={
        search ? (
          <div className="hidden min-w-0 flex-1 flex-col gap-3 lg:flex">
            <span className="truncate text-caption/4.5">{preview}</span>
            {attachment}
          </div>
        ) : undefined
      }
      metadata={
        <>
          {deliveryStatus !== undefined && deliveryStatus !== null && (
            <Pill
              shape="round"
              size="xs"
              tone={DELIVERY_PILL_TONES[getDeliveryStatusTone(deliveryStatus)]}
            >
              {getDeliveryStatusLabel(deliveryStatus)}
            </Pill>
          )}
          {search ? (
            <span className="lg:hidden">{attachment}</span>
          ) : (
            attachment
          )}
          {summary.action && (
            <span
              className={cn(
                "flex shrink-0 items-center gap-1 text-caption whitespace-nowrap text-muted-fg",
                {
                  "@3xl:ms-5":
                    wideCompactRows === true &&
                    thread.attachmentCount === 0 &&
                    !deliveryStatus,
                }
              )}
            >
              <Icon
                aria-hidden
                icon={
                  summary.action === "reply" ? ReplyIcon : ArrowTurnForwardIcon
                }
                size={14}
              />
              {!deliveryStatus && (
                <span className="hidden @xs:inline">{summary.actionLabel}</span>
              )}
            </span>
          )}
        </>
      }
      sender={summary.label}
      senderEmail={summary.email}
      subject={
        isDraftMailbox ? (
          <>
            <Text
              as="span"
              className="mr-2"
              size="sm"
              tone="destructive"
              weight="medium"
            >
              Draft
            </Text>
            {title}
            {thread.preview && (
              <span
                className={cn("ms-3 text-muted-fg", { "lg:hidden": search })}
              >
                {preview}
              </span>
            )}
          </>
        ) : (
          title
        )
      }
      subjectTrailing={
        <>
          {thread.anchorMessage.scheduledSend !== undefined && (
            <Icon icon={Clock01Icon} size={12} tone="muted" />
          )}
          {thread.anchorMessage.snooze !== undefined &&
          isMailSnoozeLiveStatus(thread.anchorMessage.snooze.status) ? (
            <MailSnoozeRowStatus snooze={thread.anchorMessage.snooze} />
          ) : null}
          {verificationCode && (
            <CopyVerificationCode
              verificationCode={verificationCode}
              size="xs"
            />
          )}
        </>
      }
      timestamp={
        wideCompactRows === true && timestamp ? (
          <>
            <span className="@3xl:hidden">{date}</span>
            <span className="hidden @3xl:inline">{time}</span>
          </>
        ) : (
          date
        )
      }
      touchActions={touchActions}
      trailing={trailing}
      unread={unread}
    />
  );
};

type MessageRowSurfaceProps = {
  searchQuery: string;
  wideCompactRows?: boolean;
  activeMailbox: MessageListProps["activeMailbox"];
  anchorMessage: ThreadListEntry["anchorMessage"];
  deliveryStatus?: MessageDeliveryStatus | null;
  gmailLabels: MailboxLabel[];
  isActive: boolean;
  isDraftMailbox: boolean;
  isSelected: boolean;
  isThreadActionPending: boolean;
  mailboxActions: MessageListProps["mailboxActions"];
  mailboxContext?: MessageListMailboxContext;
  mailboxId: string;
  mailboxProvider: MessageListProps["mailboxProvider"];
  mobileDoneAction?: MessageRowProps["mobileDoneAction"];
  keepOpenOnPlacement?: boolean;
  onCloseExcluded?: () => void;
  onKeyboardOpen?: () => void;
  onFilterByLabel?: MessageListProps["onFilterByLabel"];
  onOpenDraft: MessageListProps["onOpenDraft"];
  onThreadFocus: (threadId: string | null) => void;
  onThreadIntent: (threadId: string | null) => void;
  onThreadPress: MessageRowProps["onThreadPress"];
  onThreadSelectionPress: MessageRowProps["onThreadSelectionPress"];
  openAriaLabel: string;
  selectionAriaLabel: string;
  summary: MessageRowSummary;
  showSelectionControl: boolean;
  thread: ThreadListEntry;
  unread: boolean;
  verificationCode?: MessageRowProps["verificationCode"];
};

const MessageRowSurface = ({
  searchQuery,
  wideCompactRows,
  activeMailbox,
  anchorMessage,
  deliveryStatus,
  gmailLabels,
  isActive,
  isDraftMailbox,
  isSelected,
  isThreadActionPending,
  mailboxActions,
  mailboxContext,
  mailboxId,
  mailboxProvider,
  mobileDoneAction,
  keepOpenOnPlacement,
  onCloseExcluded,
  onKeyboardOpen,
  onFilterByLabel,
  onOpenDraft,
  onThreadFocus,
  onThreadIntent,
  onThreadPress,
  onThreadSelectionPress,
  openAriaLabel,
  selectionAriaLabel,
  summary,
  showSelectionControl,
  thread,
  unread,
  verificationCode,
}: MessageRowSurfaceProps) => {
  const search = wideCompactRows !== true && searchQuery !== "";
  let lines: "two" | "result" | "resultWithFile" = "two";
  if (search) {
    lines = thread.attachmentCount > 0 ? "resultWithFile" : "result";
  }
  const { scheduledSend } = anchorMessage;
  let scheduledLabel: string | undefined;
  if (scheduledSend) {
    let formatter = scheduledSendFormatters.get(scheduledSend.timeZone);
    if (formatter === undefined) {
      formatter = new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: scheduledSend.timeZone,
      });
      scheduledSendFormatters.set(scheduledSend.timeZone, formatter);
    }
    scheduledLabel = `Scheduled for ${formatter.format(new Date(scheduledSend.sendAt))}, ${scheduledSend.timeZone}`;
  }
  const {
    handleRowBlurCapture,
    handleRowClick,
    handleRowFocusCapture,
    handleRowKeyDown,
    handleRowMouseDown,
  } = createMessageRowHandlers({
    isActive,
    mailboxActions,
    onKeyboardOpen,
    onThreadFocus,
    onThreadIntent,
    onThreadPress,
    onThreadSelectionPress,
    showSelectionControl,
    thread,
  });
  const { rowMailboxActions, threadActions } = createRowThreadActions({
    activeMailbox,
    anchorMessage,
    keepOpenOnPlacement,
    mailboxActions,
    mailboxContext,
    mailboxProvider,
    onCloseExcluded,
    onOpenDraft,
  });
  const { snooze } = anchorMessage;
  const liveSnooze =
    snooze !== undefined && isMailSnoozeLiveStatus(snooze.status)
      ? snooze
      : undefined;
  const placement = getConversationPlacementCategory(
    anchorMessage.threadHasIncoming ??
      thread.messages.some(isIncomingConversationMessage),
    thread.threadLabelIds
  );
  const returnsToInbox = placement === "done";
  const { onApplySnooze, onUpdateLabels } = threadActions;
  const returnsSnoozeNow =
    returnsToInbox && onApplySnooze !== undefined && liveSnooze !== undefined;
  let placementAction = returnsToInbox
    ? threadActions.onReturnToInbox
    : threadActions.onMarkDone;
  if (returnsSnoozeNow) {
    placementAction = async (threadId: string) => {
      await onApplySnooze(threadId, { kind: "return-now" });
    };
  }
  const placementLabel = `${returnsToInbox ? "Return conversation to Inbox" : "Mark conversation Done"}${rowMailboxActions.placementScope === "shared" ? " for everyone" : ""}`;
  const showPlacement =
    placementAction !== undefined &&
    placement !== "sent" &&
    !["drafts", "spam", "trash", "sent"].includes(activeMailbox);
  const placementButtonProps = {
    "aria-label": placementLabel,
    "data-message-row-action": true,
    disabled: isThreadActionPending,
    onClick: () => {
      void placementAction?.(thread.threadId);
    },
  };
  const placementIcon = (
    <Icon
      aria-hidden
      icon={returnsToInbox ? InboxIcon : CheckmarkCircle02Icon}
    />
  );
  // Phones choose how Done is reached; Return to Inbox keeps its touch button.
  const mobileDone =
    showPlacement && !returnsToInbox ? mobileDoneAction : undefined;
  const swipe = useMessageRowSwipe({
    enabled:
      mobileDone === "swipe" && !isThreadActionPending && !showSelectionControl,
    onCommit: async () => {
      await placementAction?.(thread.threadId);
    },
  });
  // Null tells the row that touch reaches the action another way.
  let touchActions: ReactNode = showPlacement ? null : undefined;
  if (showPlacement && mobileDone === undefined) {
    touchActions = (
      <IconButtonTooltip label={placementLabel}>
        <Button {...placementButtonProps} size="field" variant="ghost">
          {placementIcon}
          {returnsToInbox ? "Inbox" : "Done"}
        </Button>
      </IconButtonTooltip>
    );
  }

  const frame = (
    <div
      data-message-row-frame
      className={cn(
        mailListRowFrameVariants({
          layout: wideCompactRows === true ? "adaptive" : "stacked",
          lines,
        }),
        { [mailListRowParts.swipeFrame]: mobileDoneAction === "swipe" }
      )}
      onBlurCapture={handleRowBlurCapture}
      onFocusCapture={handleRowFocusCapture}
      // oxlint-disable-next-line jsx-a11y/mouse-events-have-key-events -- Keyboard focus is handled by onFocusCapture.
      onMouseOver={(event) => {
        const isCopyButton =
          event.target instanceof Element &&
          event.target.closest("[data-verification-code-copy]") !== null;
        const previous = event.relatedTarget;
        if (
          previous instanceof Element &&
          event.currentTarget.contains(previous) &&
          (previous.closest("[data-verification-code-copy]") !== null) ===
            isCopyButton
        ) {
          return;
        }
        event.currentTarget.toggleAttribute("data-hovered", !isCopyButton);
        onThreadIntent(isCopyButton ? null : thread.threadId);
      }}
      onMouseLeave={(event) => {
        delete event.currentTarget.dataset.hovered;
        onThreadIntent(null);
      }}
      onPointerDown={(event) => {
        if (event.pointerType !== "mouse") {
          return;
        }

        const active = document.activeElement;
        if (
          active instanceof HTMLButtonElement &&
          Object.hasOwn(active.dataset, "messageRowTrigger")
        ) {
          onThreadFocus(null);
          active.blur();
        }
      }}
    >
      <span
        aria-hidden
        className={cn(
          isSelected
            ? mailListRowParts.selectedOverlay
            : mailListRowParts.listOverlay,
          "transition-opacity duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out) group-has-[[data-message-row-trigger][data-pressed]]/row:opacity-100",
          {
            "opacity-0 group-data-hovered/row:opacity-65":
              !isActive && !isSelected,
            "opacity-100": isActive || isSelected,
          }
        )}
      />

      {unread && (
        <span aria-hidden className={mailListRowParts.unreadIndicator} />
      )}
      <MessageRowAvatar
        isSelected={isSelected}
        layout={wideCompactRows === true ? "adaptive" : "stacked"}
        onThreadSelectionPress={onThreadSelectionPress}
        selectionAriaLabel={selectionAriaLabel}
        summary={summary}
        showCheckbox={showSelectionControl}
        thread={thread}
      />

      <div className="h-full min-w-0 flex-1">
        <div
          className="flex h-full min-w-0 flex-1"
          data-message-actions-target={thread.threadId}
        >
          <button
            aria-label={`${openAriaLabel}${isDraftMailbox && thread.preview ? `, ${thread.preview}` : ""}${thread.anchorMessage.wasRetainedInSearch === true ? ", Previous match" : ""}${thread.isImportant ? ", Important" : ""}${liveSnooze === undefined ? "" : `, ${getMailSnoozeStatusText(liveSnooze)}`}${scheduledLabel === undefined ? "" : `, ${scheduledLabel}`}`}
            title={
              mailboxContext === undefined
                ? scheduledLabel
                : [openAriaLabel, scheduledLabel].filter(Boolean).join(", ")
            }
            aria-current={isActive ? "true" : undefined}
            className={mailListRowParts.listTrigger}
            data-message-row-trigger
            onClick={(event) => {
              void handleRowClick(event);
            }}
            onKeyDown={handleRowKeyDown}
            onMouseDown={handleRowMouseDown}
            // Pressed feedback is a DOM attribute so a press never re-renders the row.
            onPointerCancel={(event) => {
              event.currentTarget.toggleAttribute("data-pressed", false);
            }}
            onPointerDown={(event) => {
              event.currentTarget.toggleAttribute("data-pressed", true);
            }}
            onPointerLeave={(event) => {
              event.currentTarget.toggleAttribute("data-pressed", false);
            }}
            onPointerUp={(event) => {
              event.currentTarget.toggleAttribute("data-pressed", false);
            }}
            type="button"
          />
          <MessageRowDetails
            searchQuery={searchQuery}
            wideCompactRows={wideCompactRows}
            actions={
              showPlacement ? (
                <IconButtonTooltip label={placementLabel}>
                  <Button
                    {...placementButtonProps}
                    focusRing="inset"
                    size="xs"
                    variant="row-action"
                  >
                    {placementIcon}
                    {returnsToInbox ? "Inbox" : "Done"}
                  </Button>
                </IconButtonTooltip>
              ) : undefined
            }
            touchActions={touchActions}
            trailing={
              mobileDone === "button" ? (
                <Button {...placementButtonProps} variant="row-tile">
                  {placementIcon}
                  Done
                </Button>
              ) : undefined
            }
            mailboxName={
              mailboxContext?.displayName?.trim() ||
              mailboxContext?.emailAddress
            }
            deliveryStatus={deliveryStatus}
            labels={
              gmailLabels.length === 0 ? null : (
                <ConversationLabels
                  appliedLabelIds={thread.threadLabelIds}
                  labels={gmailLabels}
                  layout={wideCompactRows === true ? "adaptive" : "stacked"}
                  mailboxId={mailboxId}
                  messageIds={thread.messages
                    .filter((message) => !message.draftId)
                    .map(
                      ({ id }) =>
                        mailboxContext?.originalMessageIds.get(id) ?? id
                    )}
                  onFilterByLabel={
                    onFilterByLabel === undefined
                      ? undefined
                      : (label) => {
                          onFilterByLabel(label, mailboxId);
                        }
                  }
                  onUpdateLabels={
                    rowMailboxActions.canSetPlacement &&
                    !isDraftMailbox &&
                    onUpdateLabels !== undefined
                      ? async (changes) => {
                          await onUpdateLabels(thread.threadId, changes);
                        }
                      : undefined
                  }
                />
              )
            }
            isActive={isActive}
            isDraftMailbox={isDraftMailbox}
            summary={summary}
            thread={thread}
            unread={unread}
            verificationCode={verificationCode}
          />
        </div>
      </div>
    </div>
  );

  // Swipe rows keep this structure when placement changes so focus survives.
  if (mobileDoneAction !== "swipe") {
    return frame;
  }
  return (
    <div {...swipe.viewportProps} className={mailListRowParts.swipeViewport}>
      {frame}
      {mobileDone === "swipe" && (
        <button
          aria-label={placementLabel}
          className={mailListRowParts.swipeAction}
          data-row-swipe-action
          disabled={isThreadActionPending || showSelectionControl}
          onClick={() => {
            void swipe.commit();
          }}
          // Screen readers reach it at rest; keyboard focus waits for the swipe.
          tabIndex={swipe.isOpen ? 0 : -1}
          type="button"
        >
          <span className={mailListRowParts.swipeActionLabel}>
            <Icon aria-hidden icon={CheckmarkCircle02Icon} />
            Done
          </span>
        </button>
      )}
    </div>
  );
};

const MessageRowContent = ({
  activeMailbox,
  isActive,
  isSelected,
  isSelectionMode,
  mailboxDisplayName,
  mailboxEmailAddress,
  thread,
  ...props
}: MessageRowContentProps) => {
  const { anchorMessage } = thread;
  const isDraftMailbox =
    activeMailbox === "drafts" || Boolean(anchorMessage.draftId);
  const mailbox = isDraftMailbox ? "drafts" : activeMailbox;
  const summary = getMessageRowSummary(anchorMessage, mailbox);
  const description =
    mailbox === "sent" || isDraftMailbox
      ? [summary.actionLabel, summary.label, summary.subject]
          .filter(Boolean)
          .join(", ")
      : summary.subject;
  const openAriaLabel = getMessageRowOpenAriaLabel(
    isActive,
    isDraftMailbox,
    description,
    mailboxDisplayName?.trim() && mailboxEmailAddress
      ? `${mailboxDisplayName.trim()} <${mailboxEmailAddress}>`
      : mailboxEmailAddress
  );
  return (
    <MessageRowSurface
      {...props}
      key={props.mobileDoneAction}
      activeMailbox={mailbox}
      anchorMessage={anchorMessage}
      isActive={isActive}
      isDraftMailbox={isDraftMailbox}
      isSelected={isSelected}
      openAriaLabel={openAriaLabel}
      selectionAriaLabel={`${isDraftMailbox ? "Select draft" : "Select conversation"}, ${summary.label}, ${summary.subject}`}
      summary={summary}
      showSelectionControl={isSelectionMode}
      thread={thread}
      unread={!isDraftMailbox && thread.unreadCount > 0}
    />
  );
};

const MessageRowItem = ({
  className,
  dataIndex,
  dayHeading,
  entrance,
  offsetY,
  rowRef,
  ...props
}: MessageRowProps) => {
  const element = <MessageRowContent {...props} />;
  // Fixed at mount so rerenders keep the running animation and a row that
  // virtualization remounts mid-entrance resumes instead of replaying.
  // oxlint-disable-next-line react/hook-use-state -- Intentionally frozen at mount; there is no setter.
  const [entranceDelay] = useState(() => {
    if (!entrance) {
      return null;
    }
    const delay = entrance.delay - (Date.now() - entrance.startedAt) / 1000;
    return delay + messageRowArrival.duration > 0 ? delay : null;
  });

  return (
    <li
      className={cn("relative", className)}
      data-index={dataIndex}
      data-selected={props.isSelected || undefined}
      data-day-heading={dayHeading ? true : undefined}
      data-thread-id={props.thread.threadId}
      ref={rowRef}
      style={{
        // oxlint-disable-next-line shadcn/no-inline-styles -- Virtualized rows are positioned by measured offset.
        transform: `translateY(${offsetY}px)`,
      }}
    >
      {dayHeading && (
        <h3 className="hidden h-11 items-center gap-2 ps-11 text-caption font-normal text-fg @3xl:flex">
          {dayHeading.label}
          <span className="text-micro text-muted-fg tabular-nums">
            {dayHeading.count}
          </span>
        </h3>
      )}
      {entranceDelay === null ? (
        element
      ) : (
        <div
          className="message-row-arrival"
          style={{
            // oxlint-disable-next-line shadcn/no-inline-styles -- New rows enter in a staggered order.
            animationDelay: `${entranceDelay}s`,
          }}
        >
          {element}
        </div>
      )}
    </li>
  );
};

export const MessageRow = memo(MessageRowItem);
