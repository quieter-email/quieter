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
import type { MessageListProps } from "@quieter/app/features/message-list/components/message-list-types";
import type { useMessageListSelection } from "@quieter/app/features/message-list/components/use-message-list-selection";
import { createMailboxThreadMessageActionHandlers } from "@quieter/app/features/message-thread/components/message-action-handlers";
import { MessageActionsContextMenu } from "@quieter/app/features/message-thread/components/message-actions";
import {
  appEaseOut,
  appMotionDuration,
  getAppStaggerDelay,
} from "@quieter/app/features/motion/app-motion";
import { CopyVerificationCode } from "@quieter/app/features/verification-codes/components/copy-verification-code";
import {
  formatMessageListDate,
  parseSender,
} from "@quieter/app/lib/gmail/message-utils";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import { MAILBOX_LABELS } from "@quieter/app/lib/mail";
import { splitMailAddressList } from "@quieter/mail/compose/schema";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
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
import { SenderAvatar } from "@quieter/ui/sender-avatar";
import { Text } from "@quieter/ui/text";
import { m, useReducedMotion } from "motion/react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { useState } from "react";

import { MailSnoozeRowStatus } from "../../mailbox/components/mail-snooze-dialog";
import {
  getMailSnoozeAction,
  getMailSnoozeStatusText,
} from "../../mailbox/domain/mail-snooze";
import { createMessageRowHandlers } from "./message-row-handlers";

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

const getMessageRowSurfaceOpacity = (
  isActive: boolean,
  isHovered: boolean,
  isSelected: boolean
) => {
  if (isActive) {
    return 1;
  }
  if (isSelected) {
    return isHovered ? 0.9 : 0.75;
  }
  return isHovered ? 0.65 : 0;
};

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
  mailboxActions: MessageListProps["mailboxActions"];
  mailboxContextsByThreadId?: MessageListProps["mailboxContextsByThreadId"];
  mailboxEmailAddress?: string;
  mailboxDisplayName?: string | null;
  mailboxId: string;
  mailboxProvider: MessageListProps["mailboxProvider"];
  offsetY: number;
  onFilterByLabel?: MessageListProps["onFilterByLabel"];
  onOpenDraft: MessageListProps["onOpenDraft"];
  onKeyboardOpen?: () => void;
  onThreadFocus: (threadId: string | null) => void;
  onThreadIntent: (threadId: string | null) => void;
  onThreadSnooze: (thread: ThreadListEntry) => void;
  onThreadPress: ReturnType<
    typeof useMessageListSelection
  >["handleThreadPress"];
  onThreadSelectionPress: ReturnType<
    typeof useMessageListSelection
  >["handleThreadSelectionPress"];
  pendingActions: MessageListProps["pendingActions"];
  className?: string;
  rowRef?: (element: HTMLLIElement | null) => void;
  dataIndex?: number;
  thread: ThreadListEntry;
  verificationCode?: RouterOutputs["mail"]["listVerificationCodes"]["items"][number];
  state?: MessageRowState;
  isNew?: boolean;
  staggerIndex?: number;
};

type MessageRowState = {
  active?: boolean;
  selected?: boolean;
  selectionMode?: boolean;
};

type MessageRowContentProps = Omit<
  MessageRowProps,
  "className" | "dataIndex" | "offsetY" | "rowRef"
>;

