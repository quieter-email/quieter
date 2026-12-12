"use client";

import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { splitQuotedText } from "@quieter/app/features/message-thread/domain/mail-html";
import type { MessageListItem } from "@quieter/app/lib/mail";
import type { ComposeDraftAnchor } from "@quieter/mail/compose/schema";
import {
  getLatestConversationMessageId,
  isIncomingConversationMessage,
} from "@quieter/mail/messages";
import {
  formatMessageDate,
  formatMessageListDate,
  parseSender,
} from "@quieter/mail/thread-list";
import { Button } from "@quieter/ui/button";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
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
  const { timeFormat } = useDateTimePreferences();
  if (
    !anchor ||
    anchor.seededBy === "forward" ||
    anchor.sourceMessageId !== getLatestConversationMessageId(messages)
  ) {
    return null;
  }

  const target = messages.find(
    (message) =>
      message.id === anchor.sourceMessageId &&
      message.threadId === anchor.sourceThreadId
  );
  if (!target || !isIncomingConversationMessage(target)) {
    return null;
  }
  const correspondent = parseSender(target.from).email;
  if (!correspondent) {
    return null;
  }
  const earlier = messages.flatMap((message) => {
    if (
      message.id === target.id ||
      message.threadId !== target.threadId ||
      !isIncomingConversationMessage(message) ||
      message.scheduledSend ||
      message.otpToken ||
      verificationCodes.some((code) => code.messageId === message.id) ||
      parseSender(message.from).email !== correspondent ||
      !message.bodyText
    ) {
      return [];
    }
    const body = splitQuotedText(message.bodyText, {
      preserveQuoteOnly: false,
    }).body.trim();
    return body && !body.startsWith(">") ? [{ ...message, body }] : [];
  });
  const sourceId = getLatestConversationMessageId(earlier);
  const source = earlier.find((message) => message.id === sourceId);
  if (!source) {
    return null;
  }

  const { body } = source;
  const sender = parseSender(source.from);
  const date = formatMessageListDate(source, undefined, timeFormat);

  return (
    <aside
      aria-label="Earlier in this conversation"
      className="mt-4 flex min-w-0 flex-col items-start gap-2 border-s-2 border-q-cyan-fg ps-3.5 @6xl:absolute @6xl:start-full @6xl:top-6 @6xl:ms-6 @6xl:mt-0 @6xl:w-42 @7xl:ms-10 @7xl:w-58"
    >
      <Text size="micro">Earlier in this conversation</Text>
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
          <bdi className="truncate">{sender.name || sender.email}</bdi>
          {date && <span>{date}</span>}
          <Icon icon={ArrowUpRight01Icon} size={12} />
        </PopoverTrigger>
        <PopoverContent align="end" scrollable size="sm">
          <PopoverTitle className="wrap-anywhere">
            {sender.display}
          </PopoverTitle>
          {date && (
            <Text size="caption" tone="muted">
              {formatMessageDate(source, "full", timeFormat)}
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
