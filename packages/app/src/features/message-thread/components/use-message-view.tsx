"use client";

import type { MailboxPendingActions } from "@quieter/app/features/mailbox/components/mailbox-action-handlers";
import type { MessageBodyLoadState } from "@quieter/app/features/message-thread/components/message-body";
import { ApiSourceAction } from "@quieter/app/features/message-thread/components/message-inspector-panel";
import type { MessageViewProps } from "@quieter/app/features/message-thread/components/message-view-types";
import { toastError } from "@quieter/app/lib/error-toast";
import { getThreadLabelIds } from "@quieter/app/lib/gmail/thread-list";
import {
  hasRenderableMessageBody,
  isMessageUnread,
  MAILBOX_LABELS,
} from "@quieter/app/lib/mail";
import type { MessageListItem } from "@quieter/app/lib/mail";
import {
  mergeMessagePreservingLoadedDetails,
  upsertMessageInThreadData,
} from "@quieter/app/lib/mail/inbox-query/data";
import { labelsQueryOptions } from "@quieter/app/lib/mail/labels-query";
import {
  getThreadWithDetailsOptions,
  shouldRefreshThreadContent,
} from "@quieter/app/lib/mail/thread-query";
import { verificationCodesQueryOptions } from "@quieter/app/lib/mail/verification-codes-query";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { getLatestConversationMessageId } from "@quieter/mail/messages";
import { toast } from "@quieter/ui/toast";
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef } from "react";

const isDraftMessage = (message: MessageListItem) =>
  (message.draftId?.trim() ?? "") !== "" ||
  message.labelIds?.includes(MAILBOX_LABELS.drafts) === true;

const getMessagesMissingLoadedBody = (messages: readonly MessageListItem[]) =>
  messages.filter(
    (threadMessage) =>
      (threadMessage.snippet?.trim() ?? "") !== "" &&
      !hasRenderableMessageBody(threadMessage)
  );

const resolveThreadSubject = (
  visibleMessages: MessageListItem[],
  threadDataSubject: string | undefined,
  messageSubject: string | undefined
): string => {
  for (const threadMessage of visibleMessages) {
    const trimmedSubject = threadMessage.subject?.trim() ?? "";
    if (trimmedSubject !== "") {
      return trimmedSubject;
    }
  }

  const trimmedThreadSubject = threadDataSubject?.trim() ?? "";
  if (trimmedThreadSubject !== "") {
    return trimmedThreadSubject;
  }

  const trimmedMessageSubject = messageSubject?.trim() ?? "";
  if (trimmedMessageSubject !== "") {
    return trimmedMessageSubject;
  }

  return "(No subject)";
};

