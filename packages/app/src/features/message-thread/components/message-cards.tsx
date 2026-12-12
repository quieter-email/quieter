"use client";

import {
  ArrowDown01Icon,
  Attachment01Icon,
  ReplyIcon,
  Edit01Icon,
  NotificationOff01Icon,
  Tick02Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { ConversationNavigator } from "@quieter/app/components/conversation-navigator";
import type { ConversationNavigationScope } from "@quieter/app/components/conversation-navigator";
import {
  buildComposeDraftFromSavedDraftMessage,
  findLinkedDraftForMessage,
} from "@quieter/app/features/compose/domain/compose-actions";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import { MessageDeliveryStatus } from "@quieter/app/features/message-delivery/components/message-delivery-status";
import { supportsMessageDelivery } from "@quieter/app/features/message-delivery/domain/message-delivery-support";
import { MessageBody } from "@quieter/app/features/message-thread/components/message-body";
import type { MessageBodyLoadState } from "@quieter/app/features/message-thread/components/message-body";
import { MessageInspectorPanel } from "@quieter/app/features/message-thread/components/message-inspector-panel";
import {
  getMessageUnsubscribeTarget,
  messageUnsubscribeLabels,
  openUnsubscribeUrl,
} from "@quieter/app/features/message-thread/components/message-unsubscribe";
import type { MessageUnsubscribeTarget } from "@quieter/app/features/message-thread/components/message-unsubscribe";
import type { MessageViewProps } from "@quieter/app/features/message-thread/components/message-view-types";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { CopyVerificationCode } from "@quieter/app/features/verification-codes/components/copy-verification-code";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  formatMessageDate,
  formatMessageListDate,
  parseSender,
} from "@quieter/app/lib/gmail/message-utils";
import { isMessageUnread } from "@quieter/app/lib/mail";
import type { MessageListItem } from "@quieter/app/lib/mail";
import { splitMailAddressList } from "@quieter/mail/compose/schema";
import { isMessageInMailbox } from "@quieter/mail/messages";
import { getParsedMessageDate } from "@quieter/mail/thread-list";
import type { RouterOutputs } from "@quieter/orpc";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
import type { TimeFormat } from "@quieter/ui/date-time-preferences";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { TooltipGroup } from "@quieter/ui/tooltip";
import { AnimatePresence } from "motion/react";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";

import {
  getSenderInitials,
  MailSenderAvatar,
} from "../../../components/mail-sender-avatar";
import { MailSearchHighlight } from "../../message-list/components/mail-search-highlight";
import { MessageAttachments } from "./message-attachments";

const getThreadSender = (
  message: MessageListItem,
  mailboxEmail?: string | null
) => {
  const sender = parseSender(message.from);
  const ownMessage =
    !!sender.email &&
    sender.email === mailboxEmail?.trim().toLowerCase() &&
    (message.direction === "outbound" || isMessageInMailbox(message, "sent"));
  return {
    email: sender.email,
    label: ownMessage
      ? "You"
      : sender.name || sender.email || sender.display || "Unknown sender",
  };
};

type MessageHeaderContentProps = {
  mailboxEmail?: string | null;
  message: MessageListItem;
  deliveryStatus?: ReactNode;
  headerActions: ReactNode;
  isExpanded: boolean;
  onToggleExpanded?: () => void;
  focused?: boolean;
  history?: ReactNode;
};

type MessageUnsubscribeAction = {
  kind: MessageUnsubscribeTarget["kind"];
  onClick: () => Promise<boolean>;
};

const getMessageUnsubscribeAction = (
  message: MessageListItem,
  onUnsubscribe?: (messageId: string) => Promise<boolean>
): MessageUnsubscribeAction | undefined => {
  const target = getMessageUnsubscribeTarget(message);
  if (!target) {
    return undefined;
  }

  if (target.kind !== "url") {
    if (!onUnsubscribe) {
      return undefined;
    }

    return {
      kind: target.kind,
      onClick: async () => await onUnsubscribe(message.id),
    };
  }

  return {
    kind: "url",
    onClick: async () => {
      openUnsubscribeUrl(target.url);
      await Promise.resolve();
      return false;
    },
  };
};

