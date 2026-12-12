"use client";

import {
  ArrowUpRight01Icon,
  SquareLock01Icon,
} from "@hugeicons/core-free-icons";
import { splitQuotedText } from "@quieter/app/features/message-thread/domain/mail-html";
import type { MessageListItem } from "@quieter/app/lib/mail";
import type { ComposeDraftAnchor } from "@quieter/mail/compose/schema";
import { extractMessageIds } from "@quieter/mail/message-id";
import { getMailConversationFolder } from "@quieter/mail/messages";
import {
  formatMessageDate,
  formatMessageListDate,
  parseSender,
} from "@quieter/mail/thread-list";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@quieter/ui/popover";
import { Text } from "@quieter/ui/text";

export const ReplySource = ({
  anchor,
  messages,
  verificationCodes,
}: {
  anchor: ComposeDraftAnchor | null | undefined;
  messages: readonly MessageListItem[];
  verificationCodes: readonly { messageId: string }[];
}) => {
  const target = messages.at(-1);
  if (
    !anchor ||
    anchor.seededBy === "forward" ||
    target?.id !== anchor.sourceMessageId ||
    target.threadId !== anchor.sourceThreadId
  ) {
    return null;
  }

  const parentId =
    extractMessageIds(target.inReplyTo)[0] ??
    extractMessageIds(target.references).at(-1);
  const source = parentId
    ? messages.findLast(
        (message) => message.messageHeaderId?.trim() === parentId
      )
    : messages.at(-2);
  if (
    !source?.bodyText ||
    source.threadId !== target.threadId ||
    source.id === target.id ||
    getMailConversationFolder(source) !== "active" ||
    source.scheduledSend ||
    source.otpToken ||
    verificationCodes.some((code) => code.messageId === source.id)
  ) {
    return null;
  }

  const body = splitQuotedText(source.bodyText).body.trim();
  const sender = parseSender(source.from);
  if (!sender.display || !body || body.startsWith(">")) {
    return null;
  }
  const date = formatMessageListDate(source);

  return (
    <aside
      aria-label="Earlier in this conversation"
      className="mt-4 flex min-w-0 flex-col items-start gap-2 border-s-2 border-q-cyan-fg ps-3.5 @6xl:absolute @6xl:start-full @6xl:top-1/2 @6xl:ms-8 @6xl:mt-0 @6xl:w-46 @7xl:ms-10 @7xl:w-58"
    >
      <div className="flex items-center gap-1.5">
        <Icon icon={SquareLock01Icon} size={12} />
        <Text size="micro">Only you see this</Text>
      </div>
      <blockquote
        className="line-clamp-4 text-body-sm wrap-anywhere"
        dir="auto"
      >
        <q>{body}</q>
      </blockquote>
      <Popover key={source.id}>
        <PopoverTrigger
          render={<Button className="max-w-full" size="text" variant="ghost" />}
        >
          <span className="sr-only">View earlier message from </span>
          <bdi className="truncate">
            {sender.name || sender.email || sender.display}
          </bdi>
          {date && <span>{date}</span>}
          <Icon icon={ArrowUpRight01Icon} size={12} />
        </PopoverTrigger>
        <PopoverContent align="end" scrollable size="sm">
          <PopoverTitle className="wrap-anywhere">
            {sender.display}
          </PopoverTitle>
          {date && (
            <Text size="caption" tone="muted">
              {formatMessageDate(source, "full")}
            </Text>
          )}
          <Text
            className="mt-3 wrap-anywhere whitespace-pre-wrap"
            dir="auto"
            size="sm"
          >
            {body}
          </Text>
        </PopoverContent>
      </Popover>
    </aside>
  );
};
