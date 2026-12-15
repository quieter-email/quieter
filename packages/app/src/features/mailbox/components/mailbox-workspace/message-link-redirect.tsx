import { LoadingPage } from "@quieter/app/components/loading-page";
import { getThreadWithDetailsOptions } from "@quieter/app/lib/mail/thread-query";
import { useQuery } from "@tanstack/react-query";
import { Navigate } from "@tanstack/react-router";

import { resolveMessageMailbox } from "../../domain/message-link";

export const MessageLinkRedirect = ({
  mailboxId,
  messageId,
  sentOnly,
  threadId,
}: {
  mailboxId: string;
  messageId: string;
  sentOnly: boolean;
  threadId: string;
}) => {
  const thread = useQuery(
    getThreadWithDetailsOptions(mailboxId, threadId, !sentOnly)
  );
  if (!sentOnly && thread.isPending) {
    return <LoadingPage />;
  }
  const mailbox = sentOnly
    ? "sent"
    : resolveMessageMailbox(thread.data?.messages ?? [], messageId);
  return (
    <Navigate
      from="/"
      replace
      to="/"
      search={(previous) => ({ ...previous, mailbox })}
    />
  );
};
