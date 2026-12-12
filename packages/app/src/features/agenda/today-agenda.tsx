"use client";

import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Calendar03Icon,
  Video01Icon,
} from "@hugeicons/core-free-icons";
import type { CalendarEventRef } from "@quieter/calendar";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Text } from "@quieter/ui/text";
import type { CSSProperties } from "react";

import { addCalendarDays } from "../calendar/domain/calendar-event-form";
import { AgendaMail } from "./agenda-mail";
import type { AgendaMailActions } from "./agenda-mail";
import { AgendaReminders } from "./agenda-reminders";
import { AgendaTimeline } from "./agenda-timeline";
import { useAgendaDay } from "./use-agenda-day";
import type { AgendaDay, AgendaSource } from "./use-agenda-day";

type TodayAgendaProps = AgendaSource &
  AgendaMailActions & {
    onOpenCalendar: (date: string, event?: CalendarEventRef) => void;
  };

const AgendaSchedule = ({
  day,
  next,
  onOpenCalendar,
}: {
  day: AgendaDay;
  next?: AgendaDay["events"][number];
  onOpenCalendar: TodayAgendaProps["onOpenCalendar"];
}) => {
  const { calendar, clock, date, events } = day;
  return (
    <section>
      <div className="mb-1.5 flex min-h-8 items-center justify-between">
        <Text as="h2" size="lg" weight="medium">
          Schedule
        </Text>
        <IconButtonTooltip label="Open calendar">
          <Button
            aria-label="Open calendar"
            className="-mr-1.5"
            onClick={() => {
              onOpenCalendar(date);
            }}
            size="icon-sm"
            variant="ghost"
          >
            <Icon icon={Calendar03Icon} />
          </Button>
        </IconButtonTooltip>
      </div>
      {calendar.failures.length > 0 ? (
        <Button
          onClick={() => {
            void calendar.retryFailures();
          }}
          pending={calendar.retryingFailures}
          size="text"
          variant="ghost"
        >
          Couldn’t load the full schedule. Retry
        </Button>
      ) : null}
      {calendar.failures.length === 0 && events.length === 0 ? (
        <Text size="sm" tone="muted">
          {calendar.isLoading ? "Loading schedule…" : "No events scheduled."}
        </Text>
      ) : null}
      {events.map((item) => {
        const upcoming = next === item;
        const marker: CSSProperties & { "--event-color"?: string } = {
          "--event-color": item.color,
        };
        const guests = upcoming
          ? item.event.attendees
              .filter((guest) => !guest.self)
              .map((guest) => guest.name || guest.email)
          : [];
        return (
          <div className="-mx-3" key={item.id}>
            <Button
              fullWidth
              onClick={() => {
                onOpenCalendar(date, item.event);
              }}
              size="auto"
              variant="ghost"
            >
              <span
                className={cn("w-20 shrink-0 text-caption font-normal", {
                  "text-fg": !upcoming,
                  "text-primary": upcoming,
                })}
              >
                {item.allDay ? "All day" : clock.format(item.start)}
              </span>
              <span
                aria-hidden
                className={cn("w-0.75 shrink-0 rounded-full", {
                  "h-5 bg-(--event-color)": !upcoming && !!item.color,
                  "h-5 bg-border-strong": !upcoming && !item.color,
                  "h-9 bg-primary": upcoming,
                })}
                style={marker}
              />
              <span className="grid min-h-8 min-w-0 flex-1 content-center gap-0.5">
                <Text
                  as="span"
                  size={upcoming ? "body" : "sm"}
                  truncate
                  weight="normal"
                >
                  {item.title}
                </Text>
                {guests.length > 0 ? (
                  <Text
                    as="span"
                    size="caption"
                    tone="muted"
                    truncate
                    weight="normal"
                  >
                    {new Intl.ListFormat(undefined).format(guests)}
                  </Text>
                ) : null}
              </span>
              {upcoming ? (
                <Text as="span" size="caption" tone="muted" weight="normal">
                  {Math.round(item.endMinute - item.startMinute)} min
                </Text>
              ) : null}
            </Button>
          </div>
        );
      })}
    </section>
  );
};

export const TodayAgenda = ({
  onOpenCalendar,
  onOpenReplies,
  onOpenThread,
  onSelectInbox,
  ...source
}: TodayAgendaProps) => {
  const day = useAgendaDay(source);
  const { clock, date, events, now, setDate, start, timeZone, today } = day;
  const next =
    date === today
      ? events.find((item) => !item.allDay && item.start > now)
      : undefined;
  const meeting = next?.event.meetingUrl;
  const dateLabel = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "long",
    timeZone,
    weekday: "long",
  }).format(start);

  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div className="space-y-9 px-5 pt-8 pb-12 @3xl:pr-10 @3xl:pl-8">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <Text family="mono" size="caption" tone="muted">
              {clock.format(now)}
            </Text>
            <Text as="h1" size="metric" weight="medium">
              {dateLabel}
            </Text>
          </div>
          <div className="flex min-w-0 items-center gap-4">
            {next ? (
              <div className="hidden min-w-0 items-center gap-4 @2xl:flex">
                <div className="min-w-0 space-y-0.5 text-right">
                  <p className="font-mono text-caption text-primary">
                    Next, in {Math.ceil((next.start - now) / 60_000)} min
                  </p>
                  <Text size="sm" truncate>
                    {next.title}
                  </Text>
                </div>
                {meeting?.startsWith("https://") === true &&
                !next.event.meetingPending ? (
                  <Button
                    nativeButton={false}
                    render={
                      <a
                        aria-label="Join meeting"
                        href={meeting}
                        rel="noopener noreferrer"
                        target="_blank"
                      />
                    }
                    variant="secondary"
                  >
                    <Icon icon={Video01Icon} /> Join
                  </Button>
                ) : null}
                <span aria-hidden className="h-5 w-px bg-border" />
              </div>
            ) : null}
            {date === today ? null : (
              <Button
                onClick={() => {
                  setDate(null);
                }}
                size="sm"
                variant="secondary"
              >
                Today
              </Button>
            )}
            <div className="flex items-center">
              <IconButtonTooltip label="Previous day">
                <Button
                  aria-label="Previous day"
                  onClick={() => {
                    setDate(addCalendarDays(date, -1));
                  }}
                  size="icon"
                  variant="ghost"
                >
                  <Icon icon={ArrowLeft01Icon} />
                </Button>
              </IconButtonTooltip>
              <IconButtonTooltip label="Next day">
                <Button
                  aria-label="Next day"
                  onClick={() => {
                    setDate(addCalendarDays(date, 1));
                  }}
                  size="icon"
                  variant="ghost"
                >
                  <Icon icon={ArrowRight01Icon} />
                </Button>
              </IconButtonTooltip>
            </div>
          </div>
        </div>
        <AgendaTimeline
          day={day}
          onOpenEvent={(event) => {
            onOpenCalendar(date, event);
          }}
          onOpenThread={onOpenThread}
        />
        <div className="grid gap-8 @3xl:grid-cols-[minmax(0,1.52fr)_minmax(0,1fr)] @5xl:gap-16 @7xl:gap-22">
          <AgendaMail
            day={day}
            onOpenReplies={onOpenReplies}
            onOpenThread={onOpenThread}
            onSelectInbox={onSelectInbox}
          />
          <div className="min-w-0 space-y-7">
            <AgendaSchedule
              day={day}
              next={next}
              onOpenCalendar={onOpenCalendar}
            />
            <AgendaReminders
              day={day}
              demo={source.demo}
              mailboxId={source.mailboxId}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