const historyDate = (
  message: MessageListItem,
  timeFormat: TimeFormat,
  focused = false
) => {
  const date = getParsedMessageDate(message);
  const reference = new Date();
  const label = formatMessageListDate(message, reference, timeFormat);
  if (focused && date?.toDateString() === reference.toDateString()) {
    return `Today, ${label}`;
  }
  reference.setDate(reference.getDate() - 1);
  return date?.toDateString() === reference.toDateString()
    ? "Yesterday"
    : label;
};

export const LetterTimeline = ({
  mailboxEmail,
  messages,
  selectedId,
  onSelect,
  summary,
}: {
  mailboxEmail?: string | null;
  messages: MessageListItem[];
  selectedId: string;
  onSelect: (id: string) => void;
  summary: string;
}) => {
  const { timeFormat } = useDateTimePreferences();
  return (
    <nav aria-label="Messages in this thread" className="min-w-0">
      <p className="mb-3 text-caption text-muted-fg">{summary}</p>
      {messages.map((entry, index) => {
        const sender = getThreadSender(entry, mailboxEmail);
        const selected = selectedId === entry.id;
        return (
          <Button
            aria-current={selected}
            key={entry.id}
            onClick={() => {
              onSelect(entry.id);
            }}
            size="auto"
            variant="ghost"
            className="relative w-full"
          >
            {index < messages.length - 1 && (
              <span
                aria-hidden
                className="absolute start-4 top-6 -bottom-3.5 border-s border-border"
              />
            )}
            <span
              className={cn(
                "mt-1.5 size-1.5 shrink-0 self-start rounded-full",
                {
                  "bg-muted-fg/60": !selected,
                  "bg-primary": selected,
                }
              )}
            />
            <span className="min-w-0 flex-1 text-caption font-normal">
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-fg">{sender.label}</span>
                <span
                  className="shrink-0 text-muted-fg"
                  title={formatMessageDate(entry, "full", timeFormat)}
                >
                  {historyDate(entry, timeFormat)}
                </span>
              </span>
              <span className="mt-1 line-clamp-2 wrap-anywhere">
                <MailSearchHighlight field="content" text={entry.snippet} />
              </span>
            </span>
          </Button>
        );
      })}
    </nav>
  );
};

