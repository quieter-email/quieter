import { Add01Icon } from "@hugeicons/core-free-icons";
import { AssistantSidebarContext } from "@quieter/app/features/chat/components/assistant-sidebar-context";
import { useReminderMutation } from "@quieter/app/features/reminders/reminder-mutations";
import { toastError } from "@quieter/app/lib/error-toast";
import { calendarWallTimeToInstant } from "@quieter/calendar/time";
import type { Reminder } from "@quieter/mail/reminders";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Text } from "@quieter/ui/text";
import { use } from "react";

import type { AgendaDay } from "./use-agenda-day";

const AgendaReminder = ({
  demo,
  reminder,
  day,
}: {
  demo: boolean;
  reminder: Reminder;
  day: AgendaDay;
}) => {
  const sidebar = use(AssistantSidebarContext);
  const mutation = useReminderMutation({ demo, reminder });
  const openDetails = async (trigger: HTMLButtonElement) => {
    try {
      await sidebar?.onOpenReminders(trigger, reminder.mailboxId, {
        kind: "detail",
        reminderId: reminder.id,
      });
    } catch (error) {
      toastError(error, { boundary: "agenda-reminder-detail" });
    }
  };
  const { target } = reminder;
  const sender =
    target.kind === "thread"
      ? day.threads.find(
          ({ thread }) =>
            thread.threadId === target.threadId &&
            thread.anchorMessage.id === target.anchorMessageId
        )?.thread.participants[0].label
      : null;
  return (
    <div className="flex items-center gap-3">
      <Checkbox
        aria-label={`Complete ${reminder.title}`}
        checked={false}
        variant="completion"
        disabled={mutation.isPending}
        onCheckedChange={() => {
          mutation.mutate({ kind: "complete" });
        }}
      >
        <CheckboxIndicator />
      </Checkbox>
      <div className="-mx-3 min-w-0 flex-1">
        <Button
          fullWidth
          onClick={(event) => {
            void openDetails(event.currentTarget);
          }}
          size="auto"
          variant="ghost"
        >
          <span className="grid min-w-0 flex-1 gap-0.5">
            <Text as="span" size="sm" truncate weight="normal">
              {reminder.title}
            </Text>
            {sender ? (
              <Text
                as="span"
                size="caption"
                tone="muted"
                truncate
                weight="normal"
              >
                {sender}
              </Text>
            ) : null}
          </span>
          <time
            className="text-caption font-normal text-muted-fg"
            dateTime={reminder.dueAt}
          >
            {day.clock.format(Date.parse(reminder.dueAt))}
          </time>
        </Button>
      </div>
    </div>
  );
};

export const AgendaReminders = ({
  day,
  demo,
  mailboxId,
}: {
  day: AgendaDay;
  demo: boolean;
  mailboxId: string;
}) => {
  const sidebar = use(AssistantSidebarContext);
  if (!sidebar) {
    return null;
  }
  const createReminder = async () => {
    try {
      const morning = calendarWallTimeToInstant({
        date: day.date,
        time: "09:00",
        timeZone: day.timeZone,
      });
      const dueAt =
        day.date === day.today && Date.parse(morning) <= day.now
          ? new Date(
              Math.min(
                day.now + 3_600_000,
                day.axis.end.epochMilliseconds - 60_000
              )
            ).toISOString()
          : morning;
      await sidebar.onCreateReminder({
        mailboxId,
        schedule: { dueAt, timeZone: day.timeZone },
        target: { kind: "standalone" },
        title: "",
      });
    } catch (error) {
      toastError(error, { boundary: "agenda-reminder-create" });
    }
  };
  const { due, reminders } = day;
  return (
    <section>
      <div className="mb-1.5 flex min-h-8 items-center justify-between">
        <Text as="h2" size="body" weight="medium">
          Reminders
        </Text>
        <IconButtonTooltip label="Add reminder">
          <Button
            aria-label="Add reminder"
            className="-mr-1.5"
            onClick={() => {
              void createReminder();
            }}
            size="icon-sm"
            variant="ghost"
          >
            <Icon icon={Add01Icon} />
          </Button>
        </IconButtonTooltip>
      </div>
      {reminders.isError ? (
        <Button
          onClick={() => {
            void reminders.refetch();
          }}
          pending={reminders.isFetching}
          size="text"
          variant="ghost"
        >
          Couldn’t load reminders. Retry
        </Button>
      ) : null}
      {!reminders.isError && due.length === 0 ? (
        <Text size="sm" tone="muted">
          {reminders.isPending ? "Loading reminders…" : "No reminders due."}
        </Text>
      ) : null}
      {due.map((reminder) => (
        <AgendaReminder
          day={day}
          demo={demo}
          key={reminder.id}
          reminder={reminder}
        />
      ))}
    </section>
  );
};
