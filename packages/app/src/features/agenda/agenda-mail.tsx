import { ArrowRight02Icon, MailReply02Icon } from "@hugeicons/core-free-icons";
import { toastError } from "@quieter/app/lib/error-toast";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import { formatMessageListDate } from "@quieter/mail/thread-list";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { Text } from "@quieter/ui/text";
import { useTransition } from "react";

import {
  getSenderInitials,
  MailSenderAvatar,
} from "../../components/mail-sender-avatar";
import type { AgendaDay } from "./use-agenda-day";

export type AgendaMailActions = {
  onOpenReplies: (threads: ThreadListEntry[]) => void;
  onOpenThread: (thread: ThreadListEntry) => Promise<void>;
  onSelectInbox: () => void;
};

export const AgendaMail = ({
  day,
  onOpenReplies,
  onOpenThread,
  onSelectInbox,
}: AgendaMailActions & { day: AgendaDay }) => {
  const { clock, due, loadingMail, mail, mailFailed, other, replies } = day;
  const more = mail.listState.hasNextPage;
  const complete = !more && !mailFailed && !loadingMail && !mail.isRefreshing;
  const [retrying, startRetry] = useTransition();
  const refresh = async () => {
    try {
      await day.refreshMail();
    } catch (error) {
      toastError(error, { boundary: "agenda-mail-refresh" });
    }
  };
  const openReplies = (offset: number) => {
    const queue = [...replies.slice(offset), ...replies.slice(0, offset)];
    if (queue.length > 0) {
      onOpenReplies(queue.map((row) => row.thread));
    }
  };
  return (
    <div className="min-w-0 space-y-7">
      <section>
        <div className="mb-2 flex min-h-8 items-center justify-between gap-3">
          <Text as="h2" size="body" weight="medium">
            Needs a reply{" "}
            {replies.length > 0 ? (
              <Text
                as="span"
                className="ms-1"
                size="caption"
                tone="muted"
                weight="normal"
              >
                {replies.length}
                {more ? "+" : null}
              </Text>
            ) : null}
          </Text>
          {replies.length > 0 ? (
            <Button
              onClick={() => {
                openReplies(0);
              }}
              size="text"
              variant="ghost"
            >
              Open replies <Icon icon={ArrowRight02Icon} size={14} />
            </Button>
          ) : null}
        </div>
        {mailFailed ? (
          <Button
            onClick={() => {
              startRetry(refresh);
            }}
            pending={mail.isRefreshing || retrying}
            size="text"
            variant="ghost"
          >
            Couldn’t load mail. Retry
          </Button>
        ) : null}
        {!mailFailed &&
        (loadingMail || (mail.isRefreshing && replies.length === 0)) ? (
          <Text size="sm" tone="muted">
            Loading mail…
          </Text>
        ) : null}
        {replies.length === 0 && complete ? (
          <Text size="sm" tone="muted">
            No replies waiting.
          </Text>
        ) : null}
        {replies.slice(0, 3).map(({ thread, onDay, timestamp }, index) => {
          const { anchorMessage, participants, subject, threadId } = thread;
          const sender = participants[0].label;
          const reminder = due.find(
            ({ target }) =>
              target.kind === "thread" && target.threadId === threadId
          );
          return (
            <div className="-mx-3" key={threadId}>
              <Button
                fullWidth
                onClick={() => {
                  openReplies(index);
                }}
                size="auto"
                variant="ghost"
              >
                <MailSenderAvatar
                  avatarUrlDark={anchorMessage.senderAvatarUrls?.dark}
                  avatarUrlLight={anchorMessage.senderAvatarUrls?.light}
                  fallbackLabel={getSenderInitials(sender)}
                  size="sm"
                />
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <Text as="span" size="sm" truncate weight="normal">
                    {subject}
                  </Text>
                  <Text
                    as="span"
                    size="caption"
                    tone="muted"
                    truncate
                    weight="normal"
                  >
                    {sender}
                  </Text>
                </span>
                {reminder ? (
                  <span className="shrink-0 text-caption font-normal text-q-cyan-fg">
                    Due {clock.format(Date.parse(reminder.dueAt))}
                  </span>
                ) : (
                  <Text as="span" size="caption" tone="muted" weight="normal">
                    {onDay
                      ? clock.format(timestamp)
                      : formatMessageListDate(anchorMessage)}
                  </Text>
                )}
                <Icon icon={MailReply02Icon} />
              </Button>
            </div>
          );
        })}
        {more && !loadingMail && !mailFailed ? (
          <Button
            disabled={mail.isRefreshing}
            onClick={() => {
              mail.loadMoreMessages();
            }}
            size="text"
            variant="ghost"
          >
            Check more mail for replies{" "}
            <Icon icon={ArrowRight02Icon} size={14} />
          </Button>
        ) : null}
      </section>
      <section>
        <div className="mb-1.5 flex min-h-8 items-center justify-between gap-3">
          <Text as="h2" size="body" weight="medium">
            Other mail
          </Text>
          <Button onClick={onSelectInbox} size="text" variant="ghost">
            View inbox <Icon icon={ArrowRight02Icon} size={14} />
          </Button>
        </div>
        {other.length === 0 && complete ? (
          <Text size="sm" tone="muted">
            No other mail.
          </Text>
        ) : null}
        {other.slice(0, 4).map(({ thread, timestamp, onDay }) => (
          <div className="-mx-3" key={thread.threadId}>
            <Button
              fullWidth
              onClick={() => {
                void onOpenThread(thread);
              }}
              size="auto"
              variant="ghost"
            >
              <span className="relative grid min-h-6 w-full grid-cols-[22%_1fr_auto] items-center gap-3">
                {thread.unreadCount > 0 ? (
                  <span className="absolute -left-2.5 size-1.5 rounded-full bg-primary">
                    <span className="sr-only">Unread</span>
                  </span>
                ) : null}
                <Text as="span" size="sm" truncate weight="normal">
                  {thread.participants[0].label}
                </Text>
                <Text as="span" size="sm" truncate weight="normal">
                  {thread.subject}
                </Text>
                <Text as="span" size="caption" tone="muted" weight="normal">
                  {onDay
                    ? clock.format(timestamp)
                    : formatMessageListDate(thread.anchorMessage)}
                </Text>
              </span>
            </Button>
          </div>
        ))}
      </section>
    </div>
  );
};