export const useMessageViewData = ({
  replyQueue,
  onConversationOpened,
  mailboxId,
  mailboxProvider,
  message,
  pendingActions,
}: {
  replyQueue: boolean;
  onConversationOpened?: MessageViewProps["onConversationOpened"];
  mailboxId: string;
  mailboxProvider: MessageViewProps["mailboxProvider"];
  message: MessageListItem;
  pendingActions: MailboxPendingActions;
}) => {
  const queryClient = useQueryClient();
  const {
    data: rawGmailLabels,
    isError: isLabelsError,
    isPaused: areLabelsPaused,
    isPending: isLabelsPending,
  } = useQuery(labelsQueryOptions(mailboxId, mailboxProvider !== "api"));
  const gmailLabels = rawGmailLabels ?? [];
  const areLabelsPending = isLabelsPending && rawGmailLabels === undefined;
  const areLabelsError = isLabelsError && rawGmailLabels === undefined;
  const includeDraftsInThreadCount =
    (mailboxProvider !== "gmail" && !isSandboxMailboxId(mailboxId)) ||
    isDraftMessage(message);
  const expectedMessage = {
    id: message.id,
    includeDrafts: includeDraftsInThreadCount,
    threadMessageCount: message.threadMessageCount,
  };
  const {
    data: threadData,
    error: threadError,
    isError: isThreadError,
    isFetching: isThreadFetching,
    isPaused: isThreadPaused,
    isPending: isThreadPending,
    isPlaceholderData: isThreadPlaceholder,
    isSuccess: isThreadSuccess,
    refetch: refetchThread,
  } = useQuery({
    // react-doctor-disable-next-line react-doctor/no-event-handler
    ...getThreadWithDetailsOptions(
      mailboxId,
      message.threadId,
      true,
      expectedMessage
    ),
    // Auto-reply needs a current source even when a complete thread was prefetched.
    ...(replyQueue && {
      persister: undefined,
      refetchOnMount: true,
      staleTime: 0,
    }),
    placeholderData: {
      messages: [message],
      snippet: message.snippet,
      subject: message.subject,
      threadId: message.threadId,
    },
    refetchInterval: (query) => {
      const thread = query.state.data;
      const missingBodyCount =
        thread === undefined
          ? 0
          : getMessagesMissingLoadedBody(thread.messages).length;
      return thread !== undefined &&
        query.state.dataUpdateCount < 2 &&
        missingBodyCount > 0
        ? 250
        : false;
    },
  });
  useEffect(() => {
    let cancelled = false;
    const expectedThreadMessage = {
      id: message.id,
      includeDrafts: includeDraftsInThreadCount,
      threadMessageCount: message.threadMessageCount,
    };
    const options = getThreadWithDetailsOptions(
      mailboxId,
      message.threadId,
      true,
      expectedThreadMessage
    );
    if (
      shouldRefreshThreadContent(
        queryClient.getQueryData(options.queryKey),
        expectedThreadMessage
      )
    ) {
      void Promise.allSettled([
        (async () => {
          const thread = await queryClient.query(options);
          if (
            !cancelled &&
            shouldRefreshThreadContent(thread, expectedThreadMessage)
          ) {
            await queryClient.query({ ...options, staleTime: 0 });
          }
        })(),
      ]);
    }
    return () => {
      cancelled = true;
    };
  }, [
    includeDraftsInThreadCount,
    mailboxId,
    message.id,
    message.threadId,
    message.threadMessageCount,
    queryClient,
  ]);
  const createApiMailboxMutation = useMutation({
    ...orpc.mail.createManagedMailboxForApiMessage.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "api-mailbox",
        fallback: "Could not create mailbox.",
      });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
        queryClient.invalidateQueries({ queryKey: ["messages", mailboxId] }),
      ]);
      toast.success("Mailbox created.");
    },
  });
  const selectedThreadMessage = threadData?.messages.find(
    (entry) => entry.id === message.id
  );
  const currentMessage = selectedThreadMessage
    ? mergeMessagePreservingLoadedDetails(message, selectedThreadMessage)
    : message;
  const threadMessages = upsertMessageInThreadData(threadData, currentMessage)
    ?.messages ?? [currentMessage];
  const threadLabelIds = getThreadLabelIds(threadMessages);
  const messages = threadMessages.filter(
    (threadMessage) => !isDraftMessage(threadMessage)
  );
  const visibleMessages = messages.length > 0 ? messages : [message];
  const codeMessageIds = visibleMessages.map(
    (threadMessage) => threadMessage.id
  );
  const codeMessageIdBuckets: string[][] = [];
  for (let offset = 0; offset < codeMessageIds.length; offset += 100) {
    codeMessageIdBuckets.push(codeMessageIds.slice(offset, offset + 100));
  }
  const codeQueries = useQueries({
    queries: codeMessageIdBuckets.map((messageIds) =>
      verificationCodesQueryOptions(
        queryClient,
        mailboxId,
        { messageIds, mode: "messages" },
        mailboxProvider !== "api"
      )
    ),
  });
  const verificationCodes = codeQueries.flatMap(
    (query) => query.data?.items ?? []
  );
  const openedPrefetchedThread =
    mailboxProvider !== "api" && threadData?.prefetched === true;
  const hasCompleteCachedThread =
    !isThreadPending &&
    !isThreadPlaceholder &&
    !shouldRefreshThreadContent(threadData, expectedMessage);
  const hasReadySingleMessage =
    !isDraftMessage(message) &&
    hasRenderableMessageBody(message) &&
    (message.threadMessageCount ?? 1) <= 1 &&
    (threadData?.messages.every((entry) => entry.id === message.id) ?? true);
  const hasReadyThreadContent =
    hasCompleteCachedThread || hasReadySingleMessage;
  const isBodyRefreshPending =
    !hasReadyThreadContent && (isThreadPending || isThreadFetching);
  const isThreadLoadError =
    (replyQueue || !hasCompleteCachedThread) &&
    isThreadError &&
    !isThreadFetching;
  const isThreadLoadPaused =
    (replyQueue || !hasReadyThreadContent) &&
    isThreadPaused &&
    !isThreadLoadError;
  let bodyLoadState: MessageBodyLoadState = { kind: "ready" };
  if (isThreadLoadError) {
    bodyLoadState = { error: threadError, kind: "error" };
  } else if (isThreadLoadPaused) {
    bodyLoadState = { kind: "paused" };
  } else if (isBodyRefreshPending) {
    bodyLoadState = { kind: "loading" };
  }
  useEffect((): (() => void) | undefined => {
    if (!openedPrefetchedThread) {
      return undefined;
    }
    const timer = setTimeout(() => {
      void Promise.allSettled([
        queryClient.query({
          ...getThreadWithDetailsOptions(mailboxId, message.threadId),
          staleTime: 0,
        }),
      ]);
    }, 350);
    return () => {
      clearTimeout(timer);
    };
  }, [mailboxId, message.threadId, openedPrefetchedThread, queryClient]);
  const subject = resolveThreadSubject(
    visibleMessages,
    threadData?.subject,
    message.subject
  );
  const activationRef = useRef<{
    key: string;
    recorded: boolean;
  } | null>(null);
  useEffect(() => {
    const selectionKey = JSON.stringify([
      mailboxId,
      message.threadId,
      message.id,
    ]);
    if (activationRef.current?.key !== selectionKey) {
      activationRef.current = { key: selectionKey, recorded: false };
    }
    if (
      activationRef.current.recorded ||
      !onConversationOpened ||
      !isThreadSuccess ||
      isThreadPlaceholder ||
      threadData?.threadId !== message.threadId
    ) {
      return;
    }
    const selected = threadData.messages.find(
      (entry) =>
        entry.id === message.id &&
        entry.threadId === message.threadId &&
        !isDraftMessage(entry)
    );
    if (selected === undefined) {
      return;
    }
    activationRef.current.recorded = true;
    onConversationOpened({
      mailboxId,
      message: {
        ...mergeMessagePreservingLoadedDetails(message, selected),
        subject,
      },
    });
  }, [
    isThreadPlaceholder,
    isThreadSuccess,
    mailboxId,
    message,
    onConversationOpened,
    subject,
    threadData,
  ]);
  const threadIsUnread = visibleMessages.some((entry) =>
    isMessageUnread(entry)
  );
  const canComposeFromMailbox = mailboxProvider !== "api";
  const { apiSource } = message;
  const isThreadActionPending = pendingActions.isThreadActionPending(
    message.threadId
  );
  const hotkeyMessage = visibleMessages.at(-1) ?? message;
  const apiSourceAction = (
    <ApiSourceAction
      apiSource={apiSource}
      isPending={createApiMailboxMutation.isPending}
      onCreateMailbox={() => {
        createApiMailboxMutation.mutate({
          mailboxId,
          messageId: message.id,
        });
      }}
    />
  );

  return {
    apiSource,
    apiSourceAction,
    areLabelsError,
    areLabelsPaused,
    areLabelsPending,
    bodyLoadState,
    canComposeFromMailbox,
    canOpenQueuedReply:
      isThreadSuccess &&
      !isThreadPlaceholder &&
      !isThreadFetching &&
      bodyLoadState.kind === "ready",
    currentMessage,
    gmailLabels,
    hotkeyMessage,
    isBodyRefreshPending,
    isThreadActionPending,
    // The reader can retain a cached list row that no longer exists in the thread.
    latestThreadMessageId: getLatestConversationMessageId(
      threadData?.messages ?? []
    ),
    refetchThread,
    subject,
    threadIsUnread,
    threadLabelIds,
    threadMessages,
    verificationCodes,
    visibleMessages,
  };
};

