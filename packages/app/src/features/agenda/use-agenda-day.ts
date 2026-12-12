import { useMailboxListController } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-list-controller";
import {
  compareReminderDueOrder,
  reminderListOptions,
} from "@quieter/app/features/reminders/reminder-query";
import { parseSender } from "@quieter/app/lib/gmail/message-utils";
import { buildThreadListEntries } from "@quieter/app/lib/gmail/thread-list";
import { getMessageSortTimestamp } from "@quieter/app/lib/mail/inbox-query/data";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import { inboxRouteApi } from "@quieter/app/lib/route-apis";
import {
  createCalendarDayTimeAxis,
  getZonedDateTimeFields,
} from "@quieter/calendar/time";
import { isIncomingConversationMessage } from "@quieter/mail/messages";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { useCalendarData } from "../calendar/components/use-calendar-data";
import { getCalendarEventKey } from "../calendar/domain/calendar-event-form";
import {
  getCalendarPreferencesKey,
  readCalendarPreferences,
} from "../calendar/domain/calendar-preferences";
import { getCalendarSchedule } from "../calendar/domain/calendar-schedule";

export type AgendaSource = {
  canReply: boolean;
  demo: boolean;
  mailboxId: string;
  mailboxProvider: "gmail" | "managed" | "api";
  userId: string;
};

export const useAgendaDay = ({
  canReply,
  demo,
  mailboxId,
  mailboxProvider,
  userId,
}: AgendaSource) => {
  const preview = usePreviewPersona();
  const { timeFormat } = useDateTimePreferences();
  const zone = inboxRouteApi.useSearch({
    select: (search) => search.calendarTimeZone,
  });
  const timeZone = zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const interval = window.setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      window.clearInterval(interval);
    };
  }, []);
  const today = getZonedDateTimeFields({
    instant: new Date(now).toISOString(),
    timeZone,
  }).date;
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const date = selectedDate ?? today;
  const axis = useMemo(
    () => createCalendarDayTimeAxis(date, timeZone),
    [date, timeZone]
  );
  const start = axis.start.epochMilliseconds;
  const end = axis.end.epochMilliseconds;
  const clock = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    hour12: timeFormat === "12h",
    minute: "2-digit",
    timeZone,
  });

  const preferences = useMemo(
    () => readCalendarPreferences(getCalendarPreferencesKey(userId, preview)),
    [userId, preview]
  );
  const calendar = useCalendarData({
    date,
    hiddenCalendarKeys: preferences.hiddenCalendarKeys,
    preview,
    range: { end: axis.end.toString(), start: axis.start.toString(), timeZone },
    userId,
  });
  const { events: visible, calendars } = calendar;
  const events = useMemo(() => {
    const eventById = new Map(
      visible.map((event) => [getCalendarEventKey(event), event])
    );
    const { items } = getCalendarSchedule({
      axes: new Map([[date, axis]]),
      calendars,
      dates: [date],
      events: visible,
      timeZone,
    });
    return items
      .flatMap((item) => {
        const event = eventById.get(item.id);
        if (
          !event ||
          event.status === "cancelled" ||
          event.attendees.some(
            (attendee) => attendee.self && attendee.response === "declined"
          )
        ) {
          return [];
        }
        return [{ ...item, event, start: start + item.startMinute * 60_000 }];
      })
      .toSorted((left, right) => left.start - right.start);
  }, [axis, visible, calendars, date, start, timeZone]);

  const reminders = useQuery({
    ...reminderListOptions(mailboxId, "active", demo),
    enabled: mailboxProvider !== "api" && mailboxId !== "",
  });
  const due = (reminders.data?.items ?? [])
    .filter((item) => {
      const dueAt = Date.parse(item.dueAt);
      return item.status === "active" && dueAt >= start && dueAt < end;
    })
    .toSorted(compareReminderDueOrder);
  const mail = useMailboxListController({
    activeMailbox: "inbox",
    isDemoMode: demo && mailboxProvider === "gmail",
    isManagedDemoMode: demo && mailboxProvider === "managed",
    mailboxId,
    mailboxProvider,
    messageId: null,
    searchQuery:
      demo || date === today
        ? ""
        : `after:${start / 1000 - 1} before:${end / 1000}`,
    threadId: null,
  });
  const threads = useMemo(() => {
    const conversations = buildThreadListEntries(mail.flattenedMessages);
    return conversations.flatMap((thread) => {
      const message = thread.anchorMessage;
      const timestamp = getMessageSortTimestamp(message);
      const onDay = timestamp >= start && timestamp < end;
      if (
        (!onDay && date !== today) ||
        !isIncomingConversationMessage(message)
      ) {
        return [];
      }
      const recipient = message.replyTo
        ? parseSender(message.replyTo).email
        : thread.participants[0].email;
      const priority =
        canReply &&
        !!recipient &&
        !/^(?:(?:no|do[._-]?not)[._-]?reply|notifications?|alerts?)@/iu.test(
          recipient
        ) &&
        (thread.isImportant || thread.unreadCount > 0) &&
        !message.otpToken &&
        message.unsubscribeKey?.startsWith("list:") !== true &&
        !message.unsubscribeUrl &&
        !message.unsubscribeMailto;
      return [{ onDay, priority, thread, timestamp }];
    });
  }, [canReply, date, end, mail.flattenedMessages, start, today]);
  const replies = threads
    .filter((row) => row.priority)
    .toSorted(
      (left, right) =>
        Number(right.thread.isImportant) - Number(left.thread.isImportant)
    );
  const other = threads.filter((row) => !row.priority);

  return {
    axis,
    calendar,
    clock,
    date,
    due,
    events,
    mail,
    now,
    other,
    reminders,
    replies,
    setDate: setSelectedDate,
    start,
    threads,
    timeFormat,
    timeZone,
    today,
  };
};

export type AgendaDay = ReturnType<typeof useAgendaDay>;