const MessageRowSelectionButton = ({
  isSelected,
  layout,
  onThreadSelectionPress,
  reducedMotion,
  selectionAriaLabel,
  senderInitial,
  setIsSelectHovered,
  showCheckbox,
  thread,
}: {
  isSelected: boolean;
  layout: "adaptive" | "stacked";
  onThreadSelectionPress: MessageRowProps["onThreadSelectionPress"];
  reducedMotion: boolean | null;
  selectionAriaLabel: string;
  senderInitial: string;
  setIsSelectHovered: (hovered: boolean) => void;
  showCheckbox: boolean;
  thread: ThreadListEntry;
}) => {
  const handleSelectionPress = (event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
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
        className={mailListRowParts.selectionButton}
        onKeyDown={handleSelectionKeyDown}
        onMouseDown={handleSelectionPress}
        onMouseEnter={() => {
          setIsSelectHovered(true);
        }}
        onMouseLeave={() => {
          setIsSelectHovered(false);
        }}
        tabIndex={-1}
        type="button"
      >
        <m.span
          animate={{
            opacity: showCheckbox ? 0 : 1,
            scale: reducedMotion !== false || !showCheckbox ? 1 : 0.92,
          }}
          className="flex items-center justify-center"
          initial={false}
          transition={{
            duration: appMotionDuration.feedback,
            ease: appEaseOut,
          }}
        >
          <SenderAvatar
            avatarUrlDark={thread.anchorMessage.senderAvatarUrls?.dark}
            avatarUrlLight={thread.anchorMessage.senderAvatarUrls?.light}
            size="xs"
            fallbackLabel={senderInitial}
          />
        </m.span>

        <m.span
          animate={{
            opacity: showCheckbox ? 1 : 0,
            scale: reducedMotion !== false || showCheckbox ? 1 : 0.8,
          }}
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center"
          initial={false}
          transition={{
            duration: appMotionDuration.feedback,
            ease: appEaseOut,
          }}
        >
          <MailListRowSelectionMark selected={isSelected} />
        </m.span>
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
  unread: boolean;
  verificationCode?: string;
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
          <CopyVerificationCode code={verificationCode} size="xs" />
        )}
        {labels}
      </>
    }
    timestamp={date || "--"}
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
  isMessageActionPending: boolean;
  isPressed: boolean;
  isSelected: boolean;
  isThreadActionPending: boolean;
  mailboxActions: MessageListProps["mailboxActions"];
  mailboxContextsByThreadId?: MessageListProps["mailboxContextsByThreadId"];
  mailboxId: string;
  mailboxProvider: MessageListProps["mailboxProvider"];
  onKeyboardOpen?: () => void;
  onFilterByLabel?: MessageListProps["onFilterByLabel"];
  onOpenDraft: MessageListProps["onOpenDraft"];
  onThreadFocus: (threadId: string | null) => void;
  onThreadIntent: (threadId: string | null) => void;
  onThreadPress: MessageRowProps["onThreadPress"];
  onThreadSnooze: MessageRowProps["onThreadSnooze"];
  onThreadSelectionPress: MessageRowProps["onThreadSelectionPress"];
  openAriaLabel: string;
  reducedMotion: boolean | null;
  selectionAriaLabel: string;
  senderInitial: string;
  senderEmail: string;
  senderLabel: string;
  surfaceOpacity: number;
  setIsHovered: (hovered: boolean) => void;
  setIsPressed: (pressed: boolean) => void;
  setIsSelectHovered: (hovered: boolean) => void;
  showCheckbox: boolean;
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
  isMessageActionPending,
  isPressed,
  isSelected,
  isThreadActionPending,
  mailboxActions,
  mailboxContextsByThreadId,
  mailboxId,
  mailboxProvider,
  onKeyboardOpen,
  onFilterByLabel,
  onOpenDraft,
  onThreadFocus,
  onThreadIntent,
  onThreadPress,
  onThreadSnooze,
  onThreadSelectionPress,
  openAriaLabel,
  reducedMotion,
  selectionAriaLabel,
  senderInitial,
  senderEmail,
  senderLabel,
  surfaceOpacity,
  setIsHovered,
  setIsPressed,
  setIsSelectHovered,
  showCheckbox,
  showSelectionControl,
  subject,
  thread,
  unread,
  verificationCode,
}: MessageRowSurfaceProps) => {
  const { scheduledSend } = anchorMessage;
  const scheduledLabel = scheduledSend
    ? `Scheduled for ${new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: scheduledSend.timeZone,
      }).format(new Date(scheduledSend.sendAt))}, ${scheduledSend.timeZone}`
    : undefined;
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
  const rowMailboxContext = mailboxContextsByThreadId?.get(thread.threadId);
  const rowMailboxActions = rowMailboxContext?.mailboxActions ?? mailboxActions;
  const rowMailboxProvider =
    rowMailboxContext?.mailboxProvider ?? mailboxProvider;
  const threadActions = createMailboxThreadMessageActionHandlers({
    mailboxActions: rowMailboxActions,
    onOpenDraft,
    supportsFolders: rowMailboxProvider === "gmail",
    supportsLabels: rowMailboxProvider !== "api",
    supportsReadState: rowMailboxProvider !== "api",
    supportsUnsubscribe: rowMailboxProvider === "gmail",
  });
  const { snooze } = anchorMessage;
  const liveSnooze =
    snooze !== undefined && isMailSnoozeLiveStatus(snooze.status)
      ? snooze
      : undefined;
  const snoozeAction = getMailSnoozeAction(snooze, thread.messages);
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
  const rowActions =
    placementAction !== undefined &&
    !["drafts", "spam", "trash", "sent"].includes(activeMailbox) ? (
      <IconButtonTooltip label={placementLabel}>
        <Button
          aria-label={placementLabel}
          disabled={isThreadActionPending}
          fullWidth
          onClick={() => {
            void placementAction(thread.threadId);
          }}
          size="xs"
          variant="row-action"
        >
          <Icon
            aria-hidden
            icon={returnsToInbox ? InboxIcon : CheckmarkCircle02Icon}
          />
          {wideCompactRows === true && (
            <span className="hidden @3xl:inline">
              {returnsToInbox ? "Inbox" : "Done"}
            </span>
          )}
        </Button>
      </IconButtonTooltip>
    ) : undefined;

  return (
    <div
      className={mailListRowFrameVariants({
        accent: thread.isImportant ? "yellow" : undefined,
        layout: wideCompactRows === true ? "adaptive" : "stacked",
      })}
      onBlurCapture={handleRowBlurCapture}
      onFocusCapture={handleRowFocusCapture}
      // oxlint-disable-next-line jsx-a11y/mouse-events-have-key-events -- Keyboard focus is handled by onFocusCapture.
      onMouseOver={(event) => {
        const isCopyButton =
          event.target instanceof Element &&
          event.target.closest("[data-verification-code-copy]") !== null;
        setIsHovered(!isCopyButton);
        onThreadIntent(isCopyButton ? null : thread.threadId);
      }}
      onMouseLeave={() => {
        setIsHovered(false);
        onThreadIntent(null);
      }}
      onPointerDown={(event) => {
        if (event.pointerType !== "mouse") {
          return;
        }

        onThreadFocus(null);
        const active = document.activeElement;
        if (
          active instanceof HTMLButtonElement &&
          Object.hasOwn(active.dataset, "messageRowTrigger")
        ) {
          active.blur();
        }
      }}
    >
      <m.span
        animate={{ opacity: isPressed ? 1 : surfaceOpacity }}
        aria-hidden
        className={mailListRowParts.listOverlay}
        initial={false}
        transition={{ duration: appMotionDuration.feedback, ease: appEaseOut }}
      />

      {unread && (
        <span aria-hidden className={mailListRowParts.unreadIndicator} />
      )}
      <MessageRowSelectionButton
        isSelected={isSelected}
        layout={wideCompactRows === true ? "adaptive" : "stacked"}
        onThreadSelectionPress={onThreadSelectionPress}
        reducedMotion={reducedMotion}
        selectionAriaLabel={selectionAriaLabel}
        senderInitial={senderInitial}
        setIsSelectHovered={setIsSelectHovered}
        showCheckbox={showCheckbox}
        thread={thread}
      />

      <div className="relative h-full min-w-0 flex-1">
        <MessageActionsContextMenu
          actions={threadActions}
          isMessageActionPending={isMessageActionPending}
          isThreadActionPending={isThreadActionPending}
          mailboxContextsByThreadId={mailboxContextsByThreadId}
          mailboxId={mailboxId}
          mailbox={activeMailbox}
          message={{ ...anchorMessage, threadIsImportant: thread.isImportant }}
          snoozeEntry={
            snoozeAction === null
              ? undefined
              : {
                  action: snoozeAction,
                  onOpen: () => {
                    onThreadSnooze(thread);
                  },
                }
          }
          threadLabelIds={thread.threadLabelIds}
          triggerClassName="relative flex h-full min-w-0 flex-1 active:scale-100"
        >
          <button
            aria-label={`${openAriaLabel}${thread.isImportant ? ", Important" : ""}${liveSnooze === undefined ? "" : `, ${getMailSnoozeStatusText(liveSnooze)}`}${scheduledLabel === undefined ? "" : `, ${scheduledLabel}`}`}
            title={
              badge !== undefined && badge !== null
                ? [openAriaLabel, scheduledLabel].filter(Boolean).join(", ")
                : scheduledLabel
            }
            aria-current={isActive ? "true" : undefined}
            className={mailListRowParts.trigger}
            data-message-row-trigger
            onClick={handleRowClick}
            onKeyDown={handleRowKeyDown}
            onMouseDown={handleRowMouseDown}
            onPointerCancel={() => {
              setIsPressed(false);
            }}
            onPointerDown={() => {
              setIsPressed(true);
            }}
            onPointerLeave={() => {
              setIsPressed(false);
            }}
            onPointerUp={() => {
              setIsPressed(false);
            }}
            type="button"
          />
          <MessageRowDetails
            wideCompactRows={wideCompactRows}
            actions={rowActions}
            badge={badge}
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
                        rowMailboxContext?.originalMessageIds.get(id) ?? id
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
            verificationCode={verificationCode?.code}
          />
        </MessageActionsContextMenu>
      </div>
    </div>
  );
};