export const useMessageViewFocus = ({
  focusOnOpen,
  messageId,
  onAutoFocusComplete,
}: Pick<MessageViewProps, "focusOnOpen" | "onAutoFocusComplete"> & {
  messageId: string;
}) => {
  const viewRef = useRef<HTMLElement>(null);
  const onAutoFocusCompleteRef = useRef(onAutoFocusComplete);

  useEffect(() => {
    onAutoFocusCompleteRef.current = onAutoFocusComplete;
  }, [onAutoFocusComplete]);

  useEffect(() => {
    if (focusOnOpen !== true) {
      // oxlint-disable-next-line no-useless-undefined -- React effects may return an optional cleanup.
      return undefined;
    }

    const frameId = requestAnimationFrame(() => {
      const view = viewRef.current;
      const focusTarget = [
        ...(view?.querySelectorAll<HTMLElement>(
          "button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])"
        ) ?? []),
      ].find((element) => element.getClientRects().length > 0);
      const target = focusTarget ?? view;
      target?.focus({ focusVisible: true, preventScroll: true });
      if (target && document.activeElement === target) {
        onAutoFocusCompleteRef.current?.();
      }
    });

    return () => {
      cancelAnimationFrame(frameId);
    };
  }, [focusOnOpen, messageId]);

  return viewRef;
};
