"use client";

import {
  ArrowLeft01Icon,
  ArrowRightDoubleIcon,
  CheckmarkCircle02Icon,
  InboxIcon,
  Edit01Icon,
  Loading03Icon,
  MailReply02Icon,
  MailReplyAll02Icon,
  SparklesIcon,
  StarIcon,
  StarOffIcon,
} from "@hugeicons/core-free-icons";
import type { InlineComposeBridge } from "@quieter/app/features/chat/components/agent-workspace";
import { AssistantSidebarTrigger } from "@quieter/app/features/chat/components/assistant-sidebar-context";
import { useAgentWorkspace } from "@quieter/app/features/chat/domain/workspace-context";
import type { RestoreUndoneDraft } from "@quieter/app/features/compose/components/held-send-toast";
import {
  buildComposeDraftFromMessageAction,
  buildComposeDraftFromSavedDraftMessage,
  findLinkedDraftForMessage,
  hasDistinctReplyAllRecipients,
} from "@quieter/app/features/compose/domain/compose-actions";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import { ConversationLabels } from "@quieter/app/features/message-labels/components/conversation-labels";
import { ConversationPlacementAction } from "@quieter/app/features/message-thread/components/conversation-placement-action";
import { CorrespondentHistoryAction } from "@quieter/app/features/message-thread/components/correspondent-history-action";
import { createMailboxThreadMessageActionHandlers } from "@quieter/app/features/message-thread/components/message-action-handlers";
import { MessageActionsDropdown } from "@quieter/app/features/message-thread/components/message-actions";
import { MessageAttachments } from "@quieter/app/features/message-thread/components/message-attachments";
import {
  SingleMessageCard,
  ThreadMessageList,
} from "@quieter/app/features/message-thread/components/message-cards";
import type { MessageViewProps } from "@quieter/app/features/message-thread/components/message-view-types";
import { ThreadActionResults } from "@quieter/app/features/message-thread/components/thread-action-results";
import {
  useMessageViewData,
  useMessageViewFocus,
} from "@quieter/app/features/message-thread/components/use-message-view";
import {
  MessageReminderStatus,
  MessageReminderSuggestion,
} from "@quieter/app/features/reminders/message-reminders";
import { useMobileDoneActionForViewport } from "@quieter/app/features/settings/domain/mobile-done-action-setting";
import { toastError } from "@quieter/app/lib/error-toast";
import { parseSender } from "@quieter/app/lib/gmail/message-utils";
import {
  getMessageQuarantineFolder,
  MAILBOX_LABELS,
} from "@quieter/app/lib/mail";
import { findMessagesInCachedMailboxQueries } from "@quieter/app/lib/mail/inbox-query/query-cache";
import { getThreadWithDetailsOptions } from "@quieter/app/lib/mail/thread-query";
import { orpc } from "@quieter/app/lib/orpc";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import {
  getMailConversationFolder,
  getConversationPlacementCategory,
  isIncomingConversationMessage,
} from "@quieter/mail/messages";
import { isMailSnoozeLiveStatus } from "@quieter/mail/snooze";
import type { MailSnoozeState } from "@quieter/mail/snooze";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  ComposerActionBar,
  ComposerEditorFrame,
} from "@quieter/ui/composer-chrome";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { WorkspaceHeader } from "@quieter/ui/workspace-section";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, LazyMotion, domMax, m } from "motion/react";
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  MailSnoozePopover,
  MailSnoozeStatus,
} from "../../mailbox/components/mail-snooze-popover";
import { getMailSnoozeAction } from "../../mailbox/domain/mail-snooze";
import type { MailSnoozeAction } from "../../mailbox/domain/mail-snooze";
import { useMessageViewHotkeys } from "./use-message-view-hotkeys";

const InlineComposeSurface = lazy(
  async () =>
    await import("@quieter/app/features/compose/components/compose-workspace").then(
      ({ ComposeSurface: Component }) => ({ default: Component })
    )
);

const inlineComposeTransition = {
  damping: 34,
  mass: 0.7,
  stiffness: 420,
  type: "spring",
} as const;

const inlineComposeFadeTransition = {
  duration: 0.12,
  ease: "easeOut",
} as const;

const INLINE_REPLY_BAR_HEIGHT = 48;

type MessageViewContentProps = MessageViewProps &
  ReturnType<typeof useMessageViewData> & {
    viewRef: ReturnType<typeof useMessageViewFocus>;
  };

