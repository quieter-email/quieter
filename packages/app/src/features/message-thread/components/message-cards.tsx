"use client";

import {
  ArrowDown01Icon,
  Edit01Icon,
  NotificationOff01Icon,
  Tick02Icon,
  ZoomInAreaIcon,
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
import { CopyVerificationCode } from "@quieter/app/features/verification-codes/components/copy-verification-code";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  formatMessageDate,
  parseSender,
} from "@quieter/app/lib/gmail/message-utils";
import { isMessageUnread } from "@quieter/app/lib/mail";
import type { MessageListItem } from "@quieter/app/lib/mail";
import type { RouterOutputs } from "@quieter/orpc";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { TooltipGroup } from "@quieter/ui/tooltip";
import { memo, useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";

import { MailSenderAvatar } from "../../../components/mail-sender-avatar";

type MessageHeaderContentProps = {
  message: MessageListItem;
  className?: string;
  deliveryStatus?: ReactNode;
  headerActions?: ReactNode;
  isExpanded?: boolean;
  onToggleExpanded?: () => void;
  previewMode?: "none" | "collapsed";
  senderNameClassName?: string;
  trailing?: ReactNode;
};

type MessageUnsubscribeAction = {
  kind: MessageUnsubscribeTarget["kind"];
  onClick: () => Promise<boolean>;
};

const formatEnvelopeValue = (value?: string) => {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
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

const MessageHeaderContent = ({
  className,
  deliveryStatus,
  headerActions,
  isExpanded,
  message,
  onToggleExpanded,
  previewMode,
  senderNameClassName,
  trailing,
}: MessageHeaderContentProps) => {
  const sender = parseSender(message.from);
  const senderDisplayName = sender.name?.trim() ?? "";
  const senderName =
    senderDisplayName === ""
      ? (sender.display ?? "Unknown sender")
      : (sender.name ?? senderDisplayName);
  const senderEmail = sender.email?.trim() ?? "";
  const senderInitial = (senderName.trim().charAt(0) || "?").toUpperCase();
  const date = formatMessageDate(message, "full") ?? "--";
  const preview = message.snippet?.trim() ?? "";
  const participantRows = [
    { label: "To", value: formatEnvelopeValue(message.to) },
  ].filter((row) => (row.value ?? "") !== "");
  /* oxlint-disable jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-static-element-interactions -- header text only stops click bubbling so selecting sender, date, or preview does not toggle the collapsed message. */
  const content = (
    <div className="w-full min-w-0 flex-1 select-text">
      <div className="flex w-full min-w-0 flex-wrap items-baseline justify-start gap-x-2 gap-y-1">
        {isMessageUnread(message) && (
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full bg-primary"
          />
        )}

        <span
          className={cn(
            "max-w-full min-w-0 shrink cursor-text truncate text-body font-medium text-fg",
            senderNameClassName
          )}
          onClick={(e) => {
            e.stopPropagation();
          }}
        >
          {senderName}
        </span>

        {senderEmail !== "" && (
          <span
            className="max-w-full min-w-0 shrink cursor-text truncate text-caption text-muted-fg @sm:text-body"
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            {senderEmail}
          </span>
        )}

        <span
          className="shrink-0 basis-full cursor-text text-caption whitespace-nowrap text-muted-fg @sm:basis-auto @sm:text-body"
          onClick={(e) => {
            e.stopPropagation();
          }}
        >
          {date}
        </span>

        {deliveryStatus}
      </div>

      {previewMode === "collapsed" && isExpanded === false ? (
        <p
          className="mt-1 min-h-5 cursor-text truncate text-body text-fg"
          onClick={(e) => {
            e.stopPropagation();
          }}
        >
          {preview === "" ? <span aria-hidden>&nbsp;</span> : preview}
        </p>
      ) : (
        <div className="mt-1 min-h-5 space-y-1">
          {participantRows.map((row) => (
            <div
              className="flex min-w-0 items-start gap-2 text-caption @sm:text-body"
              key={row.label}
            >
              <span
                className="shrink-0 cursor-text text-muted-fg"
                onClick={(e) => {
                  e.stopPropagation();
                }}
              >
                {row.label}
              </span>
              <span
                className="min-w-0 cursor-text wrap-break-word text-fg"
                onClick={(e) => {
                  e.stopPropagation();
                }}
              >
                {row.value}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
  /* oxlint-enable jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-static-element-interactions */

  return (
    <div className={cn("flex items-start gap-4", className)}>
      <div className="mt-0.5 shrink-0">
        <MailSenderAvatar
          avatarUrlDark={message.senderAvatarUrls?.dark}
          avatarUrlLight={message.senderAvatarUrls?.light}
          size="sm"
          fallbackLabel={senderInitial}
        />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-col gap-3 @sm:flex-row @sm:items-start @sm:justify-between">
          {onToggleExpanded ? (
            <button
              aria-controls={`message-body-${message.id}`}
              aria-expanded={isExpanded}
              className="w-full min-w-0 rounded-sm text-left transition-colors select-text @sm:flex-1"
              onClick={(event) => {
                const selection = window.getSelection();
                if (
                  selection &&
                  !selection.isCollapsed &&
                  (selection.toString().trim() ?? "") !== ""
                ) {
                  for (
                    let index = 0;
                    index < selection.rangeCount;
                    index += 1
                  ) {
                    if (
                      selection
                        .getRangeAt(index)
                        .intersectsNode(event.currentTarget)
                    ) {
                      return;
                    }
                  }
                }

                onToggleExpanded();
              }}
              type="button"
            >
              {content}
            </button>
          ) : (
            <div className="w-full min-w-0 @sm:flex-1">{content}</div>
          )}

          <TooltipGroup>
            <div className="flex min-w-0 flex-wrap items-center justify-start gap-1 gap-y-2 @sm:w-auto @sm:justify-end @sm:pl-4">
              {headerActions}
              {trailing}
            </div>
          </TooltipGroup>
        </div>
      </div>
    </div>
  );
};

const MessageHeaderActions = ({
  className,
  onContinueDraft,
  onDetails,
  onUnsubscribe,
  message,
  isPending,
}: {
  className?: string;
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
    <div
      className={cn(
        "flex flex-wrap items-center justify-start gap-1 @md:justify-end",
        className
      )}
    >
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
          <Icon aria-hidden icon={ZoomInAreaIcon} />
        </Button>
      </IconButtonTooltip>
    </div>
  );
};

const ThreadMessageBody = ({
  bodyLoadState,
  expanded,
  mailboxId,
  message,
  onRetry,
}: {
  bodyLoadState?: MessageBodyLoadState;
  expanded: boolean;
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
      className="grid overflow-hidden transition-[grid-template-rows] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-in-out) motion-reduce:transition-none"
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
            "mx-auto w-full max-w-3xl px-4 pb-4 transition-[opacity,translate] duration-(--app-motion-duration-enter) ease-(--app-motion-ease-out) motion-reduce:transition-none",
            {
              "-translate-y-1 opacity-0": !expanded,
              "translate-y-0 opacity-100": expanded,
            }
          )}
        >
          {hasExpanded && (
            <MessageBody
              bodyLoadState={bodyLoadState}
              mailboxId={mailboxId}
              message={message}
              onRetry={onRetry}
            />
          )}
        </div>
      </div>
    </div>
  );
};

const MessageExpandButton = ({
  expanded,
  messageId,
  onToggleExpanded,
}: {
  expanded: boolean;
  messageId: string;
  onToggleExpanded: () => void;
}) => (
  <IconButtonTooltip label={expanded ? "Collapse message" : "Expand message"}>
    <Button
      aria-controls={`message-body-${messageId}`}
      aria-expanded={expanded}
      aria-label={expanded ? "Collapse message" : "Expand message"}
      onClick={onToggleExpanded}
      size="icon-sm"
      variant="ghost"
    >
      <Icon
        aria-hidden
        className={cn({
          "rotate-180": expanded,
        })}
        icon={ArrowDown01Icon}
      />
    </Button>
  </IconButtonTooltip>
);

const ThreadMessageCardItem = ({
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
  mailboxId: string;
  mailboxProvider: MessageViewProps["mailboxProvider"];
  message: MessageListItem;
  onComposeDraftRequested?: (draft: ComposeDraftState) => void;
  onRetry?: () => void;
  onUnsubscribe?: (messageId: string) => Promise<boolean>;
  onToggleExpanded: (messageId: string) => void;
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
  const toggleExpanded = () => {
    onToggleExpanded(message.id);
  };

  return (
    <section
      className="group/message transition-colors duration-200"
      data-conversation-item={message.id}
    >
      <MessageHeaderContent
        className="p-4"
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
        onToggleExpanded={toggleExpanded}
        previewMode="collapsed"
        trailing={
          <MessageExpandButton
            expanded={expanded}
            messageId={message.id}
            onToggleExpanded={toggleExpanded}
          />
        }
      />

      <div id={`message-body-${message.id}`}>
        {verificationCode && (
          <div className="px-4 pb-3">
            <CopyVerificationCode
              verificationCode={verificationCode}
              size="default"
            />
          </div>
        )}
        <ThreadMessageBody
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

export const SingleMessageCard = ({
  bodyLoadState,
  linkedDraftMessage,
  mailboxId,
  mailboxProvider,
  message,
  onComposeDraftRequested,
  onRetry,
  onUnsubscribe,
  isActionPending,
  verificationCode,
}: {
  bodyLoadState?: MessageBodyLoadState;
  isActionPending?: boolean;
  linkedDraftMessage: MessageListItem | null;
  mailboxId: string;
  mailboxProvider: MessageViewProps["mailboxProvider"];
  message: MessageListItem;
  onComposeDraftRequested?: (draft: ComposeDraftState) => void;
  onRetry?: () => void;
  onUnsubscribe?: (messageId: string) => Promise<boolean>;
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
    <section className="group/message">
      <MessageHeaderContent
        className="p-4"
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
            onContinueDraft={linkedDraftMessage ? openLinkedDraft : undefined}
            onDetails={() => {
              setDetailsDialogMounted(true);
              setDetailsDialogOpen(true);
            }}
            isPending={isActionPending}
            onUnsubscribe={getMessageUnsubscribeAction(message, onUnsubscribe)}
          />
        }
        message={message}
        senderNameClassName="text-body-lg"
      />

      <div className="mx-auto w-full max-w-3xl px-4 pb-4">
        {verificationCode && (
          <div className="pb-3">
            <CopyVerificationCode
              verificationCode={verificationCode}
              size="default"
            />
          </div>
        )}
        <MessageBody
          bodyLoadState={bodyLoadState}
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

export const ThreadMessageList = ({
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
  const lastMessageId = messages.at(-1)?.id;
  const [expansion, setExpansion] = useState<{
    threadId: string;
    overrides: Record<string, boolean>;
  }>(() => ({
    overrides: lastMessageId === undefined ? {} : { [lastMessageId]: true },
    threadId,
  }));
  if (expansion.threadId !== threadId) {
    setExpansion({
      overrides: lastMessageId === undefined ? {} : { [lastMessageId]: true },
      threadId,
    });
  } else if (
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
      messages.map((message) => {
        const sender = parseSender(message.from);
        const senderDisplayName = sender.name?.trim() ?? "";
        return {
          description: message.snippet?.trim() ?? "",
          id: message.id,
          label:
            senderDisplayName === ""
              ? (sender.display ?? "Unknown sender")
              : (sender.name ?? senderDisplayName),
          meta: formatMessageDate(message, "full") ?? "--",
        };
      }),
    [messages]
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
      {messages.map((threadMessage) => {
        const isExpanded = expandedMessageIdSet.has(threadMessage.id);
        const linkedDraftMessage = findLinkedDraftForMessage(
          allThreadMessages,
          threadMessage
        );

        return (
          <ThreadMessageCard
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
            onToggleExpanded={toggleMessageExpanded}
            verificationCode={verificationCodeByMessageId.get(threadMessage.id)}
          />
        );
      })}
    </div>
  );
};
