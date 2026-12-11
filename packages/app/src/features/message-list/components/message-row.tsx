"use client";

import {
  CheckmarkCircle02Icon,
  Clock01Icon,
  InboxIcon,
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
import {
  formatMessageListDate,
  parseSender,
} from "@quieter/app/lib/gmail/message-utils";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import { MAILBOX_LABELS } from "@quieter/app/lib/mail";
import { splitMailAddressList } from "@quieter/mail/compose/schema";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import { getMailConversationFolder } from "@quieter/mail/messages";
import { isMailSnoozeLiveStatus } from "@quieter/mail/snooze";
import type { RouterOutputs } from "@quieter/orpc";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import {
  MailListRowDetails,
  MailListRowMetadata,
  MailListRowSelectionMark,
  mailListRowFrameVariants,
  mailListRowParts,
  mailListRowSelectionCellVariants,
} from "@quieter/ui/mail-list-row";
import { Pill } from "@quieter/ui/pill";
import { Text } from "@quieter/ui/text";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { memo, useState } from "react";

import { MailSenderAvatar } from "../../../components/mail-sender-avatar";
import { MailSnoozeRowStatus } from "../../mailbox/components/mail-snooze-popover";
import {
  getMailSnoozeAction,
  getMailSnoozeStatusText,
} from "../../mailbox/domain/mail-snooze";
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

const getMessageRowSubject = (message: ThreadListEntry["anchorMessage"]) => {
  const subjectValue = message.subject?.trim() ?? "";
  return subjectValue.length > 0 ? subjectValue : "(No subject)";
};

const getMessageRowSender = (
  message: ThreadListEntry["anchorMessage"],
  isDraftMailbox: boolean
) => {
  const draftRecipient =
    splitMailAddressList(message.to)[0] ?? message.to ?? "";
  const sender = parseSender(isDraftMailbox ? draftRecipient : message.from);
  const senderLabel = isDraftMailbox
    ? sender.name || sender.email || sender.display || "No recipients"
    : sender.name || sender.email || sender.display;

  return {
    senderEmail: sender.name ? sender.email : "",
    senderInitial: (senderLabel.trim().charAt(0) || "?").toUpperCase(),
    senderLabel,
  };
};

const scheduledSendFormatters = new Map<string, Intl.DateTimeFormat>();

const getMessageRowOpenAriaLabel = (
  isActive: boolean,
  isDraftMailbox: boolean,
  subject: string,
  mailboxEmailAddress?: string
) => {
  const sourceLabel = mailboxEmailAddress ? `, in ${mailboxEmailAddress}` : "";
  if (isDraftMailbox) {
    return `Open draft: ${subject}${sourceLabel}`;
  }
  return `${isActive ? "Close" : "Open"} conversation: ${subject}${sourceLabel}`;
};

const getMessageRowCountsTitle = (thread: ThreadListEntry) => {
  const parts: string[] = [];
  if (thread.attachmentCount > 0) {
    parts.push(
      thread.attachmentCount === 1
        ? "1 attachment"
        : `${thread.attachmentCount} attachments`
    );
  }
  if (thread.messageCount > 1) {
    parts.push(
      thread.messageCount === 1
        ? "1 message"
        : `${thread.messageCount} messages`
    );
  }
  const summary = `This thread has ${parts.join(" and ")}.`;
  return thread.attachmentNames.length > 0
    ? `${summary}\n${thread.attachmentNames.join(", ")}`
    : summary;
};

type MessageRowProps = {
  wideCompactRows?: boolean;
  activeMailbox: MessageListProps["activeMailbox"];
  badge?: ReactNode;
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
  "className" | "dataIndex" | "entrance" | "offsetY" | "rowRef"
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
  showDoneFeedback,
}: {
  activeMailbox: MessageListProps["activeMailbox"];
  anchorMessage: ThreadListEntry["anchorMessage"];
  mailboxActions: MessageListProps["mailboxActions"];
  mailboxContext?: MessageListMailboxContext;
  mailboxProvider: MessageListProps["mailboxProvider"];
  keepOpenOnPlacement?: boolean;
  onCloseExcluded?: () => void;
  onOpenDraft: MessageListProps["onOpenDraft"];
  showDoneFeedback?: boolean;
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
      showDoneFeedback,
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
  return {
    actions: createRowThreadActions({
      activeMailbox,
      anchorMessage,
      keepOpenOnPlacement,
      mailboxActions,
      mailboxContext,
      mailboxProvider,
      onCloseExcluded,
      onOpenDraft,
    }).threadActions,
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
  senderInitial,
  showCheckbox,
  thread,
}: {
  isSelected: boolean;
  layout: "adaptive" | "stacked";
  onThreadSelectionPress: MessageRowProps["onThreadSelectionPress"];
  selectionAriaLabel: string;
  senderInitial: string;
  showCheckbox: boolean;
  thread: ThreadListEntry;
}) => {
  const avatar = (
    <MailSenderAvatar
      avatarUrlDark={thread.anchorMessage.senderAvatarUrls?.dark}
      avatarUrlLight={thread.anchorMessage.senderAvatarUrls?.light}
      size="xs"
      fallbackLabel={senderInitial}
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
        aria-label={selectionAriaLabel}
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
            { "opacity-0 motion-safe:scale-92": showCheckbox }
          )}
        >
          {avatar}
        </span>

        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-0 flex items-center justify-center transition duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out)",
            {
              "opacity-0 group-data-hovered/selection:opacity-100 motion-safe:scale-80 motion-safe:group-data-hovered/selection:scale-100":
                !showCheckbox,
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
  badge,
  date,
  deliveryStatus,
  isActive,
  isDraftMailbox,
  labels,
  senderEmail,
  senderLabel,
  subject,
  thread,
  touchActions,
  trailing,
  unread,
  verificationCode,
}: {
  actions?: ReactNode;
  badge?: ReactNode;
  date: string;
  deliveryStatus?: MessageDeliveryStatus | null;
  isActive: boolean;
  isDraftMailbox: boolean;
  labels?: ReactNode;
  senderEmail: string;
  senderLabel: string;
  subject: string;
  thread: ThreadListEntry;
  touchActions?: ReactNode;
  trailing?: ReactNode;
  unread: boolean;
  verificationCode?: MessageRowProps["verificationCode"];
  wideCompactRows?: boolean;
}) => (
  <MailListRowDetails
    inset="balanced"
    actions={actions}
    active={isActive}
    badge={badge}
    layout={wideCompactRows === true ? "adaptive" : "stacked"}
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
        <MailListRowMetadata
          attachmentCount={thread.attachmentCount}
          messageCount={thread.messageCount}
          title={getMessageRowCountsTitle(thread)}
        />
      </>
    }
    sender={senderLabel}
    senderEmail={senderEmail}
    senderPrefix={isDraftMailbox ? "To " : undefined}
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
          {subject}
        </>
      ) : (
        subject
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
          <CopyVerificationCode verificationCode={verificationCode} size="xs" />
        )}
        {labels}
      </>
    }
    timestamp={date || "--"}
    touchActions={touchActions}
    trailing={trailing}
    unread={unread}
  />
);

