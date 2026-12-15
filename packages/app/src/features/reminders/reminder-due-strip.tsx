"use client";

import { AssistantSidebarContext } from "@quieter/app/features/chat/components/assistant-sidebar-context";
import { useMailboxSearchActions } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { REMINDER_DUE_SUMMARY_LIMIT } from "@quieter/mail/reminders";
import type { Reminder } from "@quieter/mail/reminders";
import { Button } from "@quieter/ui/button";
import { CardStack } from "@quieter/ui/card-stack";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
import { Text } from "@quieter/ui/text";
import { useQueries } from "@tanstack/react-query";
import { use, useState } from "react";

import { ReminderActions } from "./reminder-actions";
import { useReminderMutation } from "./reminder-mutations";
import {
  compareReminderDueOrder,
  reminderDueSummaryOptions,
  useReminderClock,
} from "./reminder-query";

const ReminderDueRow = ({
  reminder,
  demo,
  now,
  onOpen,
  onEdit,
}: {
  reminder: Reminder;
  demo: boolean;
  now: number;
  onOpen: () => void;
  onEdit: () => void;
}) => {
  const { timeFormat } = useDateTimePreferences();
  const change = useReminderMutation({ demo, reminder });

  return (
    <>
      <Checkbox
        aria-label={`Complete ${reminder.title}`}
        checked={false}
        disabled={change.isPending}
        onCheckedChange={() => {
          change.mutate({ kind: "complete" });
        }}
      >
        <CheckboxIndicator />
      </Checkbox>
      <Button
        className="min-w-0 flex-1 justify-start"
        onClick={onOpen}
        size="text"
        title={reminder.title}
        variant="ghost"
      >
        <Text as="span" size="sm" truncate weight="normal">
          {reminder.title}
        </Text>
      </Button>
      <time
        className="shrink-0 text-caption text-muted-fg"
        dateTime={reminder.dueAt}
      >
        {Date.parse(reminder.dueAt) <= now
          ? "Due now"
          : new Intl.DateTimeFormat(undefined, {
              hour: "numeric",
              hour12: timeFormat === "12h",
              minute: "2-digit",
              timeZone: reminder.timeZone,
            }).format(new Date(reminder.dueAt))}
      </time>
      <div className="shrink-0" data-card-stack-actions>
        <ReminderActions demo={demo} onEdit={onEdit} reminder={reminder} />
      </div>
    </>
  );
};

export const ReminderDueStrip = ({
  mailboxId,
  demo = false,
  scopes,
}: {
  mailboxId?: string;
  demo?: boolean;
  scopes?: { mailboxId: string; demo: boolean; label: string }[];
}) => {
  const sidebar = use(AssistantSidebarContext);
  const navigate = useMailboxSearchActions();
  const [pinnedScope, setPinnedScope] = useState<string | null>(null);
  const mailboxScopes = scopes ?? (mailboxId ? [{ demo, mailboxId }] : []);
  const scopeKey = mailboxScopes
    .map((scope) => `${scope.mailboxId}:${scope.demo}`)
    .toSorted()
    .join("|");
  const queries = useQueries({
    queries: mailboxScopes.map((scope) =>
      reminderDueSummaryOptions(scope.mailboxId, scope.demo)
    ),
  });
  const summaries = queries.map((query) =>
    query.isError ? undefined : query.data
  );
  const items = summaries
    .flatMap((summary) => summary?.items ?? [])
    .toSorted(compareReminderDueOrder)
    .slice(0, REMINDER_DUE_SUMMARY_LIMIT);
  const now = useReminderClock(items);
  const [first] = items;
  if (first === undefined || sidebar === null) {
    return null;
  }
  const totalCount = summaries.reduce(
    (total, summary) => total + (summary?.totalCount ?? 0),
    0
  );
  const destinations = scopes ?? [{ label: null, mailboxId: first.mailboxId }];

  return (
    <CardStack
      footer={
        totalCount > REMINDER_DUE_SUMMARY_LIMIT ? (
          <div className="flex min-w-0 flex-wrap justify-center gap-1">
            {destinations.map((destination, index) => {
              const { label, mailboxId: id } = destination;
              const count = summaries[index]?.totalCount ?? 0;
              return count === 0 ? null : (
                <Button
                  className="max-w-full"
                  key={id}
                  onClick={(event) => {
                    void sidebar.onOpenReminders(event.currentTarget, id);
                  }}
                  size="text"
                  type="button"
                  variant="subtle-link"
                >
                  <span className="truncate">
                    {label ?? "View all reminders"}
                  </span>
                  {label !== null && (
                    <span className="shrink-0">{count} due</span>
                  )}
                </Button>
              );
            })}
          </div>
        ) : undefined
      }
      items={items.map((reminder) => ({
        content: (
          <ReminderDueRow
            demo={mailboxScopes.some(
              (scope) => scope.mailboxId === reminder.mailboxId && scope.demo
            )}
            now={now}
            onEdit={() => {
              void sidebar.onOpenReminders(undefined, reminder.mailboxId, {
                kind: "edit",
                reminder,
              });
            }}
            onOpen={() => {
              if (reminder.target.kind === "thread") {
                void navigate({
                  mailbox: "inbox",
                  mailboxId: reminder.mailboxId,
                  messageId: reminder.target.anchorMessageId,
                  threadId: reminder.target.threadId,
                  workspace: null,
                });
              } else {
                void sidebar.onOpenReminders(undefined, reminder.mailboxId, {
                  kind: "detail",
                  reminderId: reminder.id,
                });
              }
            }}
            reminder={reminder}
          />
        ),
        id: reminder.id,
      }))}
      label="Due reminders"
      onPinnedChange={(next) => {
        setPinnedScope(next ? scopeKey : null);
      }}
      pinned={pinnedScope === scopeKey}
      totalCount={totalCount}
    />
  );
};