const MessageRowContent = ({
  wideCompactRows,
  activeMailbox,
  badge,
  deliveryStatus,
  gmailLabels,
  mailboxActions,
  mailboxContextsByThreadId,
  mailboxEmailAddress,
  mailboxDisplayName,
  mailboxId,
  mailboxProvider,
  onFilterByLabel,
  onOpenDraft,
  onKeyboardOpen,
  onThreadFocus,
  onThreadIntent,
  onThreadPress,
  onThreadSnooze,
  onThreadSelectionPress,
  pendingActions,
  state,
  thread,
  verificationCode,
}: MessageRowContentProps) => {
  const reducedMotion = useReducedMotion();
  const [isHovered, setIsHovered] = useState(false);
  const [isPressed, setIsPressed] = useState(false);
  const [isSelectHovered, setIsSelectHovered] = useState(false);
  const isActive = state?.active === true;
  const isSelected = state?.selected === true;
  const showSelectionControl = state?.selectionMode === true;
  const showCheckbox = showSelectionControl || isSelectHovered;
  const { anchorMessage } = thread;
  const isDraftMailbox = activeMailbox === "drafts";
  const subject = getMessageRowSubject(anchorMessage);
  const { senderEmail, senderInitial, senderLabel } = getMessageRowSender(
    anchorMessage,
    isDraftMailbox
  );
  const date = formatMessageListDate(anchorMessage);
  const unread = !isDraftMailbox && thread.unreadCount > 0;
  const isMessageActionPending = pendingActions.isMessageActionPending(
    anchorMessage.id
  );
  const isThreadActionPending = pendingActions.isThreadActionPending(
    thread.threadId
  );
  const surfaceOpacity = getMessageRowSurfaceOpacity(
    isActive,
    isHovered,
    isSelected
  );
  const selectionAriaLabel = isDraftMailbox
    ? "Select draft"
    : "Select conversation";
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
      wideCompactRows={wideCompactRows}
      activeMailbox={activeMailbox}
      anchorMessage={anchorMessage}
      badge={badge}
      date={date}
      deliveryStatus={deliveryStatus}
      gmailLabels={gmailLabels}
      isActive={isActive}
      isDraftMailbox={isDraftMailbox}
      isMessageActionPending={isMessageActionPending}
      isPressed={isPressed}
      isSelected={isSelected}
      isThreadActionPending={isThreadActionPending}
      mailboxActions={mailboxActions}
      mailboxContextsByThreadId={mailboxContextsByThreadId}
      mailboxId={mailboxId}
      mailboxProvider={mailboxProvider}
      onKeyboardOpen={onKeyboardOpen}
      onFilterByLabel={onFilterByLabel}
      onOpenDraft={onOpenDraft}
      onThreadFocus={onThreadFocus}
      onThreadIntent={onThreadIntent}
      onThreadPress={onThreadPress}
      onThreadSnooze={onThreadSnooze}
      onThreadSelectionPress={onThreadSelectionPress}
      openAriaLabel={openAriaLabel}
      reducedMotion={reducedMotion}
      selectionAriaLabel={selectionAriaLabel}
      senderEmail={senderEmail}
      senderInitial={senderInitial}
      senderLabel={senderLabel}
      surfaceOpacity={surfaceOpacity}
      setIsHovered={setIsHovered}
      setIsPressed={setIsPressed}
      setIsSelectHovered={setIsSelectHovered}
      showCheckbox={showCheckbox}
      showSelectionControl={showSelectionControl}
      subject={subject}
      thread={thread}
      unread={unread}
      verificationCode={verificationCode}
    />
  );
};