const MessageHeaderContent = ({
  mailboxEmail,
  deliveryStatus,
  headerActions,
  isExpanded,
  message,
  onToggleExpanded,
  focused,
  history,
}: MessageHeaderContentProps) => {
  const { timeFormat } = useDateTimePreferences();
  const refocusToggle = useRef(false);
  const handleToggleRef = (button: HTMLButtonElement | null) => {
    if (button && refocusToggle.current) {
      refocusToggle.current = false;
      button.focus({ preventScroll: true });
    }
  };
  const { email, label: senderName } = getThreadSender(message, mailboxEmail);
  const recipientNames = splitMailAddressList(message.to).map((value) => {
    const recipient = parseSender(value);
    return recipient.name || recipient.email || recipient.display;
  });
  const fullDate = formatMessageDate(message, "full", timeFormat);
  const avatar = (
    <MailSenderAvatar
      avatarUrlDark={message.senderAvatarUrls?.dark}
      avatarUrlLight={message.senderAvatarUrls?.light}
      size={isExpanded ? "sm" : "xs"}
      fallbackLabel={getSenderInitials(senderName)}
    />
  );
  const unread = isMessageUnread(message) && (
    <span
      aria-label="Unread"
      className="size-1.5 shrink-0 rounded-full bg-primary"
    />
  );
  if (!isExpanded) {
    return (
      // The history row is a selectable mail preview with a fixed date column.
      <button
        aria-controls={`message-body-${message.id}`}
        aria-expanded={false}
        ref={handleToggleRef}
        className="flex min-h-9.5 w-full items-center gap-2.5 rounded-md text-left text-caption select-text hover:bg-control-hover focus-visible:ring-1 focus-visible:ring-ring"
        onClick={(event) => {
          const selection = window.getSelection();
          if (
            selection?.isCollapsed === false &&
            selection.containsNode(event.currentTarget, true)
          ) {
            return;
          }
          refocusToggle.current = event.detail === 0;
          onToggleExpanded?.();
        }}
        type="button"
      >
        {avatar}
        {unread}
        <span className="w-30 max-w-2/5 shrink-0 truncate" title={senderName}>
          {senderName}
        </span>
        <span className="min-w-0 flex-1 truncate text-muted-fg">
          <MailSearchHighlight field="content" text={message.snippet} />
        </span>
        {message.attachments && message.attachments.length > 0 ? (
          <Icon aria-hidden icon={Attachment01Icon} size={12} />
        ) : null}
        <span className="shrink-0 text-muted-fg" title={fullDate}>
          {historyDate(message, timeFormat)}
        </span>
      </button>
    );
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      {onToggleExpanded ? (
        <IconButtonTooltip label="Collapse message">
          <button
            aria-controls={`message-body-${message.id}`}
            aria-expanded
            aria-label={`Collapse message from ${senderName}`}
            className="shrink-0 rounded-md focus-visible:ring-1 focus-visible:ring-ring"
            ref={handleToggleRef}
            onClick={(event) => {
              refocusToggle.current = event.detail === 0;
              onToggleExpanded();
            }}
            type="button"
          >
            {avatar}
          </button>
        </IconButtonTooltip>
      ) : (
        avatar
      )}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          {unread}
          <span className="truncate text-body-sm font-medium">
            {senderName}
          </span>
          {email && senderName !== email ? (
            <span className="truncate text-caption text-muted-fg">{email}</span>
          ) : null}
          {deliveryStatus}
        </div>
        {(recipientNames.length > 0 || message.cc || message.replyTo) && (
          <Collapsible>
            <CollapsibleTrigger className="max-w-full" variant="text">
              <span className="truncate text-muted-fg">
                {recipientNames.length > 0
                  ? `To ${recipientNames.join(", ")}`
                  : "Recipient details"}
              </span>
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="space-y-1 py-2 text-caption wrap-anywhere text-muted-fg">
                {message.to ? <p>To {message.to}</p> : null}
                {message.cc ? <p>Cc {message.cc}</p> : null}
                {message.replyTo ? <p>Reply to {message.replyTo}</p> : null}
                <p>{fullDate}</p>
              </div>
            </CollapsiblePanel>
          </Collapsible>
        )}
      </div>
      <TooltipGroup>
        <div className="flex max-w-full flex-wrap items-center gap-x-2">
          {history}
          <span className="text-caption text-muted-fg" title={fullDate}>
            {historyDate(message, timeFormat, focused)}
          </span>
          {headerActions}
        </div>
      </TooltipGroup>
    </div>
  );
};

