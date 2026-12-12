"use client";

import type { ConfirmComposeSend } from "@quieter/app/features/compose/components/use-compose-dialog-controller";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import { toastError } from "@quieter/app/lib/error-toast";
import { refreshLoadedMessagesPages } from "@quieter/app/lib/mail/inbox-query/index";
import { isMessageUnread } from "@quieter/mail/messages";
import type { MessageListItem } from "@quieter/mail/messages";
import { toast } from "@quieter/ui/toast";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

import type { MessageViewProps } from "./message-view-types";

export const useQueuedReply = ({
  draft,
  mailboxActions,
  mailboxId,
  queuedMessage,
  reader,
  ready,
  replyToMessage,
  threadId,
}: Pick<MessageViewProps, "reader" | "mailboxActions" | "mailboxId"> & {
  draft: ComposeDraftState | null;
  queuedMessage?: MessageListItem;
  ready: boolean;
  replyToMessage: (source: MessageListItem) => void;
  threadId: string;
}) => {
  const queryClient = useQueryClient();
  const placementGuard = useRef<(() => Promise<boolean>) | null>(null);
  const activeThread = useRef<string | null>(null);
  useLayoutEffect(() => {
    activeThread.current = threadId;
    return () => {
      activeThread.current = null;
    };
  }, [threadId]);

  const queueThread = useRef<string | null>(null);
  const openQueuedReply = useEffectEvent(async () => {
    if (draft) {
      return;
    }
    if (!queuedMessage) {
      toast.info(
        "This conversation has changed. Check Today for the latest replies."
      );
      reader?.onHandled?.();
      try {
        await refreshLoadedMessagesPages(
          queryClient,
          mailboxId,
          "inbox",
          undefined,
          { prioritizeOverLiveSync: true }
        );
      } catch (error) {
        toastError(error, { boundary: "reply-queue-refresh" });
      }
      return;
    }
    replyToMessage(queuedMessage);
    // The queue is a snapshot. A newer arrival must never be marked read by this action.
    if (mailboxActions.canMarkRead && isMessageUnread(queuedMessage)) {
      try {
        await mailboxActions.markMessageAsRead(queuedMessage.id);
      } catch (error) {
        toastError(error, { boundary: "message-read-state" });
      }
    }
  });
  const queuedId = reader?.queueMessageId;
  const queueReady =
    ready &&
    reader?.replyStatus?.pending !== true &&
    reader?.replyStatus?.failed !== true;
  useEffect(() => {
    if (!queuedId) {
      queueThread.current = null;
    } else if (
      reader?.replyQueue === true &&
      queueReady &&
      queueThread.current !== queuedId
    ) {
      queueThread.current = queuedId;
      void openQueuedReply();
    }
  }, [queueReady, queuedId, reader?.replyQueue]);

  const placement = reader?.onQueueRestored
    ? {
        onUndone: () => reader.onQueueRestored?.(threadId),
        prepare: async () => {
          if (draft && (await placementGuard.current?.()) !== true) {
            toast.info("Save, send or discard your reply first.");
            return false;
          }
          return activeThread.current === threadId;
        },
      }
    : undefined;
  const handleSendConfirmed: ConfirmComposeSend = (outcome, anchor) => {
    const answersQueuedMessage =
      !!anchor &&
      anchor.seededBy !== "forward" &&
      anchor.sourceMessageId === queuedId &&
      anchor.sourceThreadId === threadId;
    if (answersQueuedMessage) {
      reader?.onSent?.();
    }
    return answersQueuedMessage && outcome === "held"
      ? placement?.onUndone
      : undefined;
  };

  const retryReplyStatus = async () => {
    try {
      await reader?.replyStatus?.retry();
    } catch (error) {
      toastError(error, { boundary: "reply-queue-refresh" });
    }
  };

  return { handleSendConfirmed, placement, placementGuard, retryReplyStatus };
};
