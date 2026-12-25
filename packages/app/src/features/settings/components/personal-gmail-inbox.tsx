"use client";

import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { formatMessageListDate, parseSender } from "@quieter/mail/thread-list";
import type { RouterInputs } from "@quieter/orpc";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
import {
  Dialog,
  DialogBody,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  DialogContent,
  DialogTrigger,
  DialogCloseButton,
} from "@quieter/ui/dialog";
import {
  MailListRowDetails,
  mailListRowFrameVariants,
  mailListRowParts,
} from "@quieter/ui/mail-list-row";
import {
  Select,
  SelectTrigger,
  SelectItem,
  SelectContent,
} from "@quieter/ui/select";
import { Text } from "@quieter/ui/text";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { PersonalGmailComposer } from "./personal-gmail-composer";
import { SettingsInlineLoading } from "./settings-layout";

type Scope = RouterInputs["mail"]["personalInboxList"];
type InboxProps = Scope & { active: boolean };

const InboxList = ({
  scope,
  onOpen,
}: {
  scope: Scope;
  onOpen: (id: string) => void;
}) => {
  const { timeFormat } = useDateTimePreferences();
  const result = useQuery({
    ...orpc.mail.personalInboxList.queryOptions({ input: scope }),
    gcTime: 0,
    refetchInterval: 15_000,
    retry: false,
  });
  if (result.isError) {
    return (
      <Button variant="secondary" onClick={() => void result.refetch()}>
        Retry inbox
      </Button>
    );
  }
  if (!result.data) {
    return <SettingsInlineLoading label="Loading the inbox" />;
  }
  if (result.data.length === 0) {
    return (
      <Text tone="muted" size="sm">
        The inbox is empty.
      </Text>
    );
  }
  return (
    <ul>
      {result.data.map((message) => {
        const sender = parseSender(message.from);
        const subject = message.subject || "No subject";
        return (
          <li key={message.threadId} className={mailListRowFrameVariants()}>
            <span
              aria-hidden
              className={cn(
                mailListRowParts.overlay,
                "opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100"
              )}
            />
            {message.isUnread === true && (
              <span aria-hidden className={mailListRowParts.unreadIndicator} />
            )}
            <button
              type="button"
              className={mailListRowParts.trigger}
              aria-label={`Open ${subject} from ${sender.display}`}
              onClick={() => {
                onOpen(message.threadId);
              }}
            />
            <div className="flex min-w-0 flex-1 ps-2 lg:ps-5">
              <MailListRowDetails
                sender={sender.name || sender.email || "Unknown sender"}
                senderEmail={sender.email}
                subject={subject}
                timestamp={formatMessageListDate(
                  message,
                  undefined,
                  timeFormat
                )}
                unread={message.isUnread}
                inset="balanced"
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
};

const InboxThread = ({
  scope,
  threadId,
  active,
  onBack,
}: {
  scope: Scope;
  threadId: string;
  active: boolean;
  onBack: () => void;
}) => {
  const thread = useQuery({
    ...orpc.mail.personalInboxThread.queryOptions({
      input: { ...scope, threadId },
    }),
    gcTime: 0,
    refetchInterval: 30_000,
    retry: false,
  });
  const modify = useMutation(
    orpc.mail.personalInboxModify.mutationOptions({
      gcTime: 0,
      mutationKey: ["personal-inbox", scope.mailboxId, threadId, scope.epoch],
      onError: (error) => {
        toastError(error, { boundary: "personal-gmail-inbox" });
      },
      onSuccess: async (_, request) => {
        if (request.action.kind === "archive") {
          onBack();
          return;
        }
        await thread.refetch();
      },
      retry: false,
    })
  );
  if (thread.isError) {
    return (
      <Button variant="secondary" onClick={() => void thread.refetch()}>
        Retry conversation
      </Button>
    );
  }
  if (!thread.data) {
    return <SettingsInlineLoading label="Loading the conversation" />;
  }
  const { messages, labels, subject } = thread.data;
  const targets = messages.filter(
    (message) =>
      !message.labelIds.some((label) =>
        ["SPAM", "TRASH", "DRAFT"].includes(label)
      )
  );
  const unread = targets.some((message) => message.labelIds.includes("UNREAD"));
  const applied = (id: string) =>
    targets.every((message) => message.labelIds.includes(id));
  const change = (
    action: RouterInputs["mail"]["personalInboxModify"]["action"]
  ) => {
    modify.mutate({
      ...scope,
      action,
      messageIds: targets.map((message) => message.id),
      requestId: crypto.randomUUID(),
      threadId,
    });
  };
  return (
    <>
      <Text as="h3" weight="medium" className="wrap-anywhere">
        {subject || "No subject"}
      </Text>
      {active && targets.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={modify.isPending}
            onClick={() => {
              change({ kind: "archive" });
            }}
          >
            Archive
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={modify.isPending}
            onClick={() => {
              change({ kind: "read", read: unread });
            }}
          >
            {unread ? "Mark read" : "Mark unread"}
          </Button>
          {labels.length > 0 && (
            <Select<string>
              value={null}
              onValueChange={(id) => {
                if (id) {
                  change({ apply: !applied(id), kind: "label", labelId: id });
                }
              }}
            >
              <SelectTrigger
                aria-label="Labels"
                size="sm"
                variant="ghost"
                disabled={modify.isPending}
              >
                Labels
              </SelectTrigger>
              <SelectContent>
                {labels.map((label) => (
                  <SelectItem key={label.id} value={label.id}>
                    {applied(label.id) ? "Remove" : "Add"} {label.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      )}
      {messages.map((message) => (
        <article key={message.id} className="space-y-2 wrap-anywhere">
          <Text size="sm" weight="medium">
            {message.from || "Unknown sender"}
          </Text>
          <Text size="sm" className="whitespace-pre-wrap">
            {message.body || "No text content"}
          </Text>
        </article>
      ))}
    </>
  );
};

const InboxContent = ({ active, ...scope }: InboxProps) => {
  const [threadId, setThreadId] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  if (writing && active) {
    return (
      <PersonalGmailComposer
        scope={scope}
        onBack={() => {
          setWriting(false);
        }}
      />
    );
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>Limited inbox</DialogTitle>
        <DialogDescription>
          {active
            ? "Changes to these recent messages affect your real Gmail account."
            : "Read only. Opening a conversation leaves it unread."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody
        key={threadId}
        spacing="4"
        className="min-h-0 overflow-y-auto"
      >
        {threadId === null ? (
          <InboxList scope={scope} onOpen={setThreadId} />
        ) : (
          <InboxThread
            scope={scope}
            threadId={threadId}
            active={active}
            onBack={() => {
              setThreadId(null);
            }}
          />
        )}
      </DialogBody>
      <DialogFooter>
        <DialogCloseButton>Close</DialogCloseButton>
        {threadId === null ? (
          active && (
            <Button
              onClick={() => {
                setWriting(true);
              }}
            >
              New message
            </Button>
          )
        ) : (
          <Button
            onClick={() => {
              setThreadId(null);
            }}
          >
            Back to inbox
          </Button>
        )}
      </DialogFooter>
    </>
  );
};

export const PersonalGmailInbox = (props: InboxProps) => {
  // Reopening during the close animation would otherwise resume the composer.
  const [openCount, setOpenCount] = useState(0);
  return (
    <Dialog
      key={`${props.mailboxId}:${props.buildId}:${props.epoch}`}
      onOpenChange={(open) => {
        if (open) {
          setOpenCount((count) => count + 1);
        }
      }}
    >
      <DialogTrigger render={<Button size="sm" variant="secondary" />}>
        Open limited inbox
      </DialogTrigger>
      <DialogContent className="flex max-h-[85dvh] flex-col">
        <InboxContent key={openCount} {...props} />
      </DialogContent>
    </Dialog>
  );
};