const MessageHeaderActions = ({
  onReply,
  onContinueDraft,
  onDetails,
  onUnsubscribe,
  message,
  isPending,
}: {
  onReply?: () => void;
  isPending?: boolean;
  onContinueDraft?: () => void;
  onDetails: () => void;
  onUnsubscribe?: MessageUnsubscribeAction;
  message: MessageListItem;
}) => {
  const [unsubscribePhase, setUnsubscribePhase] = useState<
    "idle" | "pending" | "success"
  >("idle");
  const unsubscribeRequested =
    message.unsubscribeStatus === "requested" || unsubscribePhase === "success";
  let unsubscribeLabel: string =
    messageUnsubscribeLabels[onUnsubscribe?.kind ?? "mailto"];
  if (unsubscribeRequested) {
    unsubscribeLabel = "Unsubscribe requested";
  }
  const handleUnsubscribe = async () => {
    if (!onUnsubscribe || unsubscribePhase !== "idle" || unsubscribeRequested) {
      return;
    }
    setUnsubscribePhase("pending");
    try {
      setUnsubscribePhase((await onUnsubscribe.onClick()) ? "success" : "idle");
    } catch (error) {
      toastError(error, { boundary: "unsubscribe" });
      setUnsubscribePhase("idle");
    }
  };

  return (
    <div className="flex flex-wrap items-center">
      {onReply && (
        <IconButtonTooltip label="Reply">
          <Button
            aria-label="Reply"
            onClick={onReply}
            size="icon-sm"
            variant="ghost"
          >
            <Icon aria-hidden icon={ReplyIcon} />
          </Button>
        </IconButtonTooltip>
      )}
      {onContinueDraft !== undefined && (
        <Button
          onClick={onContinueDraft}
          size="sm"
          type="button"
          variant="ghost"
        >
          <Icon aria-hidden icon={Edit01Icon} />
          <span>Draft</span>
        </Button>
      )}
      {(onUnsubscribe !== undefined ||
        unsubscribePhase !== "idle" ||
        unsubscribeRequested) && (
        <IconButtonTooltip label={unsubscribeLabel}>
          <Button
            aria-label={unsubscribeLabel}
            disabled={
              unsubscribeRequested ||
              (isPending === true && onUnsubscribe?.kind !== "url")
            }
            onClick={() => {
              void handleUnsubscribe();
            }}
            size="icon-sm"
            pending={unsubscribePhase === "pending"}
            type="button"
            variant="ghost"
          >
            <Icon
              aria-hidden
              icon={unsubscribeRequested ? Tick02Icon : NotificationOff01Icon}
            />
          </Button>
        </IconButtonTooltip>
      )}
      <IconButtonTooltip label="Details">
        <Button
          aria-label="Details"
          className="-me-1.75"
          onClick={onDetails}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <Icon aria-hidden icon={MoreHorizontalIcon} />
        </Button>
      </IconButtonTooltip>
    </div>
  );
};