type MessageRowSurfaceProps = {
  wideCompactRows?: boolean;
  activeMailbox: MessageListProps["activeMailbox"];
  anchorMessage: ThreadListEntry["anchorMessage"];
  badge?: ReactNode;
  date: string;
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
  senderInitial: string;
  senderEmail: string;
  senderLabel: string;
  showSelectionControl: boolean;
  subject: string;
  thread: ThreadListEntry;
  unread: boolean;
  verificationCode?: MessageRowProps["verificationCode"];
};

const MessageRowSurface = ({
  wideCompactRows,
  activeMailbox,
  anchorMessage,
  badge,
  date,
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
  senderInitial,
  senderEmail,
  senderLabel,
  showSelectionControl,
  subject,
  thread,
  unread,
  verificationCode,
}: MessageRowSurfaceProps) => {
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
    unread,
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
    showDoneFeedback: mobileDoneAction !== undefined,
  });
  const { snooze } = anchorMessage;
  const liveSnooze =
    snooze !== undefined && isMailSnoozeLiveStatus(snooze.status)
      ? snooze
      : undefined;
  const returnsToInbox = !thread.threadLabelIds.includes(MAILBOX_LABELS.inbox);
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
    (anchorMessage.threadHasIncoming ??
      anchorMessage.labelIds?.includes(MAILBOX_LABELS.sent) !== true) &&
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
      className={cn(
        mailListRowFrameVariants({
          accent: thread.isImportant ? "yellow" : undefined,
          layout: wideCompactRows === true ? "adaptive" : "stacked",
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
          mailListRowParts.listOverlay,
          "transition-opacity duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out) group-has-[[data-message-row-trigger][data-pressed]]/row:opacity-100",
          {
            "opacity-0 group-data-hovered/row:opacity-65":
              !isActive && !isSelected,
            "opacity-100": isActive,
            "opacity-75 group-data-hovered/row:opacity-90":
              !isActive && isSelected,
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
        senderInitial={senderInitial}
        showCheckbox={showSelectionControl}
        thread={thread}
      />

      <div className="h-full min-w-0 flex-1">
        <div
          className="flex h-full min-w-0 flex-1"
          data-message-actions-target={thread.threadId}
        >
          <button
            aria-label={`${openAriaLabel}${thread.anchorMessage.wasRetainedInSearch === true ? ", Previous match" : ""}${thread.isImportant ? ", Important" : ""}${liveSnooze === undefined ? "" : `, ${getMailSnoozeStatusText(liveSnooze)}`}${scheduledLabel === undefined ? "" : `, ${scheduledLabel}`}`}
            title={
              badge !== undefined && badge !== null
                ? [openAriaLabel, scheduledLabel].filter(Boolean).join(", ")
                : scheduledLabel
            }
            aria-current={isActive ? "true" : undefined}
            className={mailListRowParts.listTrigger}
            data-message-row-trigger
            onClick={handleRowClick}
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
            badge={
              thread.anchorMessage.wasRetainedInSearch === true ? (
                <>
                  {badge}
                  <span className="text-caption text-muted-fg">
                    Previous match
                  </span>
                </>
              ) : (
                badge
              )
            }
            date={date}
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
            senderEmail={senderEmail}
            senderLabel={senderLabel}
            subject={subject}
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
  const subject = getMessageRowSubject(anchorMessage);
  const { senderEmail, senderInitial, senderLabel } = getMessageRowSender(
    anchorMessage,
    isDraftMailbox
  );
  const openAriaLabel = getMessageRowOpenAriaLabel(
    isActive,
    isDraftMailbox,
    subject,
    mailboxDisplayName?.trim() && mailboxEmailAddress
      ? `${mailboxDisplayName.trim()} <${mailboxEmailAddress}>`
      : mailboxEmailAddress
  );
  return (
    <MessageRowSurface
      {...props}
      key={props.mobileDoneAction}
      activeMailbox={isDraftMailbox ? "drafts" : activeMailbox}
      anchorMessage={anchorMessage}
      date={formatMessageListDate(anchorMessage)}
      isActive={isActive}
      isDraftMailbox={isDraftMailbox}
      isSelected={isSelected}
      openAriaLabel={openAriaLabel}
      selectionAriaLabel={
        isDraftMailbox ? "Select draft" : "Select conversation"
      }
      senderEmail={senderEmail}
      senderInitial={senderInitial}
      senderLabel={senderLabel}
      showSelectionControl={isSelectionMode}
      subject={subject}
      thread={thread}
      unread={!isDraftMailbox && thread.unreadCount > 0}
    />
  );
};

const MessageRowItem = ({
  className,
  dataIndex,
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
      data-thread-id={props.thread.threadId}
      ref={rowRef}
      style={{
        // oxlint-disable-next-line shadcn/no-inline-styles -- Virtualized rows are positioned by measured offset.
        transform: `translateY(${offsetY}px)`,
      }}
    >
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
