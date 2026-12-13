import type { CalendarEventRef } from "@quieter/calendar";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import type { CSSProperties } from "react";

import {
  getSenderInitials,
  MailSenderAvatar,
} from "../../components/mail-sender-avatar";
import type { AgendaMailActions } from "./agenda-mail";
import type { AgendaDay } from "./use-agenda-day";

type TimelineStyle = CSSProperties & {
  "--agenda-left": string;
  "--agenda-end"?: string;
  "--event-fill"?: string;
};

type AgendaEvent = AgendaDay["events"][number];
type AgendaThread = AgendaDay["threads"][number]["thread"];

export const AgendaTimeline = ({
  day,
  onOpenEvent,
  onOpenThread,
}: {
  day: AgendaDay;
  onOpenEvent: (event: CalendarEventRef) => void;
  onOpenThread: AgendaMailActions["onOpenThread"];
}) => {
  const {
    axis,
    clock,
    date,
    events,
    now,
    start,
    threads,
    timeFormat,
    timeZone,
    today,
  } = day;
  const hour = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    hour12: timeFormat === "12h",
    timeZone,
  });
  const workdayStart =
    axis.hourMarks.find((minute) => axis.clockTimeAt(minute).minute === 480) ??
    480;
  const nowMinute = (now - start) / 60_000;
  const span = 10 * 60;
  const currentHour = Math.floor(nowMinute / 60) * 60;
  const first =
    date === today
      ? Math.min(
          axis.length - span,
          currentHour,
          Math.max(workdayStart, currentHour + 60 - span)
        )
      : workdayStart;
  const last = first + span;
  const position = (minute: number) => {
    const clipped = Math.min(last, Math.max(first, minute));
    return `${((clipped - first) * 100) / (last - first)}%`;
  };
  const tracks: AgendaEvent[][] = [];
  for (const event of events) {
    if (event.allDay || event.startMinute >= last || event.endMinute <= first) {
      continue;
    }
    const available = tracks.find(
      (track) => (track.at(-1)?.endMinute ?? 0) <= event.startMinute
    );
    if (available) {
      available.push(event);
    } else {
      tracks.push([event]);
    }
  }

  // Markers 30 minutes apart stay clear of each other at the narrowest timeline width.
  const groups: {
    items: { minute: number; thread: AgendaThread; timestamp: number }[];
    minute: number;
  }[] = [];
  for (const item of threads
    .map(({ thread, timestamp }) => ({
      minute: (timestamp - start) / 60_000,
      thread,
      timestamp,
    }))
    .filter(({ minute }) => minute >= first && minute <= last)
    .toSorted((left, right) => right.minute - left.minute)) {
    const group = groups.at(-1);
    if (group && group.minute - item.minute < 30) {
      group.items.push(item);
    } else {
      groups.push({ items: [item], minute: item.minute });
    }
  }

  const linked = day.due.find(({ target, dueAt }) => {
    const minute = (Date.parse(dueAt) - start) / 60_000;
    return (
      target.kind === "thread" &&
      minute < last &&
      groups.some(({ items }) =>
        items.some(
          ({ thread, minute: sent }) =>
            thread.threadId === target.threadId &&
            thread.anchorMessage.id === target.anchorMessageId &&
            minute - sent > 90
        )
      )
    );
  });
  const target = linked?.target;
  const origin =
    target?.kind === "thread"
      ? groups.find(({ items }) =>
          items.some(({ thread }) => thread.threadId === target.threadId)
        )
      : undefined;

  const reminderStyle: TimelineStyle | undefined =
    linked && origin
      ? {
          "--agenda-end": position((Date.parse(linked.dueAt) - start) / 60_000),
          "--agenda-left": position(origin.minute),
        }
      : undefined;
  const nowStyle: TimelineStyle = { "--agenda-left": position(nowMinute) };

  // This graphic uses the same elapsed-minute axis as the calendar, including clock changes.
  return (
    <div className="hidden grid-cols-[6rem_1fr] pt-6 @3xl:grid">
      <div className="space-y-10 pt-5 text-micro text-muted-fg">
        <p>Mail</p>
        <p>Calendar</p>
      </div>
      <div className="relative mr-2 pb-6">
        {Array.from({ length: 11 }, (_, index) => first + index * 60).map(
          (minute) => {
            const tick: TimelineStyle = { "--agenda-left": position(minute) };
            const label = hour.formatToParts(start + minute * 60_000);
            const showPeriod =
              minute === first ||
              minute === last ||
              axis.clockTimeAt(minute).minute === 720;
            return (
              <div
                className="absolute inset-y-0 left-(--agenda-left) w-px bg-border"
                key={minute}
                style={tick}
              >
                <span className="absolute bottom-full left-1/2 mb-2 -translate-x-1/2 font-mono text-caption whitespace-nowrap text-muted-fg">
                  {label
                    .filter((part) => showPeriod || part.type === "hour")
                    .map((part) => part.value)
                    .join("")}
                </span>
              </div>
            );
          }
        )}
        <div className="relative h-17">
          {linked && origin ? (
            <div
              className="absolute top-7 right-[calc(100%-var(--agenda-end))] left-(--agenda-left) flex items-center justify-end border-b border-dashed border-q-cyan-fg"
              style={reminderStyle}
            >
              <span className="max-w-3/4 truncate bg-panel px-2 text-caption text-q-cyan-fg">
                {linked.title}
              </span>
              <span className="size-2 shrink-0 rounded-full bg-q-cyan-fg" />
            </div>
          ) : null}
          {groups.map(({ items, minute }) => {
            const [latest] = items;
            const avatar: TimelineStyle = { "--agenda-left": position(minute) };
            const sender = latest.thread.participants[0].label;
            const { anchorMessage } = latest.thread;
            const face = (
              <MailSenderAvatar
                avatarUrlDark={anchorMessage.senderAvatarUrls?.dark}
                avatarUrlLight={anchorMessage.senderAvatarUrls?.light}
                fallbackLabel={getSenderInitials(sender)}
                size="xs"
              />
            );
            if (items.length === 1) {
              const label = `${sender}, ${latest.thread.subject}`;
              return (
                <div
                  className="absolute top-4 left-(--agenda-left) -translate-x-1/2"
                  key={latest.thread.threadId}
                  style={avatar}
                >
                  <IconButtonTooltip label={label}>
                    <Button
                      aria-label={label}
                      onClick={() => {
                        void onOpenThread(latest.thread);
                      }}
                      size="icon-sm"
                      variant="ghost"
                    >
                      {face}
                    </Button>
                  </IconButtonTooltip>
                </div>
              );
            }
            const label =
              items.length > 3
                ? `${items.length} conversations near ${clock.format(latest.timestamp)}`
                : `${items.length} conversations from ${new Intl.ListFormat(
                    undefined
                  ).format(
                    new Set(
                      items.map(({ thread }) => thread.participants[0].label)
                    )
                  )}`;
            return (
              <div
                className="absolute top-4 left-(--agenda-left) -translate-x-1/2"
                key={latest.thread.threadId}
                style={avatar}
              >
                <DropdownMenu>
                  <IconButtonTooltip label={label}>
                    <DropdownMenuTrigger
                      aria-label={label}
                      render={<Button size="icon-sm" variant="ghost" />}
                    >
                      {face}
                      <span className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-muted px-0.5 text-micro/none text-fg tabular-nums ring-2 ring-panel">
                        {items.length}
                      </span>
                    </DropdownMenuTrigger>
                  </IconButtonTooltip>
                  <DropdownMenuContent className="max-w-80">
                    {items.map(({ thread, timestamp }) => {
                      const name = thread.participants[0].label;
                      return (
                        <DropdownMenuItem
                          key={thread.threadId}
                          onSelect={() => {
                            void onOpenThread(thread);
                          }}
                        >
                          <MailSenderAvatar
                            avatarUrlDark={
                              thread.anchorMessage.senderAvatarUrls?.dark
                            }
                            avatarUrlLight={
                              thread.anchorMessage.senderAvatarUrls?.light
                            }
                            fallbackLabel={getSenderInitials(name)}
                            size="xs"
                          />
                          <span className="grid min-w-0 flex-1">
                            <span className="truncate">{name}</span>
                            <span className="truncate text-caption text-muted-fg">
                              {thread.subject}
                            </span>
                          </span>
                          <span className="shrink-0 text-caption text-muted-fg tabular-nums">
                            {clock.format(timestamp)}
                          </span>
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            );
          })}
        </div>
        <div className="min-h-10 space-y-1">
          {tracks.map((track) => (
            <div className="relative h-10" key={track[0].id}>
              {track.map((item) => {
                const eventStyle: TimelineStyle = {
                  "--agenda-end": position(item.endMinute),
                  "--agenda-left": position(item.startMinute),
                  "--event-fill": item.color ? `${item.color}24` : undefined,
                };
                return (
                  <div
                    className={cn(
                      "absolute inset-y-0 right-[calc(100%-var(--agenda-end))] left-(--agenda-left) mr-1 rounded-sm",
                      {
                        "bg-(--event-fill)": !!item.color,
                        "bg-muted": !item.color,
                      }
                    )}
                    key={item.id}
                    style={eventStyle}
                  >
                    <Button
                      aria-label={`${clock.format(item.start)}, ${item.title}`}
                      className="absolute inset-0 w-full"
                      onClick={() => {
                        onOpenEvent(item.event);
                      }}
                      size="graphic"
                      variant="ghost"
                    >
                      <span className="truncate px-1 text-micro text-fg">
                        {item.title}
                      </span>
                    </Button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {date === today && nowMinute >= first && nowMinute <= last ? (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-(--agenda-left) w-px bg-primary"
            style={nowStyle}
          >
            <span className="absolute size-2 -translate-1/2 rounded-full bg-primary" />
          </span>
        ) : null}
      </div>
    </div>
  );
};