const ThreadMessageBody = ({
  focused,
  replyQueue,
  bodyLoadState,
  expanded,
  mailboxId,
  message,
  onRetry,
}: {
  bodyLoadState?: MessageBodyLoadState;
  expanded: boolean;
  focused?: boolean;
  replyQueue?: boolean;
  mailboxId: string;
  message: MessageListItem;
  onRetry?: () => void;
}) => {
  const [hasExpanded, setHasExpanded] = useState(expanded);
  if (expanded && !hasExpanded) {
    setHasExpanded(true);
  }

  return (
    <div
      aria-hidden={!expanded}
      inert={!expanded}
      // oxlint-disable-next-line shadcn/no-arbitrary-values -- Grid-rows collapse animation needs the exact property.
      className="grid overflow-hidden transition-[grid-template-rows] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none"
      data-conversation-expansion
      style={{
        // oxlint-disable-next-line shadcn/no-inline-styles -- Collapse animation is driven by measured state.
        gridTemplateRows: expanded ? "1fr" : "0fr",
        // oxlint-disable-next-line shadcn/no-inline-styles -- Collapse animation is driven by measured state.
        pointerEvents: expanded ? "auto" : "none",
      }}
    >
      <div className="min-h-0 overflow-hidden">
        <div
          className={cn(
            // oxlint-disable-next-line shadcn/no-arbitrary-values -- Enter animation needs the exact property list.
            "w-full transition-[opacity,translate] duration-(--app-motion-duration-enter) ease-(--app-motion-ease-out) motion-reduce:transition-none",
            {
              "-translate-y-1 opacity-0": !expanded,
              "translate-y-0 opacity-100": expanded,
            }
          )}
        >
          {hasExpanded && (
            <div
              className={cn("pt-5", {
                "pt-2": replyQueue,
                "pt-7": focused,
              })}
            >
              <MessageBody
                focused={focused}
                bodyLoadState={bodyLoadState}
                mailboxId={mailboxId}
                message={message}
                onRetry={onRetry}
              />
              {replyQueue !== true &&
              message.attachments &&
              message.attachments.length > 0 ? (
                <MessageAttachments
                  attachments={message.attachments.map((attachment) => ({
                    ...attachment,
                    messageId: message.id,
                  }))}
                  mailboxId={mailboxId}
                  focused={focused}
                  className="mt-5"
                />
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const ThreadMessageCardItem = ({
  mailboxEmail,
  focused,
  replyQueue,
  history,
  onReply,
  bodyLoadState,
  expanded,
  linkedDraftMessage,
  mailboxId,
  mailboxProvider,
  message,
  onComposeDraftRequested,
  onRetry,
  onUnsubscribe,
  onToggleExpanded,
  isActionPending,
  verificationCode,
}: {
  bodyLoadState?: MessageBodyLoadState;
  expanded: boolean;
  isActionPending?: boolean;
  linkedDraftMessage: MessageListItem | null;
  mailboxEmail?: string | null;
  mailboxId: string;
  mailboxProvider: MessageViewProps["mailboxProvider"];
  message: MessageListItem;
  onComposeDraftRequested?: (draft: ComposeDraftState) => void;
  onRetry?: () => void;
  onUnsubscribe?: (messageId: string) => Promise<boolean>;
  onToggleExpanded?: (messageId: string) => void;
  onReply?: () => void;
  history?: ReactNode;
  focused?: boolean;
  replyQueue?: boolean;
  verificationCode?: RouterOutputs["mail"]["listVerificationCodes"]["items"][number];
}) => {
  const [detailsDialogOpen, setDetailsDialogOpen] = useState(false);
  const [detailsDialogMounted, setDetailsDialogMounted] = useState(false);
  const showsDelivery = supportsMessageDelivery({
    mailboxId,
    mailboxProvider,
    message,
  });

  const openLinkedDraft = () => {
    if (!onComposeDraftRequested || !linkedDraftMessage) {
      return;
    }

    onComposeDraftRequested(
      buildComposeDraftFromSavedDraftMessage(linkedDraftMessage)
    );
  };
  return (
    <section
      className={cn(
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- Move the margins with the body disclosure.
        "group/message transition-[margin,background-color] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none",
        {
          "mt-6 mb-6 first:mt-0 last:mb-0": expanded,
        }
      )}
      data-conversation-item={message.id}
    >
      <MessageHeaderContent
        mailboxEmail={mailboxEmail}
        focused={focused}
        history={history}
        deliveryStatus={
          showsDelivery ? (
            <MessageDeliveryStatus
              mailboxId={mailboxId}
              messageId={message.id}
            />
          ) : null
        }
        headerActions={
          <MessageHeaderActions
            key={`${mailboxId}:${message.id}`}
            message={message}
            onReply={linkedDraftMessage ? undefined : onReply}
            onContinueDraft={linkedDraftMessage ? openLinkedDraft : undefined}
            onDetails={() => {
              setDetailsDialogMounted(true);
              setDetailsDialogOpen(true);
            }}
            isPending={isActionPending}
            onUnsubscribe={getMessageUnsubscribeAction(message, onUnsubscribe)}
          />
        }
        isExpanded={expanded}
        message={message}
        onToggleExpanded={
          onToggleExpanded &&
          (() => {
            onToggleExpanded(message.id);
          })
        }
      />

      <div id={`message-body-${message.id}`}>
        {expanded && verificationCode && (
          <div className="pt-3">
            <CopyVerificationCode
              verificationCode={verificationCode}
              size="default"
            />
          </div>
        )}
        <ThreadMessageBody
          focused={focused}
          replyQueue={replyQueue}
          bodyLoadState={bodyLoadState}
          expanded={expanded}
          mailboxId={mailboxId}
          message={message}
          onRetry={onRetry}
        />
      </div>

      {detailsDialogMounted ? (
        <MessageInspectorPanel
          deliveryEnabled={showsDelivery}
          mailboxId={mailboxId}
          message={message}
          onOpenChange={setDetailsDialogOpen}
          onOpenChangeComplete={(nextOpen) => {
            if (!nextOpen) {
              setDetailsDialogMounted(false);
            }
          }}
          open={detailsDialogOpen}
        />
      ) : null}
    </section>
  );
};

const ThreadMessageCard = memo(ThreadMessageCardItem);

export const ThreadMessageList = ({
  mailboxEmail,
  focused,
  proofMessageId,
  queuedMessageId,
  onReply,
  allThreadMessages,
  bodyLoadState,
  isMessageActionPending,
  mailboxId,
  mailboxProvider,
  messages,
  navigationScope,
  onComposeDraftRequested,
  onRetry,
  onUnsubscribe,
  isActionPending,
  threadId,
  verificationCodes,
}: {
  allThreadMessages: MessageListItem[];
  mailboxEmail?: string | null;
  focused?: boolean;
  queuedMessageId?: string;
  proofMessageId?: string;
  onReply?: (message: MessageListItem) => void;
  bodyLoadState?: MessageBodyLoadState;
  isMessageActionPending?: (messageId: string) => boolean;
  isActionPending?: boolean;
  mailboxId: string;
  mailboxProvider: MessageViewProps["mailboxProvider"];
  messages: MessageListItem[];
  navigationScope?: ConversationNavigationScope;
  onComposeDraftRequested?: (draft: ComposeDraftState) => void;
  onRetry?: () => void;
  onUnsubscribe?: (messageId: string) => Promise<boolean>;
  threadId: string;
  verificationCodes: RouterOutputs["mail"]["listVerificationCodes"]["items"];
}) => {
  const { timeFormat } = useDateTimePreferences();
  const [historyOpen, setHistoryOpen] = useState(false);
  const lastMessageId =
    proofMessageId ?? queuedMessageId ?? messages.at(-1)?.id;
  const [expansion, setExpansion] = useState<{
    threadId: string;
    overrides: Record<string, boolean>;
  }>(() => ({
    overrides:
      lastMessageId === undefined || messages.length === 1
        ? {}
        : { [lastMessageId]: true },
    threadId,
  }));
  if (expansion.threadId !== threadId) {
    setExpansion({
      overrides:
        lastMessageId === undefined || messages.length === 1
          ? {}
          : { [lastMessageId]: true },
      threadId,
    });
  } else if (
    messages.length > 1 &&
    lastMessageId !== undefined &&
    Object.keys(expansion.overrides).length === 0
  ) {
    setExpansion({
      overrides: { [lastMessageId]: true },
      threadId,
    });
  }
  const messageExpansion =
    expansion.threadId === threadId ? expansion.overrides : {};
  const expandedMessageIdSet = new Set(
    messages
      .filter(
        (message) =>
          messageExpansion[message.id] ?? message.id === lastMessageId
      )
      .map((message) => message.id)
  );
  const navigationItems = useMemo(
    () =>
      messages.map((message) => ({
        description: message.snippet?.trim() ?? "",
        id: message.id,
        label: getThreadSender(message, mailboxEmail).label,
        meta: formatMessageDate(message, "full", timeFormat),
      })),
    [mailboxEmail, messages, timeFormat]
  );
  const toggleMessageExpanded = useCallback(
    (messageId: string) => {
      setExpansion((current) =>
        current.threadId === threadId
          ? {
              ...current,
              overrides: {
                ...current.overrides,
                [messageId]: !(
                  current.overrides[messageId] ?? messageId === lastMessageId
                ),
              },
            }
          : current
      );
    },
    [lastMessageId, threadId]
  );
  const verificationCodeByMessageId = useMemo(
    // Map keeps the last duplicate key; reverse so the first code per message wins.
    () =>
      new Map(
        verificationCodes
          .toReversed()
          .map((item) => [item.messageId, item] as const)
      ),
    [verificationCodes]
  );
  const prepareMessage = async (id: string) => {
    if (!expandedMessageIdSet.has(id)) {
      // oxlint-disable-next-line node/no-sync -- Commit the selected card before reading its browser expansion transition.
      flushSync(() => {
        setExpansion((current) =>
          current.threadId === threadId
            ? { ...current, overrides: { ...current.overrides, [id]: true } }
            : current
        );
      });
    }
    const content = navigationScope?.content;
    if (content === undefined) {
      return;
    }
    const cards = [
      ...content.querySelectorAll<HTMLElement>("[data-conversation-item]"),
    ];
    const targetIndex = cards.findIndex(
      (element) => element.dataset.conversationItem === id
    );
    const transitions = cards
      .slice(0, targetIndex + 1)
      .flatMap(
        (card) =>
          card
            .querySelector<HTMLElement>("[data-conversation-expansion]")
            ?.getAnimations() ?? []
      )
      .filter(
        (animation) =>
          "transitionProperty" in animation &&
          animation.transitionProperty === "grid-template-rows" &&
          Number.isFinite(animation.effect?.getComputedTiming().endTime)
      );
    await Promise.allSettled(
      transitions.map(async (animation) => await animation.finished)
    );
  };

  return (
    <div>
      {navigationScope === undefined ? null : (
        <ConversationNavigator
          aria-label="Messages in this thread"
          isLayoutPending={bodyLoadState?.kind === "loading"}
          items={navigationItems}
          key={`${mailboxId}:${threadId}`}
          prepareItem={prepareMessage}
          scope={navigationScope}
        />
      )}
      <AnimatePresence initial={false}>
        {messages.map((threadMessage) => {
          const queueTarget = threadMessage.id === queuedMessageId;
          if (queuedMessageId && !queueTarget && !historyOpen) {
            return null;
          }
          const isExpanded =
            messages.length === 1 ||
            queueTarget ||
            expandedMessageIdSet.has(threadMessage.id);
          const linkedDraftMessage = findLinkedDraftForMessage(
            allThreadMessages,
            threadMessage
          );

          const card = (
            <ThreadMessageCard
              mailboxEmail={mailboxEmail}
              focused={focused}
              replyQueue={queueTarget}
              history={
                queueTarget && messages.length > 1 ? (
                  <Button
                    aria-expanded={historyOpen}
                    onClick={() => {
                      setHistoryOpen(!historyOpen);
                    }}
                    size="xs"
                    variant="ghost"
                  >
                    {historyOpen ? "Hide" : messages.length - 1}{" "}
                    {messages.at(-1)?.id === queuedMessageId
                      ? "earlier"
                      : "other"}{" "}
                    {messages.length === 2 ? "message" : "messages"}
                    <Icon
                      aria-hidden
                      icon={ArrowDown01Icon}
                      className={cn({ "rotate-180": historyOpen })}
                    />
                  </Button>
                ) : null
              }
              onReply={
                onReply &&
                (() => {
                  onReply(threadMessage);
                })
              }
              bodyLoadState={bodyLoadState}
              expanded={isExpanded}
              isActionPending={
                isMessageActionPending
                  ? isMessageActionPending(threadMessage.id)
                  : isActionPending
              }
              key={threadMessage.id}
              linkedDraftMessage={linkedDraftMessage}
              mailboxId={mailboxId}
              mailboxProvider={mailboxProvider}
              message={threadMessage}
              onComposeDraftRequested={onComposeDraftRequested}
              onRetry={onRetry}
              onUnsubscribe={onUnsubscribe}
              onToggleExpanded={
                messages.length === 1 || queueTarget
                  ? undefined
                  : toggleMessageExpanded
              }
              verificationCode={verificationCodeByMessageId.get(
                threadMessage.id
              )}
            />
          );
          return queuedMessageId && !queueTarget ? (
            <MailLayoutRegion key={threadMessage.id}>{card}</MailLayoutRegion>
          ) : (
            card
          );
        })}
      </AnimatePresence>
    </div>
  );
};
