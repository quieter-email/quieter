"use client";

import { ChatView } from "@quieter/app/features/chat/components/chat-view";
import {
  useMailboxMessageId,
  useMailboxThreadId,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { useMemo } from "react";
import type { ComponentProps } from "react";

export const MailboxChat = ({
  query,
  ...props
}: Omit<ComponentProps<typeof ChatView>, "mailContext"> & {
  query: string;
}) => {
  const messageId = useMailboxMessageId();
  const threadId = useMailboxThreadId();
  const mailContext = useMemo(
    () =>
      messageId || threadId || query
        ? { messageId, query: query || undefined, threadId }
        : undefined,
    [messageId, query, threadId]
  );
  return <ChatView {...props} mailContext={mailContext} />;
};