export const MessageRow = ({
  wideCompactRows,
  activeMailbox,
  badge,
  className,
  dataIndex,
  deliveryStatus,
  gmailLabels,
  mailboxActions,
  mailboxContextsByThreadId,
  mailboxEmailAddress,
  mailboxDisplayName,
  mailboxId,
  mailboxProvider,
  offsetY,
  onKeyboardOpen,
  onFilterByLabel,
  onOpenDraft,
  onThreadFocus,
  onThreadIntent,
  onThreadPress,
  onThreadSnooze,
  onThreadSelectionPress,
  pendingActions,
  rowRef,
  state,
  thread,
  verificationCode,
  isNew,
  staggerIndex = 0,
}: MessageRowProps) => {
  const shouldReduceMotion = useReducedMotion();

  const element = (
    <MessageRowContent
      wideCompactRows={wideCompactRows}
      activeMailbox={activeMailbox}
      badge={badge}
      deliveryStatus={deliveryStatus}
      gmailLabels={gmailLabels}
      mailboxActions={mailboxActions}
      mailboxContextsByThreadId={mailboxContextsByThreadId}
      mailboxEmailAddress={mailboxEmailAddress}
      mailboxDisplayName={mailboxDisplayName}
      mailboxId={mailboxId}
      mailboxProvider={mailboxProvider}
      onFilterByLabel={onFilterByLabel}
      onOpenDraft={onOpenDraft}
      onKeyboardOpen={onKeyboardOpen}
      onThreadFocus={onThreadFocus}
      onThreadIntent={onThreadIntent}
      onThreadPress={onThreadPress}
      onThreadSnooze={onThreadSnooze}
      onThreadSelectionPress={onThreadSelectionPress}
      pendingActions={pendingActions}
      state={state}
      thread={thread}
      verificationCode={verificationCode}
    />
  );

  return (
    <li
      className={cn("relative", className)}
      data-index={dataIndex}
      data-thread-id={thread.threadId}
      ref={rowRef}
      style={{
        // oxlint-disable-next-line shadcn/no-inline-styles -- Virtualized rows are positioned by measured offset.
        transform: `translateY(${offsetY}px)`,
      }}
    >
      {isNew === true ? (
        <m.div
          animate={{ opacity: 1, transform: "translate3d(0, 0, 0)" }}
          initial={
            shouldReduceMotion === true
              ? { opacity: 0 }
              : { opacity: 0, transform: "translate3d(0, -8px, 0)" }
          }
          transition={{
            delay:
              shouldReduceMotion === true
                ? 0
                : getAppStaggerDelay(staggerIndex),
            duration:
              shouldReduceMotion === true
                ? appMotionDuration.feedback
                : appMotionDuration.enter,
            ease: appEaseOut,
          }}
        >
          {element}
        </m.div>
      ) : (
        element
      )}
    </li>
  );
};