const MessageViewContent = (props: MessageViewContentProps) => {
  const mobileDoneAction = useMobileDoneActionForViewport();
  // Frozen when opened, because the cache can gain the schedule mid-attempt.
  const [snoozeDialog, setSnoozeDialog] = useState<{
    action: MailSnoozeAction;
    open: boolean;
    snooze?: MailSnoozeState;
  }>({ action: "snooze", open: false });
  const {
    activeMailbox: listMailbox,
    apiSource,
    apiSourceAction,
    areLabelsError,
    areLabelsPaused,
    areLabelsPending,
    canComposeFromMailbox,
    composeDemoMode,
    composeManagedDemoMode,
    composePersistDrafts,
    composeSenderMailbox,
    currentMessage,
    currentUserEmail,
    detailOnly = false,
    showDesktopBack = false,
    gmailLabels,
    hotkeyLinkedDraftMessage,
    hotkeyMessage,
    isBodyRefreshPending,
    isAllMailSearch,
    isSingleMessageThread,
    isThreadActionPending,
    bodyLoadState,
    mailboxActions,
    mailboxId,
    mailboxProvider,
    message,
    navigationInteractionRef,
    onBackToList,
    onFilterByLabel,
    onOpenConversation,
    onManageSnippets,
    pendingActions,
    refetchThread,
    subject,
    threadAttachments,
    threadIsUnread,
    threadLabelIds,
    threadMessages,
    verificationCodes,
    viewRef,
    visibleMessages,
  } = props;
  const activeMailbox =
    isAllMailSearch === true
      ? getConversationPlacementCategory(
          message.threadHasIncoming ??
            visibleMessages.some(isIncomingConversationMessage),
          threadLabelIds
        )
      : listMailbox;
  const senderDomain = composeSenderMailbox?.senderDomain ?? null;
  const [threadScope, setThreadScope] = useState({
    threadId: message.threadId,
  });
  const committedThreadScope = useRef(threadScope);
  const headerActionsRef = useRef<HTMLDivElement>(null);
  const snoozeReturnFocusRef = useRef<HTMLElement | null>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [navigationContent, setNavigationContent] =
    useState<HTMLDivElement | null>(null);
  const [inlineDraft, setInlineDraft] = useState<ComposeDraftState | null>(
    null
  );
  const [actionDraft, setActionDraft] = useState<ComposeDraftState | null>(
    null
  );
  const inlineComposerRef = useRef<HTMLDivElement | null>(null);
  const composeRevisionRef = useRef(0);
  if (threadScope.threadId !== message.threadId) {
    setThreadScope({ threadId: message.threadId });
    setSnoozeDialog({ action: "snooze", open: false });
    setInlineDraft(null);
    setActionDraft(null);
  }
  const queryClient = useQueryClient();
  const agentWorkspace = useAgentWorkspace();
  const openInlineCompose = (draft: ComposeDraftState) => {
    if (!draft.draftId && isBodyRefreshPending) {
      return;
    }
    if (inlineDraft && draft.draftId) {
      if (draft.draftId !== inlineDraft.draftId) {
        toast.info("Close the open draft before continuing another one.");
      }
      return;
    }
    composeRevisionRef.current += 1;
    if (inlineDraft) {
      setActionDraft(draft);
    } else {
      setInlineDraft(draft);
    }
    const revision = composeRevisionRef.current;
    requestAnimationFrame(() => {
      if (composeRevisionRef.current !== revision) {
        return;
      }
      inlineComposerRef.current?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
        block: "nearest",
      });
    });
  };
  // Undo can finish after the inline composer closed, so the restore callback
  // reads the latest thread state instead of its closure.
  const restoreTargetRef = useRef({
    inlineDraft,
    mailboxId,
    mounted: false,
    openInlineCompose,
    threadId: message.threadId,
  });
  useLayoutEffect(() => {
    restoreTargetRef.current = {
      inlineDraft,
      mailboxId,
      mounted: true,
      openInlineCompose,
      threadId: message.threadId,
    };
  });
  useEffect(
    () => () => {
      restoreTargetRef.current.mounted = false;
    },
    []
  );
  const restoreUndoneSend: RestoreUndoneDraft = (draft, draftMailboxId) => {
    const target = restoreTargetRef.current;
    if (
      !target.mounted ||
      target.inlineDraft !== null ||
      target.mailboxId !== draftMailboxId ||
      (draft.replyContext?.threadId ?? draft.draftAnchor?.sourceThreadId) !==
        target.threadId
    ) {
      return false;
    }
    target.openInlineCompose(draft);
    return true;
  };
  const suggestReply = useMutation(orpc.ai.suggestReply.mutationOptions());
  const resetSuggestedReply = useEffectEvent(() => {
    suggestReply.reset();
  });
  useLayoutEffect(() => {
    if (committedThreadScope.current === threadScope) {
      return;
    }
    committedThreadScope.current = threadScope;
    composeRevisionRef.current += 1;
    resetSuggestedReply();
    const gutter = gutterRef.current;
    if (gutter) {
      delete gutter.dataset.animateThreadRail;
    }
    if (viewportRef.current) {
      viewportRef.current.scrollTop = 0;
    }
  }, [threadScope]);
  useLayoutEffect(() => {
    const gutter = gutterRef.current;
    if (
      gutter === null ||
      isBodyRefreshPending ||
      Object.hasOwn(gutter.dataset, "animateThreadRail")
    ) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      // Commit the opening width before enabling transitions for later changes.
      gutter.getBoundingClientRect();
      gutter.dataset.animateThreadRail = "";
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [isBodyRefreshPending, message.threadId]);
  const requestSuggestedReply = () => {
    const composeRevision = composeRevisionRef.current;
    suggestReply.mutate(
      {
        mailboxId,
        messageId: hotkeyMessage.id,
        threadId: hotkeyMessage.threadId,
      },
      {
        onError: (error) => {
          if (composeRevisionRef.current !== composeRevision) {
            return;
          }
          toastError(error, {
            boundary: "suggest-reply",
            fallback: "Could not suggest a reply. Please try again.",
          });
        },
        onSuccess: (suggestion) => {
          const currentThread = queryClient.getQueryData(
            getThreadWithDetailsOptions(mailboxId, hotkeyMessage.threadId)
              .queryKey
          );
          const currentReplyTarget = currentThread?.messages.findLast(
            (entry) =>
              !entry.draftId?.trim() &&
              entry.labelIds?.includes(MAILBOX_LABELS.drafts) !== true
          );
          if (
            composeRevisionRef.current !== composeRevision ||
            (currentReplyTarget !== undefined &&
              currentReplyTarget.id !== hotkeyMessage.id) ||
            findLinkedDraftForMessage(
              currentThread?.messages ?? [],
              hotkeyMessage
            )
          ) {
            return;
          }
          if (suggestion.status === "not_needed") {
            toast.info(suggestion.reason);
            return;
          }
          openInlineCompose({
            ...buildComposeDraftFromMessageAction({
              action: "reply",
              authoredBodyText: suggestion.bodyText,
              currentUserEmail,
              message: hotkeyMessage,
              senderDomain,
            }),
            assistantUnsaved: true,
          });
        },
      }
    );
  };
  const replyTarget = parseSender(hotkeyMessage.from);
  const replyTargetLabel =
    replyTarget.name?.trim() ||
    replyTarget.display?.trim() ||
    replyTarget.email?.trim() ||
    "sender";
  const threadIsImportant =
    message.threadIsImportant ??
    threadMessages.some((item) => item.isImportant === true);
  const threadActions = createMailboxThreadMessageActionHandlers({
    activeMailbox,
    conversationFolder: getMailConversationFolder(currentMessage),
    keepOpenOnPlacement: isAllMailSearch,
    mailboxActions,
    onBackToList,
    restoreTrashLabel:
      mailboxProvider === "managed" ? "Restore from Trash" : undefined,
    showDoneFeedback: mobileDoneAction !== undefined,
    supportsFolders: canComposeFromMailbox,
    supportsLabels: true,
    supportsUnsubscribe: mailboxProvider === "gmail",
  });
  const quarantineFolder = getMessageQuarantineFolder(
    currentMessage,
    activeMailbox
  );
  const isInSpam = quarantineFolder === "spam";
  const isInTrash = quarantineFolder === "trash";
  const canSetThreadPlacement =
    mailboxActions.canSetPlacement &&
    !["drafts", "sent", "spam", "trash"].includes(activeMailbox) &&
    !isInSpam &&
    !isInTrash;
  const returnThreadToInbox = !threadLabelIds.includes(MAILBOX_LABELS.inbox);
  const snooze =
    threadMessages
      .map((item) => item.snooze)
      .filter((state) => state !== undefined)
      .toSorted((left, right) => right.version - left.version)
      .at(0) ?? message.snooze;
  const hasSnooze =
    snooze !== undefined && isMailSnoozeLiveStatus(snooze.status);
  const snoozeAction = canSetThreadPlacement
    ? getMailSnoozeAction(snooze, threadMessages)
    : null;
  const sharedPlacement = mailboxActions.placementScope === "shared";
  const placementLabel = returnThreadToInbox
    ? `Return conversation to Inbox${sharedPlacement ? " for everyone" : ""}`
    : `Mark conversation Done${sharedPlacement ? " for everyone" : ""}`;
  const canSetThreadImportance =
    mailboxProvider !== "api" &&
    threadActions.onSetImportance !== undefined &&
    (message.threadHasIncoming ??
      visibleMessages.some(isIncomingConversationMessage));
  const importanceLabel = threadIsImportant
    ? "Mark conversation as not important"
    : "Mark conversation as important";
  const toggleThreadPlacement = canSetThreadPlacement
    ? () => {
        if (returnThreadToInbox && hasSnooze) {
          void threadActions.onApplySnooze?.(message.threadId, {
            kind: "return-now",
          });
          return;
        }
        void (
          returnThreadToInbox
            ? threadActions.onReturnToInbox
            : threadActions.onMarkDone
        )?.(message.threadId);
      }
    : undefined;
  const toggleThreadImportance = canSetThreadImportance
    ? () => {
        void threadActions.onSetImportance?.(
          message.threadId,
          !threadIsImportant
        );
      }
    : undefined;
  // Label changes are thread mutations: managed readers cannot make them, and
  // mailbox capabilities express that through placement.
  const canEditLabels =
    mailboxProvider !== "api" &&
    mailboxActions.canSetPlacement &&
    threadActions.onUpdateLabels !== undefined &&
    activeMailbox !== "drafts" &&
    !message.draftId;
  const labelSuggestionMessageIds = threadMessages
    .filter((item) => !item.draftId)
    .map((item) => item.id);
  const canSetReminder =
    mailboxProvider !== "api" && activeMailbox !== "drafts";
  const forwardDraftMessage = findLinkedDraftForMessage(
    [
      ...threadMessages,
      ...findMessagesInCachedMailboxQueries(
        queryClient,
        mailboxId,
        (entry) => entry.draftAnchor?.seededBy === "forward"
      ),
    ],
    hotkeyMessage,
    "forward"
  );
  const showInlineCompose = canComposeFromMailbox && activeMailbox !== "drafts";
  const showReplyAll = hasDistinctReplyAllRecipients(
    hotkeyMessage,
    currentUserEmail,
    senderDomain
  );
  useMessageViewHotkeys({
    activeMailbox,
    canComposeFromMailbox: canComposeFromMailbox && !isBodyRefreshPending,
    conversationFolder: getMailConversationFolder(currentMessage),
    currentUserEmail,
    forwardDraftMessage,
    hotkeyMessage,
    importanceIcon: threadIsImportant ? StarOffIcon : StarIcon,
    importanceLabel,
    isActionPending: isThreadActionPending,
    isInSpam,
    isInTrash,
    mailboxActions,
    mailboxId,
    onBackToList,
    onComposeDraftRequested: openInlineCompose,
    onToggleImportance: toggleThreadImportance,
    onTogglePlacement: toggleThreadPlacement,
    placementIcon: returnThreadToInbox ? InboxIcon : CheckmarkCircle02Icon,
    placementLabel,
    senderDomain,
    threadMessages,
  });
  const openSnooze = () => {
    if (snoozeAction !== null) {
      snoozeReturnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setSnoozeDialog({ action: snoozeAction, open: true, snooze });
    }
  };
  const openAssistantSnooze = useEffectEvent(() => {
    if (
      snoozeAction === null ||
      isThreadActionPending ||
      isBodyRefreshPending
    ) {
      throw new Error("Snooze is unavailable for this conversation.");
    }
    openSnooze();
  });
  useLayoutEffect(() => {
    if (
      !agentWorkspace ||
      agentWorkspace.mailboxId !== mailboxId ||
      isBodyRefreshPending
    ) {
      return undefined;
    }
    return agentWorkspace.registerPanel(`snooze:${message.threadId}`, () => {
      openAssistantSnooze();
    });
  }, [agentWorkspace, isBodyRefreshPending, mailboxId, message.threadId]);
  const openAssistantCompose = useEffectEvent(
    (input: Parameters<InlineComposeBridge["open"]>[0]) => {
      if (inlineDraft) {
        throw new Error("A draft is already open. Read it before editing.");
      }
      if (isBodyRefreshPending || input.threadId !== message.threadId) {
        throw new Error(
          "The conversation changed. Open it again before drafting."
        );
      }
      const source = visibleMessages.find(
        (entry) => entry.id === input.messageId
      );
      if (!source || source.draftId) {
        throw new Error(
          "This message is not available for a reply or forward."
        );
      }
      const existingDraftMessage =
        input.action === "forward" && source.id === hotkeyMessage.id
          ? forwardDraftMessage
          : findLinkedDraftForMessage(threadMessages, source, input.action);
      if (input.bodyText !== undefined && existingDraftMessage) {
        throw new Error(
          "This message already has a saved draft. Open the draft without supplying a reply body to review it."
        );
      }
      const draft = buildComposeDraftFromMessageAction({
        action: input.action,
        authoredBodyText: input.bodyText,
        currentUserEmail,
        existingDraftMessage,
        message: source,
        senderDomain,
      });
      openInlineCompose(
        existingDraftMessage ? draft : { ...draft, assistantUnsaved: true }
      );
      return draft;
    }
  );
  useEffect(() => {
    if (
      !agentWorkspace ||
      agentWorkspace.mailboxId !== mailboxId ||
      !showInlineCompose ||
      isBodyRefreshPending
    ) {
      return undefined;
    }
    return agentWorkspace.registerInlineCompose({
      mailboxId,
      open: (input) => openAssistantCompose(input),
      threadId: message.threadId,
    });
  }, [
    agentWorkspace,
    isBodyRefreshPending,
    mailboxId,
    message.threadId,
    showInlineCompose,
  ]);

  return (
    <article
      ref={viewRef}
      tabIndex={-1}
      className="@container flex min-h-0 w-full flex-1 flex-col"
    >
      <MailSnoozePopover
        anchor={() => headerActionsRef.current}
        finalFocus={() => {
          const previous = snoozeReturnFocusRef.current;
          // A menu item that offered Snooze has closed; its trigger stays in the header.
          return previous?.isConnected === true &&
            previous.closest("[role='menu']") === null
            ? previous
            : (headerActionsRef.current?.querySelector<HTMLElement>(
                "[aria-haspopup='menu']"
              ) ?? null);
        }}
        key={message.threadId}
        initial={snoozeDialog.snooze}
        onApplied={(command) => {
          if (
            command.kind === "snooze" &&
            committedThreadScope.current === threadScope &&
            restoreTargetRef.current.mounted
          ) {
            onBackToList?.();
          }
        }}
        onApply={async (command, expectedVersion, attempt) => {
          await mailboxActions.applyThreadSnooze(
            message.threadId,
            command,
            expectedVersion,
            attempt
          );
        }}
        onOpenChange={(open) => {
          if (committedThreadScope.current === threadScope) {
            setSnoozeDialog((current) => ({ ...current, open }));
          }
        }}
        open={snoozeDialog.open}
        preview={isSandboxMailboxId(mailboxId)}
        reschedule={snoozeDialog.action === "reschedule"}
        shared={sharedPlacement}
      />
      <WorkspaceHeader>
        <div className="flex min-w-0 items-center gap-3">
          {onBackToList ? (
            <div className={cn("shrink-0", { "lg:hidden": !showDesktopBack })}>
              <IconButtonTooltip
                label="Back to list"
                shortcut={<ShortcutHint shortcutId="detail-back" />}
              >
                <Button
                  chrome="toolbar"
                  aria-label="Back to list"
                  onClick={onBackToList}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <Icon aria-hidden icon={ArrowLeft01Icon} />
                </Button>
              </IconButtonTooltip>
            </div>
          ) : null}
          <Text
            as="h1"
            className="min-w-0 flex-1"
            size="sm"
            title={subject}
            truncate
            weight="medium"
          >
            {subject}
          </Text>
          {!isSingleMessageThread && (
            <p className="hidden shrink-0 text-caption text-muted-fg @md:block">
              {visibleMessages.length}{" "}
              {visibleMessages.length === 1 ? "message" : "messages"}
            </p>
          )}
          <div
            className="flex shrink-0 items-center gap-1 empty:hidden"
            ref={headerActionsRef}
          >
            {toggleThreadPlacement && (
              <ConversationPlacementAction
                key={message.threadId}
                buttonText={
                  mobileDoneAction === "swipe" && !returnThreadToInbox
                    ? "Done"
                    : undefined
                }
                disabled={isThreadActionPending}
                icon={returnThreadToInbox ? InboxIcon : CheckmarkCircle02Icon}
                label={placementLabel}
                onToggle={toggleThreadPlacement}
                snooze={
                  returnThreadToInbox ||
                  snoozeAction === null ||
                  threadActions.onApplySnooze === undefined
                    ? undefined
                    : {
                        label: `${snoozeAction === "reschedule" ? "Change return time" : "Snooze"}${sharedPlacement ? " for everyone" : ""}`,
                        onOpen: openSnooze,
                      }
                }
              />
            )}
            {mailboxProvider !== "api" &&
            !isSandboxMailboxId(mailboxId) &&
            activeMailbox !== "drafts" &&
            !message.draftId &&
            message.labelIds?.includes(MAILBOX_LABELS.drafts) !== true &&
            onOpenConversation ? (
              <CorrespondentHistoryAction
                mailboxEmail={currentUserEmail ?? null}
                mailboxId={mailboxId}
                messages={threadMessages}
                onOpenConversation={onOpenConversation}
                threadId={message.threadId}
              />
            ) : null}
            {mailboxProvider !== "api" && (
              <div className="-me-2.25 shrink-0">
                <MessageActionsDropdown
                  key={`${mailboxId}:${message.threadId}:${hotkeyMessage.id}`}
                  actions={threadActions}
                  inlineImportance={canSetThreadImportance}
                  inlineLabels={canEditLabels}
                  isMessageActionPending={pendingActions.isMessageActionPending(
                    message.id
                  )}
                  isThreadActionPending={pendingActions.isThreadActionPending(
                    message.threadId
                  )}
                  isUnread={threadIsUnread}
                  mailbox={activeMailbox}
                  mailboxId={mailboxId}
                  message={{
                    ...currentMessage,
                    snooze,
                    threadIsImportant,
                  }}
                  reminderMessage={canSetReminder ? hotkeyMessage : null}
                  snoozeEntry={
                    snoozeAction === null
                      ? undefined
                      : {
                          action: snoozeAction,
                          onOpen: openSnooze,
                        }
                  }
                  threadLabelIds={threadLabelIds}
                />
              </div>
            )}
          </div>
          <AssistantSidebarTrigger
            className={cn(
              "data-[sidebar-open=false]:ms-2.25 data-[sidebar-open=true]:-ms-3",
              {
                "lg:hidden": !detailOnly,
              }
            )}
          />
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 empty:hidden">
          {toggleThreadImportance ? (
            <IconButtonTooltip
              label={importanceLabel}
              shortcut={
                !isThreadActionPending && (
                  <ShortcutHint shortcutId="detail-important" />
                )
              }
            >
              <Button
                aria-label="Important"
                aria-pressed={threadIsImportant}
                className="-ms-1.5"
                disabled={isThreadActionPending}
                onClick={toggleThreadImportance}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <Icon
                  aria-hidden
                  fill={threadIsImportant ? "currentColor" : "none"}
                  icon={StarIcon}
                  tone={threadIsImportant ? "default" : undefined}
                />
              </Button>
            </IconButtonTooltip>
          ) : null}
          <ConversationLabels
            appliedLabelIds={threadLabelIds}
            areLabelsError={areLabelsError}
            areLabelsPaused={areLabelsPaused}
            areLabelsPending={areLabelsPending}
            key={`labels:${mailboxId}:${message.threadId}`}
            labels={gmailLabels}
            mailboxId={mailboxId}
            messageIds={labelSuggestionMessageIds}
            onFilterByLabel={onFilterByLabel}
            onUpdateLabels={
              canEditLabels
                ? async (changes) => {
                    await threadActions.onUpdateLabels?.(
                      message.threadId,
                      changes
                    );
                  }
                : undefined
            }
          />
          {canSetReminder ? (
            <MessageReminderStatus
              mailboxId={mailboxId}
              message={hotkeyMessage}
            />
          ) : null}
          {hasSnooze ? <MailSnoozeStatus snooze={snooze} /> : null}
        </div>

        {apiSource !== null && apiSource !== undefined && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-caption">
            <span className="text-muted-fg">
              Sent through API from {apiSource.senderAddress}.
            </span>
            {apiSourceAction}
          </div>
        )}

        {!canSetReminder ||
        composeDemoMode === true ||
        composeManagedDemoMode === true ? null : (
          <MessageReminderSuggestion
            key={`reminder-suggestion:${mailboxId}:${hotkeyMessage.id}`}
            mailboxId={mailboxId}
            message={hotkeyMessage}
          />
        )}
        <MessageAttachments
          key={`attachments:${mailboxId}:${message.threadId}`}
          attachments={threadAttachments}
          className="mt-3"
          mailboxId={mailboxId}
        />
      </WorkspaceHeader>

      <div className="flex min-h-0 flex-1">
        {navigationInteractionRef === undefined ? null : (
          <div
            // oxlint-disable-next-line shadcn/no-arbitrary-values -- Animate the measured rail gutter's layout space and visibility, not unrelated properties.
            className="flex w-14 shrink-0 items-center justify-center overflow-x-clip py-4 pl-4 transition-none duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out) empty:w-0 empty:pl-0 empty:opacity-0 motion-safe:data-animate-thread-rail:transition-[width,padding-left,opacity] pointer-coarse:w-16 pointer-coarse:empty:w-0"
            ref={gutterRef}
          />
        )}
        <div
          className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto"
          data-message-detail-scroll-container
          ref={viewportRef}
        >
          <div
            className="@container min-h-full min-w-0"
            ref={
              navigationInteractionRef === undefined
                ? undefined
                : setNavigationContent
            }
          >
            {mailboxProvider !== "api" &&
            composeDemoMode !== true &&
            composeManagedDemoMode !== true ? (
              <ThreadActionResults
                key={message.threadId}
                mailboxId={mailboxId}
                onOpenDraft={
                  canComposeFromMailbox
                    ? (draftMessage) => {
                        openInlineCompose(
                          buildComposeDraftFromSavedDraftMessage(draftMessage)
                        );
                      }
                    : undefined
                }
                threadId={message.threadId}
                threadMessages={threadMessages}
              />
            ) : null}

            {bodyLoadState.kind === "error" ? (
              <div
                className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted px-3 py-2 text-body-sm"
                role="alert"
              >
                <span className="text-destructive">
                  Could not load the full conversation.
                </span>
                <Button
                  onClick={() => {
                    void refetchThread();
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Try again
                </Button>
              </div>
            ) : null}

            {isSingleMessageThread ? (
              visibleMessages.map((threadMessage) => (
                <SingleMessageCard
                  bodyLoadState={bodyLoadState}
                  isActionPending={pendingActions.isMessageActionPending(
                    threadMessage.id
                  )}
                  key={threadMessage.id}
                  linkedDraftMessage={findLinkedDraftForMessage(
                    threadMessages,
                    threadMessage
                  )}
                  mailboxId={mailboxId}
                  mailboxProvider={mailboxProvider}
                  message={threadMessage}
                  onComposeDraftRequested={
                    canComposeFromMailbox ? openInlineCompose : undefined
                  }
                  onRetry={() => {
                    void refetchThread();
                  }}
                  onUnsubscribe={
                    mailboxProvider === "gmail"
                      ? mailboxActions.unsubscribeFromMessage
                      : undefined
                  }
                  verificationCode={verificationCodes.find(
                    (item) => item.messageId === threadMessage.id
                  )}
                />
              ))
            ) : (
              <ThreadMessageList
                allThreadMessages={threadMessages}
                bodyLoadState={bodyLoadState}
                isMessageActionPending={pendingActions.isMessageActionPending}
                threadId={message.threadId}
                mailboxId={mailboxId}
                mailboxProvider={mailboxProvider}
                messages={visibleMessages}
                navigationScope={
                  navigationInteractionRef === undefined ||
                  navigationContent === null
                    ? undefined
                    : {
                        content: navigationContent,
                        gutterRef,
                        interactionRef: navigationInteractionRef,
                        viewportRef,
                      }
                }
                onComposeDraftRequested={
                  canComposeFromMailbox ? openInlineCompose : undefined
                }
                onRetry={() => {
                  void refetchThread();
                }}
                onUnsubscribe={
                  mailboxProvider === "gmail"
                    ? mailboxActions.unsubscribeFromMessage
                    : undefined
                }
                verificationCodes={verificationCodes}
              />
            )}

            {showInlineCompose ? (
              <div className="p-4">
                <LazyMotion features={domMax} key={message.threadId}>
                  <AnimatePresence initial={false} mode="popLayout">
                    {inlineDraft ? (
                      <m.div
                        animate={{ height: "auto", opacity: 1 }}
                        className="overflow-hidden"
                        data-inline-compose-host
                        exit={{ height: 0, opacity: 0 }}
                        initial={{
                          height: INLINE_REPLY_BAR_HEIGHT,
                          opacity: 0,
                        }}
                        key="inline-compose"
                        ref={inlineComposerRef}
                        transition={{
                          ...inlineComposeTransition,
                          opacity: inlineComposeFadeTransition,
                        }}
                      >
                        <Suspense
                          fallback={
                            <ComposerEditorFrame className="min-h-64">
                              <output
                                aria-live="polite"
                                className="grid flex-1 place-items-center text-body-sm text-muted-fg"
                              >
                                Loading composer…
                              </output>
                            </ComposerEditorFrame>
                          }
                        >
                          <InlineComposeSurface
                            actionDraft={actionDraft}
                            demoMode={composeDemoMode}
                            initialDraft={inlineDraft}
                            key={inlineDraft.localId}
                            mailboxId={mailboxId}
                            managedDemoMode={composeManagedDemoMode}
                            onClose={() => {
                              setInlineDraft(null);
                              setActionDraft(null);
                            }}
                            onManageSnippets={onManageSnippets}
                            onRestoreUndoneSend={restoreUndoneSend}
                            persistDrafts={composePersistDrafts}
                            senderEmail={currentUserEmail}
                            senderMailbox={composeSenderMailbox}
                            variant="inline"
                          />
                        </Suspense>
                      </m.div>
                    ) : (
                      <m.div
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        initial={{ opacity: 0 }}
                        key="inline-reply-bar"
                        transition={inlineComposeFadeTransition}
                      >
                        <ComposerActionBar>
                          <Button
                            disabled={
                              !hotkeyLinkedDraftMessage && isBodyRefreshPending
                            }
                            className="min-w-44 flex-1"
                            onClick={() => {
                              openInlineCompose(
                                hotkeyLinkedDraftMessage
                                  ? buildComposeDraftFromSavedDraftMessage(
                                      hotkeyLinkedDraftMessage
                                    )
                                  : buildComposeDraftFromMessageAction({
                                      action: "reply",
                                      currentUserEmail,
                                      message: hotkeyMessage,
                                      senderDomain,
                                    })
                              );
                            }}
                            type="button"
                            size="auto"
                            variant="ghost"
                          >
                            <Icon
                              aria-hidden
                              icon={
                                hotkeyLinkedDraftMessage
                                  ? Edit01Icon
                                  : MailReply02Icon
                              }
                            />
                            <Text
                              as="span"
                              className="min-w-0"
                              size="sm"
                              tone="muted"
                              truncate
                            >
                              {hotkeyLinkedDraftMessage
                                ? "Continue draft"
                                : `Reply to ${replyTargetLabel}`}
                            </Text>
                            {hotkeyLinkedDraftMessage ? null : (
                              <ShortcutHint
                                className="ml-2 hidden @sm:inline-flex"
                                shortcutId="detail-reply"
                              />
                            )}
                          </Button>
                          {showReplyAll ? (
                            <IconButtonTooltip label="Reply all">
                              <Button
                                aria-label="Reply all"
                                disabled={isBodyRefreshPending}
                                onClick={() => {
                                  openInlineCompose(
                                    buildComposeDraftFromMessageAction({
                                      action: "reply-all",
                                      currentUserEmail,
                                      existingDraftMessage:
                                        findLinkedDraftForMessage(
                                          threadMessages,
                                          hotkeyMessage,
                                          "reply-all"
                                        ),
                                      message: hotkeyMessage,
                                      senderDomain,
                                    })
                                  );
                                }}
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                <Icon aria-hidden icon={MailReplyAll02Icon} />
                                <span className="hidden items-center @sm:inline-flex">
                                  Reply all
                                  <ShortcutHint
                                    className="ml-4"
                                    shortcutId="detail-reply-all"
                                  />
                                </span>
                              </Button>
                            </IconButtonTooltip>
                          ) : null}
                          {!hotkeyLinkedDraftMessage &&
                          composeDemoMode !== true &&
                          composeManagedDemoMode !== true ? (
                            <Button
                              disabled={
                                suggestReply.isPending || isBodyRefreshPending
                              }
                              onClick={requestSuggestedReply}
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              <Icon
                                aria-hidden
                                animation={
                                  suggestReply.isPending ? "spin" : undefined
                                }
                                icon={
                                  suggestReply.isPending
                                    ? Loading03Icon
                                    : SparklesIcon
                                }
                              />
                              <span aria-live="polite">
                                {suggestReply.isPending
                                  ? "Suggesting reply…"
                                  : "Suggest reply"}
                              </span>
                            </Button>
                          ) : null}
                          <IconButtonTooltip
                            label={
                              forwardDraftMessage
                                ? "Continue forward draft"
                                : "New forward"
                            }
                          >
                            <Button
                              aria-label={
                                forwardDraftMessage
                                  ? "Continue forward draft"
                                  : "New forward"
                              }
                              disabled={isBodyRefreshPending}
                              onClick={() => {
                                openInlineCompose(
                                  buildComposeDraftFromMessageAction({
                                    action: "forward",
                                    currentUserEmail,
                                    existingDraftMessage: forwardDraftMessage,
                                    message: hotkeyMessage,
                                    senderDomain,
                                  })
                                );
                              }}
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              <Icon aria-hidden icon={ArrowRightDoubleIcon} />
                              <span className="hidden items-center @sm:inline-flex">
                                {forwardDraftMessage
                                  ? "Continue forward draft"
                                  : "Forward"}
                                <ShortcutHint
                                  className="ml-4"
                                  shortcutId="detail-forward"
                                />
                              </span>
                            </Button>
                          </IconButtonTooltip>
                        </ComposerActionBar>
                      </m.div>
                    )}
                  </AnimatePresence>
                </LazyMotion>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
};

export const MessageView = (props: MessageViewProps) => {
  const data = useMessageViewData({
    mailboxId: props.mailboxId,
    mailboxProvider: props.mailboxProvider,
    message: props.message,
    onConversationOpened: props.onConversationOpened,
    pendingActions: props.pendingActions,
  });
  const viewRef = useMessageViewFocus({
    focusOnOpen: props.focusOnOpen,
    messageId: props.message.id,
    onAutoFocusComplete: props.onAutoFocusComplete,
  });

  return (
    <MessageViewContent
      {...props}
      {...data}
      key={props.mailboxId}
      viewRef={viewRef}
    />
  );
};
