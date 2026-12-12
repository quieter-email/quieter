import { useMailboxListController } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-list-controller";
import {
  compareReminderDueOrder,
  reminderListOptions,
} from "@quieter/app/features/reminders/reminder-query";
import { refreshLoadedMessagesPages } from "@quieter/app/lib/mail/inbox-query/sync";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import { inboxRouteApi } from "@quieter/app/lib/route-apis";
import {
  createCalendarDayTimeAxis,
  getZonedDateTimeFields,
} from "@quieter/calendar/time";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { useCalendarData } from "../calendar/components/use-calendar-data";
import { getCalendarEventKey } from "../calendar/domain/calendar-event-form";
import {
  getCalendarPreferencesKey,
  readCalendarPreferences,
} from "../calendar/domain/calendar-preferences";
import { getCalendarSchedule } from "../calendar/domain/calendar-schedule";
import { getAgendaThreads } from "./agenda-replies";
import type { ReplyStatus } from "./agenda-replies";

export type AgendaSource = {
  selectedDate: string | null;
  replyStatus: ReplyStatus;
  onSelectDate: (date: string | null) => void;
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
  selectedDate,
  replyStatus,
  onSelectDate,
  userId,
}: AgendaSource) => {
  const client = useQueryClient();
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
  const searchQuery =
    date === today ? "" : `after:${start / 1000 - 1} before:${end / 1000}`;
  const mail = useMailboxListController({
    activeMailbox: "inbox",
    inboxOnly: true,
    isDemoMode: demo && mailboxProvider === "gmail",
    isManagedDemoMode: demo && mailboxProvider === "managed",
    mailboxId,
    mailboxProvider,
    messageId: null,
    searchQuery,
    threadId: null,
  });
  const threads = useMemo(() => {
    if (mail.isPlaceholderData) {
      return [];
    }
    return getAgendaThreads(
      mail.paginationMessages,
      canReply,
      replyStatus.messageIds
    ).flatMap((row) => {
      const onDay = row.timestamp >= start && row.timestamp < end;
      return onDay || date === today ? [{ ...row, onDay }] : [];
    });
  }, [
    canReply,
    date,
    end,
    mail.paginationMessages,
    mail.isPlaceholderData,
    replyStatus.messageIds,
    start,
    today,
  ]);
  const missingActivity =
    canReply &&
    threads.some(({ thread }) => !thread.anchorMessage.threadLatestMessageId);
  const mailFailed =
    mail.listState.isError ||
    !!mail.syncError ||
    replyStatus.failed ||
    missingActivity;
  const refreshMail = async () => {
    if (replyStatus.failed) {
      await replyStatus.retry();
    }
    if (missingActivity) {
      await refreshLoadedMessagesPages(
        client,
        mailboxId,
        "inbox",
        searchQuery,
        {
          preserveUnrefreshedPages: false,
          prioritizeOverLiveSync: true,
        }
      );
    } else if (mail.listState.isError || mail.syncError) {
      await mail.refreshMessages();
    }
  };
  const replies = threads
    .filter((row) => row.priority && !replyStatus.pending && !mailFailed)
    .toSorted(
      (left, right) =>
        Number(right.thread.isImportant) - Number(left.thread.isImportant)
    );
  const other = threads.filter((row) => !row.priority);
  const loadingMail =
    replyStatus.pending ||
    mail.isLoadingEmptyMessages ||
    mail.isPlaceholderData ||
    mail.listState.isFetchingNextPage;
  // Cached pages can settle between renders without a visible fetching state.
  const nextAutoPage =
    mail.listState.hasNextPage &&
    mail.rawPages.length < 3 &&
    replies.length < 3 &&
    !mailFailed &&
    !loadingMail &&
    !mail.isRefreshing
      ? mail.rawPages.length + 1
      : null;
  const { loadMoreMessages } = mail;
  useEffect(() => {
    if (nextAutoPage !== null) {
      loadMoreMessages();
    }
  }, [nextAutoPage, loadMoreMessages]);

  return {
    axis,
    calendar,
    clock,
    date,
    due,
    events,
    loadingMail: loadingMail || nextAutoPage !== null,
    mail,
    mailFailed,
    now,
    other,
    refreshMail,
    reminders,
    replies,
    setDate: onSelectDate,
    start,
    threads,
    timeFormat,
    timeZone,
    today,
  };
};

export type AgendaDay = ReturnType<typeof useAgendaDay>;
