"use client";

import {
  ArrowLeft01Icon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  ArrowTurnForwardIcon,
  FullScreenIcon,
  MinimizeScreenIcon,
  Search01Icon,
  SquareArrowOutUpRightIcon,
  CheckmarkCircle02Icon,
  InboxIcon,
  Edit01Icon,
  Loading03Icon,
  ReplyIcon,
  ReplyAllIcon,
  SparklesIcon,
  StarIcon,
  StarOffIcon,
} from "@hugeicons/core-free-icons";
import type { InlineComposeBridge } from "@quieter/app/features/chat/components/agent-workspace";
import { AssistantSidebarTrigger } from "@quieter/app/features/chat/components/assistant-sidebar-context";
import { useAgentWorkspace } from "@quieter/app/features/chat/domain/workspace-context";
import type { ComposeSurfaceProps } from "@quieter/app/features/compose/components/compose-workspace";
import type { RestoreUndoneDraft } from "@quieter/app/features/compose/components/held-send-toast";
import {
  buildComposeDraftFromMessageAction,
  buildComposeDraftFromSavedDraftMessage,
  findLinkedDraftForMessage,
  getReplyOptions,
} from "@quieter/app/features/compose/domain/compose-actions";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import {
  loadComposeWorkspace,
  useWorkspaceModule,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/workspace-component-loaders";
import { ConversationLabels } from "@quieter/app/features/message-labels/components/conversation-labels";
import { ConversationPlacementAction } from "@quieter/app/features/message-thread/components/conversation-placement-action";
import { CorrespondentHistoryAction } from "@quieter/app/features/message-thread/components/correspondent-history-action";
import { createMailboxThreadMessageActionHandlers } from "@quieter/app/features/message-thread/components/message-action-handlers";
import { MessageActionsDropdown } from "@quieter/app/features/message-thread/components/message-actions";
import { MessageAttachments } from "@quieter/app/features/message-thread/components/message-attachments";
import {
  LetterTimeline,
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
import type { MessageListItem } from "@quieter/app/lib/mail";
import { findMessagesInCachedMailboxQueries } from "@quieter/app/lib/mail/inbox-query/query-cache";
import { getThreadWithDetailsOptions } from "@quieter/app/lib/mail/thread-query";
import { orpc } from "@quieter/app/lib/orpc";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import {
  getMailAddressKey,
  splitMailAddressList,
} from "@quieter/mail/compose/schema";
import {
  getMailConversationFolder,
  isIncomingInboxMessage,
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
import { Separator } from "@quieter/ui/separator";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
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
import { MailSearchHighlight } from "../../message-list/components/mail-search-highlight";
import { ReplySource } from "./reply-source";
import { useMessageViewHotkeys } from "./use-message-view-hotkeys";
import { useQueuedReply } from "./use-queued-reply";

const composeReveal = { duration: 320, easing: "ease-in-out" };

const InlineComposeSurface = (props: ComposeSurfaceProps) => {
  const module = useWorkspaceModule(loadComposeWorkspace);
  if (!module) {
    return (
      <ComposerEditorFrame className="min-h-42">
        <output
          aria-live="polite"
          className="grid flex-1 place-items-center text-body-sm text-muted-fg"
        >
          Loading composer…
        </output>
      </ComposerEditorFrame>
    );
  }
  return <module.ComposeSurface {...props} />;
};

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
    canComposeFromMailbox: supportsCompose,
    canOpenQueuedReply,
    composeDemoMode,
    composeManagedDemoMode,
    composePersistDrafts,
    composeSenderMailbox,
    currentMessage,
    currentUserEmail,
    reader,
    showDesktopBack = false,
    gmailLabels,
    hotkeyMessage: latestMessage,
    latestThreadMessageId,
    isBodyRefreshPending,
    mixedScope,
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
    threadIsUnread,
    threadLabelIds,
    threadMessages,
    verificationCodes,
    viewRef,
    visibleMessages,
  } = props;
  const canComposeFromMailbox =
    supportsCompose && composeSenderMailbox?.capabilities.canSend !== false;
  const proofMessage = reader?.proofMessageId
    ? visibleMessages.find((entry) => entry.id === reader.proofMessageId)
    : undefined;
  const queuedMessage =
    reader?.replyQueue === true
      ? visibleMessages.find((entry) => entry.id === reader.queueMessageId)
      : undefined;
  const replyQueue = reader?.replyQueue === true && canComposeFromMailbox;
  const awaitingReply =
    queuedMessage !== undefined &&
    reader?.replyStatus?.messageIds.has(queuedMessage.id) !== true &&
    isIncomingInboxMessage(queuedMessage) &&
    isIncomingConversationMessage(queuedMessage) &&
    latestThreadMessageId === queuedMessage.id;
  const focused = reader?.focused === true && !replyQueue;
  const [letterId, setLetterId] = useState<string | null>(null);
  const hotkeyMessage =
    proofMessage ??
    (focused && letterId
      ? visibleMessages.find((item) => item.id === letterId)
      : undefined) ??
    (awaitingReply ? queuedMessage : undefined) ??
    latestMessage;
  const missingProofSource = !!reader?.proofMessageId && !proofMessage;
  const hotkeyLinkedDraftMessage = findLinkedDraftForMessage(
    threadMessages,
    hotkeyMessage
  );
  const participants = new Set(
    visibleMessages.flatMap((entry) =>
      [entry.from, entry.to, entry.cc]
        .flatMap(splitMailAddressList)
        .map(getMailAddressKey)
        .filter(Boolean)
    )
  );
  const summary = [
    `${visibleMessages.length} ${visibleMessages.length === 1 ? "message" : "messages"}`,
    ...(participants.size > 0
      ? [
          `${participants.size} ${participants.size === 1 ? "person" : "people"}`,
        ]
      : []),
  ].join(", ");
  const activeMailbox =
    mixedScope === undefined
      ? listMailbox
      : getConversationPlacementCategory(
          message.threadHasIncoming ??
            visibleMessages.some(isIncomingConversationMessage),
          threadLabelIds
        );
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
  const replyStatus =
    replyQueue && !inlineDraft ? reader?.replyStatus : undefined;
  const checkingReply =
    replyQueue &&
    !inlineDraft &&
    (!canOpenQueuedReply ||
      replyStatus?.pending === true ||
      replyStatus?.failed === true);
  const inlineComposerRef = useRef<HTMLDivElement | null>(null);
  const replyBarRef = useRef<HTMLDivElement>(null);
  const replyBarBounds = useRef<DOMRect | null>(null);
  const composeRevisionRef = useRef(0);
  if (threadScope.threadId !== message.threadId) {
    setThreadScope({ threadId: message.threadId });
    setLetterId(null);
    setSnoozeDialog({ action: "snooze", open: false });
    setInlineDraft(null);
    setActionDraft(null);
  }
  const queryClient = useQueryClient();
  const agentWorkspace = useAgentWorkspace();
  const openInlineCompose = (draft: ComposeDraftState) => {
    if (checkingReply || (!draft.draftId && isBodyRefreshPending)) {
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
      replyBarBounds.current =
        replyBarRef.current?.getBoundingClientRect() ?? null;
      setInlineDraft(draft);
    }
  };
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const composer = inlineComposerRef.current;
    const actions = replyBarRef.current;
    if (!inlineDraft || !viewport || !composer || !actions) {
      return;
    }
    const bar = replyBarBounds.current;
    replyBarBounds.current = null;
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    if (!bar || bar.bottom > viewport.getBoundingClientRect().bottom) {
      composer.scrollIntoView({
        behavior: reducedMotion ? "instant" : "smooth",
        block: "nearest",
      });
      return;
    }

    const animations: Animation[] = [];
    let { scrollTop } = viewport;
    const { clientHeight } = viewport;
    const observer = new ResizeObserver(() => {
      // The editor and forwarded attachments can finish loading after the first layout.
      if (
        viewport.scrollTop !== scrollTop ||
        viewport.clientHeight !== clientHeight
      ) {
        observer.disconnect();
        return;
      }
      viewport.scrollTop +=
        composer.getBoundingClientRect().bottom - bar.bottom;
      const shift = viewport.scrollTop - scrollTop;
      ({ scrollTop } = viewport);
      const mask = composer.firstElementChild;
      const editor = mask?.firstElementChild;
      if (reducedMotion || animations.length > 0 || !mask || !editor) {
        return;
      }

      // Move the rounded mask over the editor without moving its toolbar.
      composer.dataset.revealing = "";
      const reveal = mask.animate(
        {
          transform: [
            `translateY(calc(100% - ${bar.height}px))`,
            "translateY(0)",
          ],
        },
        composeReveal
      );
      reveal.onfinish = () => {
        delete composer.dataset.revealing;
      };
      animations.push(
        reveal,
        editor.animate(
          {
            transform: [
              `translateY(calc(${bar.height}px - 100%))`,
              "translateY(0)",
            ],
          },
          composeReveal
        ),
        actions.animate(
          { opacity: [1, 0] },
          {
            duration: 150,
            easing: "ease-out",
          }
        ),
        editor.animate(
          { opacity: [0, 1] },
          {
            delay: 80,
            duration: 200,
            easing: "ease-in-out",
            fill: "backwards",
          }
        )
      );
      // Offset the scroll before paint so the messages move with the reveal.
      if (shift) {
        for (
          let item = composer.parentElement?.previousElementSibling;
          item;
          item = item.previousElementSibling
        ) {
          animations.push(
            item.animate(
              [{ translate: `0 ${shift}px` }, { translate: "0 0" }],
              composeReveal
            )
          );
        }
      }
    });
    observer.observe(composer);
    return () => {
      observer.disconnect();
      delete composer.dataset.revealing;
      for (const animation of animations) {
        animation.cancel();
      }
    };
  }, [inlineDraft, actionDraft]);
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
  const { showReplyAll, to: replyTo } = getReplyOptions(
    hotkeyMessage,
    currentUserEmail,
    senderDomain
  );
  const addresses = splitMailAddressList(replyTo);
  const replyTarget = parseSender(addresses[0]);
  const replyTargetLabel =
    addresses.length > 1
      ? "all recipients"
      : replyTarget.name.split(/\s+/u)[0] ||
        replyTarget.email ||
        replyTarget.display ||
        "sender";
  const threadIsImportant =
    message.threadIsImportant ??
    threadMessages.some((item) => item.isImportant === true);
  const onHandled = reader?.onHandled ?? onBackToList;
  const showInlineCompose =
    canComposeFromMailbox &&
    activeMailbox !== "drafts" &&
    !missingProofSource &&
    !checkingReply;
  const replyToMessage = (source: MessageListItem) => {
    const linked = findLinkedDraftForMessage(threadMessages, source);
    openInlineCompose(
      linked
        ? buildComposeDraftFromSavedDraftMessage(linked)
        : buildComposeDraftFromMessageAction({
            action: "reply",
            currentUserEmail,
            message: source,
            senderDomain,
          })
    );
  };
  const queue = useQueuedReply({
    draft: inlineDraft,
    mailboxActions,
    mailboxId,
    queuedMessage: awaitingReply ? queuedMessage : undefined,
    reader,
    ready: showInlineCompose && canOpenQueuedReply,
    replyToMessage,
    threadId: message.threadId,
  });
  const threadActions = createMailboxThreadMessageActionHandlers({
    activeMailbox,
    conversationFolder: getMailConversationFolder(currentMessage),
    keepOpenOnPlacement: mixedScope === "all",
    mailboxActions,
    onBackToList: onHandled,
    queuePlacement: queue.placement,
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
  useMessageViewHotkeys({
    activeMailbox,
    canComposeFromMailbox:
      canComposeFromMailbox &&
      !isBodyRefreshPending &&
      !missingProofSource &&
      !checkingReply,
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
    showReplyAll,
    threadActions,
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

  let focusLabel = focused ? "Exit focus mode" : "Focus conversation";
  let focusIcon = focused ? MinimizeScreenIcon : FullScreenIcon;
  if (replyQueue) {
    focusLabel = "Open conversation";
    focusIcon = SquareArrowOutUpRightIcon;
  }
  const breadcrumbHeader = focused || replyQueue;
  const stepControls =
    reader?.position === undefined ? null : (
      <>
        <span className="mx-1 hidden text-caption text-muted-fg tabular-nums @md:inline">
          {reader.total === undefined
            ? `#${reader.position}`
            : `${reader.position} of ${reader.total}`}
        </span>
        <IconButtonTooltip label="Previous conversation">
          <Button
            aria-label="Previous conversation"
            chrome="toolbar"
            disabled={!reader.onPrevious}
            onClick={() => {
              reader.onPrevious?.();
            }}
            size="icon-sm"
            variant="ghost"
          >
            <Icon aria-hidden icon={ArrowUp01Icon} />
          </Button>
        </IconButtonTooltip>
        <IconButtonTooltip label="Next conversation">
          <Button
            aria-label="Next conversation"
            chrome="toolbar"
            disabled={!reader.onNext}
            onClick={() => {
              reader.onNext?.();
            }}
            size="icon-sm"
            variant="ghost"
          >
            <Icon aria-hidden icon={ArrowDown01Icon} />
          </Button>
        </IconButtonTooltip>
      </>
    );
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
            onHandled?.();
          }
        }}
        beforeApply={queue.placement?.prepare}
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
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-1 px-3 @md:px-4">
        {breadcrumbHeader && reader?.breadcrumb !== undefined ? (
          <div className="min-w-0 flex-1 truncate">{reader.breadcrumb}</div>
        ) : null}
        {replyQueue && stepControls ? (
          <div className="hidden shrink-0 items-center gap-1 lg:flex">
            {stepControls}
            <Separator className="mx-2 h-4" orientation="vertical" />
          </div>
        ) : null}
        {onBackToList ? (
          <div
            className={cn("shrink-0", {
              "lg:hidden": !showDesktopBack || breadcrumbHeader,
            })}
          >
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
        <div
          className={cn("flex shrink-0 items-center gap-1 empty:hidden", {
            "me-auto": !breadcrumbHeader,
            "ms-auto": breadcrumbHeader && !(replyQueue && stepControls),
          })}
          ref={headerActionsRef}
        >
          {toggleThreadPlacement && (
            <ConversationPlacementAction
              key={message.threadId}
              buttonText={
                mobileDoneAction !== "button" && !returnThreadToInbox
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
                chrome="toolbar"
                disabled={isThreadActionPending}
                onClick={toggleThreadImportance}
                size="icon-sm"
                type="button"
                variant="ghost"
              >
                <Icon
                  aria-hidden
                  fill={threadIsImportant ? "currentColor" : "none"}
                  icon={StarIcon}
                  tone={threadIsImportant ? "muted" : undefined}
                />
              </Button>
            </IconButtonTooltip>
          ) : null}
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
            <div className="shrink-0">
              <MessageActionsDropdown
                key={`${mailboxId}:${message.threadId}:${hotkeyMessage.id}`}
                actions={threadActions}
                inlineImportance={canSetThreadImportance}
                inlineLabels
                isMessageActionPending={pendingActions.isMessageActionPending(
                  hotkeyMessage.id
                )}
                isThreadActionPending={pendingActions.isThreadActionPending(
                  message.threadId
                )}
                isUnread={threadIsUnread}
                mailbox={activeMailbox}
                mailboxId={mailboxId}
                message={{
                  ...hotkeyMessage,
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
        {reader && (
          <div
            className={cn("hidden shrink-0 items-center gap-1 lg:flex", {
              "ms-auto": !breadcrumbHeader,
            })}
          >
            {focused && !replyQueue && stepControls ? (
              <Separator className="mx-2 h-4" orientation="vertical" />
            ) : null}
            {!replyQueue && stepControls}
            <IconButtonTooltip label={focusLabel}>
              <Button
                aria-label={focusLabel}
                chrome="toolbar"
                onClick={() => {
                  reader.onToggleFocus();
                }}
                size="icon-sm"
                variant="ghost"
              >
                <Icon aria-hidden icon={focusIcon} />
              </Button>
            </IconButtonTooltip>
            {focused && reader.onSearch ? (
              <IconButtonTooltip label="Search mail">
                <Button
                  aria-label="Search mail"
                  chrome="toolbar"
                  onClick={() => {
                    reader.onSearch?.();
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Icon aria-hidden icon={Search01Icon} />
                </Button>
              </IconButtonTooltip>
            ) : null}
          </div>
        )}
        <AssistantSidebarTrigger variant="ghost" size="icon-sm" />
      </header>
      <div className="flex min-h-0 flex-1">
        {navigationInteractionRef === undefined ||
        focused ||
        replyQueue ? null : (
          <div
            // oxlint-disable-next-line shadcn/no-arbitrary-values -- The measured thread rail animates only its gutter and opacity.
            className="flex w-14 shrink-0 items-center justify-center overflow-x-clip py-4 pl-4 transition-none duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out) empty:w-0 empty:pl-0 empty:opacity-0 motion-safe:data-animate-thread-rail:transition-[width,padding-left,opacity] pointer-coarse:w-16 pointer-coarse:empty:w-0"
            ref={gutterRef}
          />
        )}
        <div
          className="@container relative min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto"
          data-message-detail-scroll-container
          ref={viewportRef}
        >
          <div
            className={cn(
              "mx-auto flex min-h-full w-full min-w-0 flex-col px-4 pb-6 @md:px-5",
              {
                "max-w-160 pt-10": focused,
                "max-w-180 pt-14": replyQueue,
                "max-w-188 pt-5": !focused && !replyQueue,
              }
            )}
            ref={
              navigationInteractionRef === undefined
                ? undefined
                : setNavigationContent
            }
          >
            {focused && (
              <div className="mb-5 shrink-0 @6xl:sticky @6xl:top-10 @6xl:mb-0 @6xl:h-0">
                <div className="max-h-52 overflow-y-auto @6xl:absolute @6xl:end-full @6xl:me-10 @6xl:max-h-[75dvh] @6xl:w-52 @7xl:w-64">
                  <LetterTimeline
                    mailboxEmail={currentUserEmail}
                    summary={summary}
                    messages={visibleMessages}
                    selectedId={hotkeyMessage.id}
                    onSelect={(id) => {
                      composeRevisionRef.current += 1;
                      setLetterId(id);
                      if (viewportRef.current) {
                        viewportRef.current.scrollTop = 0;
                      }
                    }}
                  />
                </div>
              </div>
            )}
            {replyQueue &&
            hotkeyMessage.attachments &&
            hotkeyMessage.attachments.length > 0 ? (
              <div className="mb-4 @6xl:absolute @6xl:top-14 @6xl:left-4 @6xl:w-38 @7xl:left-26">
                <MessageAttachments
                  attachments={hotkeyMessage.attachments.map((item) => ({
                    ...item,
                    messageId: hotkeyMessage.id,
                  }))}
                  mailboxId={mailboxId}
                  replyQueue
                  senderName={parseSender(hotkeyMessage.from).name}
                />
              </div>
            ) : null}
            <div
              className={cn("mb-6 flex flex-col gap-1.5", {
                "mb-7 flex-col-reverse gap-3": focused,
              })}
            >
              <h1 className="text-title-sm font-medium wrap-anywhere text-fg">
                <MailSearchHighlight field="subject" text={subject} />
              </h1>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 empty:hidden">
                {visibleMessages.length > 1 && !focused && !replyQueue ? (
                  <span className="order-last text-caption text-muted-fg">
                    {summary}
                  </span>
                ) : null}
                <ConversationLabels
                  layout="stacked"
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

            <ThreadMessageList
              mailboxEmail={currentUserEmail}
              key={reader?.proofMessageId ?? message.threadId}
              proofMessageId={reader?.proofMessageId}
              focused={focused}
              queuedMessageId={awaitingReply ? queuedMessage.id : undefined}
              onReply={
                showInlineCompose && !isBodyRefreshPending
                  ? replyToMessage
                  : undefined
              }
              allThreadMessages={threadMessages}
              bodyLoadState={bodyLoadState}
              isMessageActionPending={pendingActions.isMessageActionPending}
              threadId={message.threadId}
              mailboxId={mailboxId}
              mailboxProvider={mailboxProvider}
              messages={focused ? [hotkeyMessage] : visibleMessages}
              navigationScope={
                navigationInteractionRef === undefined ||
                focused ||
                replyQueue ||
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
                canComposeFromMailbox && !checkingReply
                  ? openInlineCompose
                  : undefined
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

            {replyQueue && !inlineDraft && bodyLoadState.kind === "paused" ? (
              <output className="block pt-6 text-body-sm text-muted-fg">
                Waiting for a connection to check the latest reply…
              </output>
            ) : null}
            {replyStatus?.failed === true ? (
              <div className="pt-6">
                <Button
                  size="text"
                  variant="ghost"
                  onClick={() => {
                    void queue.retryReplyStatus();
                  }}
                >
                  Couldn’t check for scheduled replies. Retry
                </Button>
              </div>
            ) : null}
            {replyStatus?.pending === true ? (
              <output className="block pt-6 text-body-sm text-muted-fg">
                Checking for scheduled replies…
              </output>
            ) : null}
            {showInlineCompose ? (
              <div
                className={cn("shrink-0 pt-6", {
                  "-mx-1 @2xl:-mx-2": !focused && !replyQueue,
                  "mt-auto": !replyQueue,
                  "pt-9": focused,
                  relative: replyQueue,
                })}
              >
                <div
                  className="group/composer relative data-revealing:overflow-clip data-revealing:rounded-lg"
                  data-inline-compose-host={inlineDraft ? true : undefined}
                  ref={inlineComposerRef}
                >
                  {inlineDraft ? (
                    <div className="group-data-revealing/composer:overflow-clip group-data-revealing/composer:rounded-lg group-data-revealing/composer:bg-section">
                      <div>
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
                          onSendConfirmed={queue.handleSendConfirmed}
                          onManageSnippets={onManageSnippets}
                          placementGuard={queue.placementGuard}
                          onRestoreUndoneSend={restoreUndoneSend}
                          persistDrafts={composePersistDrafts}
                          senderEmail={currentUserEmail}
                          senderMailbox={composeSenderMailbox}
                          variant="inline"
                        />
                      </div>
                    </div>
                  ) : null}
                  <div
                    className={cn({
                      "absolute inset-x-0 bottom-0 opacity-0": inlineDraft,
                    })}
                    inert={!!inlineDraft}
                    ref={replyBarRef}
                  >
                    <ComposerActionBar
                      onFocus={() => {
                        void loadComposeWorkspace();
                      }}
                      onPointerEnter={() => {
                        void loadComposeWorkspace();
                      }}
                    >
                      <Button
                        disabled={
                          !hotkeyLinkedDraftMessage && isBodyRefreshPending
                        }
                        className="min-w-32 flex-1"
                        onClick={() => {
                          replyToMessage(hotkeyMessage);
                        }}
                        type="button"
                        size="auto"
                        variant="ghost"
                      >
                        <Icon
                          aria-hidden
                          icon={
                            hotkeyLinkedDraftMessage ? Edit01Icon : ReplyIcon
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
                            <Icon aria-hidden icon={ReplyAllIcon} />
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
                      {hotkeyMessage.id === latestMessage.id &&
                      !hotkeyLinkedDraftMessage &&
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
                          size="icon-sm"
                          type="button"
                          variant="ghost"
                        >
                          <Icon aria-hidden icon={ArrowTurnForwardIcon} />
                        </Button>
                      </IconButtonTooltip>
                    </ComposerActionBar>
                  </div>
                </div>
                {replyQueue && inlineDraft ? (
                  <ReplySource
                    anchor={(actionDraft ?? inlineDraft).draftAnchor}
                    messages={visibleMessages}
                    verificationCodes={verificationCodes}
                  />
                ) : null}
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
    replyQueue: props.reader?.replyQueue === true,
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
