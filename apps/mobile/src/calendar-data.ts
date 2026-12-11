import { useQueries, useQuery } from "@tanstack/react-query";
import { createContext } from "react";

import type { MobileClient } from "./data";

type CalendarRpc = MobileClient["rpc"]["calendar"];
export type CalendarEvent = Awaited<ReturnType<CalendarRpc["event"]>>;
export type CalendarSummary = Awaited<
  ReturnType<CalendarRpc["calendars"]>
>["calendars"][number] & {
  accountLabel: string;
  preferred: boolean;
  silentGuestUpdates: boolean;
};
export type CalendarResponse = Parameters<
  CalendarRpc["respond"]
>[0]["response"];
export type CalendarTime = CalendarEvent["time"];

export const viewLabels = {
  agenda: "Agenda",
  day: "Day",
  month: "Month",
  three: "3 days",
  week: "Week",
} as const;
export type CalendarView = keyof typeof viewLabels;
export const viewOptions: CalendarView[] = [
  "day",
  "three",
  "week",
  "month",
  "agenda",
];
export type CalendarDay = {
  date: Date;
  key: string;
  events: CalendarEvent[];
};

const fullDay = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "long",
  weekday: "long",
});
export const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
export const dayOfMonth = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
});
export const calendarFormat = (weekStartsOn: number, hour12?: boolean) => ({
  clock: new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    hour12,
    minute: "2-digit",
  }),
  hours: new Intl.DateTimeFormat(undefined, { hour: "numeric", hour12 }),
  weekStartsOn,
});
export const CalendarFormat = createContext(calendarFormat(1));
const monthName = new Intl.DateTimeFormat(undefined, { month: "long" });
const monthDay = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "long",
});

export const calendarDateKey = (date: Date) =>
  [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");

export const dateAtMidnight = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

export const addDays = (date: Date, amount: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount);

export const weekStart = (date: Date, weekStartsOn: number) =>
  addDays(date, -((date.getDay() + 7 - weekStartsOn) % 7));

export const monthStart = (date: Date, offset = 0) =>
  new Date(date.getFullYear(), date.getMonth() + offset, 1);

export const calendarTimeZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export const eventKey = (event: CalendarEvent) =>
  JSON.stringify([event.connectionId, event.calendarId, event.eventId]);

export const eventRef = ({
  calendarId,
  connectionId,
  eventId,
}: CalendarEvent) => ({
  calendarId,
  connectionId,
  eventId,
});

export const calendarKey = ({
  calendarId,
  connectionId,
}: Pick<CalendarSummary, "calendarId" | "connectionId">) =>
  JSON.stringify([connectionId, calendarId]);

export const calendarQueryKey = (mailboxId: string) =>
  ["calendar", mailboxId] as const;

export const calendarEventQueryKey = (
  mailboxId: string,
  event: CalendarEvent
) => [...calendarQueryKey(mailboxId), "event", eventRef(event)] as const;

export const startOfEvent = (time: CalendarTime) =>
  time.kind === "all-day"
    ? new Date(`${time.startDate}T00:00:00`)
    : new Date(time.start);

export const calendarDateLabel = (
  view: CalendarView,
  selected: Date,
  dates: Date[]
) => {
  const first = dates[0] ?? selected;
  const last = dates.at(-1) ?? first;

  if (view === "day") {
    return fullDay.format(selected);
  }
  if (view === "month" || view === "agenda") {
    return selected.getFullYear() === new Date().getFullYear()
      ? monthName.format(selected)
      : selected.toLocaleDateString(undefined, {
          month: "long",
          year: "numeric",
        });
  }
  if (first.getFullYear() !== last.getFullYear()) {
    const year = new Intl.DateTimeFormat(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    return `${year.format(first)} to ${year.format(last)}`;
  }
  if (
    first.getMonth() === last.getMonth() &&
    fullDay.resolvedOptions().locale.startsWith("en")
  ) {
    return `${dayOfMonth.format(first)} to ${dayOfMonth.format(last)} ${monthName.format(last)}`;
  }
  return `${monthDay.format(first)} to ${monthDay.format(last)}`;
};
export const datesForView = (
  view: CalendarView,
  selected: Date,
  weekStartsOn: number
) => {
  let first = selected;
  let length = 1;
  if (view === "three") {
    length = 3;
  }
  if (view === "week") {
    first = weekStart(selected, weekStartsOn);
    length = 7;
  }
  if (view === "month") {
    first = weekStart(monthStart(selected), weekStartsOn);
    length = 42;
  }
  if (view === "agenda") {
    first = monthStart(selected);
    length = addDays(monthStart(selected, 1), -1).getDate();
  }
  return Array.from({ length }, (_, index) => addDays(first, index));
};

export const dayWithEvents = (
  date: Date,
  events: CalendarEvent[]
): CalendarDay => {
  const key = calendarDateKey(date);
  const end = addDays(date, 1);
  return {
    date,
    events: events.filter(({ time }) =>
      time.kind === "all-day"
        ? time.startDate <= key && time.endDate > key
        : Date.parse(time.start) < end.getTime() &&
          Date.parse(time.end) > date.getTime()
    ),
    key,
  };
};

export const eventTimeLabel = (
  event: CalendarEvent,
  clockTime: Intl.DateTimeFormat
) => {
  if (event.time.kind === "all-day") {
    return event.time.startDate ===
      calendarDateKey(addDays(new Date(`${event.time.endDate}T00:00:00`), -1))
      ? "All day"
      : `${monthDay.format(startOfEvent(event.time))} to ${monthDay.format(addDays(new Date(`${event.time.endDate}T00:00:00`), -1))}`;
  }
  const start = new Date(event.time.start);
  const end = new Date(event.time.end);
  return calendarDateKey(start) === calendarDateKey(end)
    ? `${clockTime.format(start)} to ${clockTime.format(end)}`
    : `${monthDay.format(start)}, ${clockTime.format(start)} to ${monthDay.format(end)}, ${clockTime.format(end)}`;
};

export const eventDayLabel = (
  event: CalendarEvent,
  clockTime: Intl.DateTimeFormat
) =>
  `${fullDay.format(startOfEvent(event.time))}, ${eventTimeLabel(event, clockTime)}`;

export const useCalendarData = ({
  client,
  mailboxId,
  start,
  end,
  timeZone,
  search,
  visibility,
}: {
  client: MobileClient;
  mailboxId: string;
  start: string;
  end: string;
  timeZone: string;
  search: string;
  visibility: ReadonlyMap<string, boolean>;
}) => {
  const key = calendarQueryKey(mailboxId);
  const accounts = useQuery({
    queryFn: async ({ signal }) =>
      await client.rpc.calendar.accounts(undefined, { signal }),
    queryKey: [...key, "accounts"],
    staleTime: 300_000,
  });
  const eligible = accounts.data?.accounts ?? [];
  const connected = eligible.filter(
    (account) => account.status === "connected"
  );
  const calendars = useQueries({
    queries: connected.map((account) => ({
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        await client.rpc.calendar.calendars(
          { connectionId: account.id },
          { signal }
        ),
      queryKey: [...key, "calendars", account.id],
      staleTime: 300_000,
    })),
  });
  const byCalendar = new Map<string, CalendarSummary>();
  for (const [index, query] of calendars.entries()) {
    const account = connected.at(index);
    if (!account) {
      continue;
    }
    const accountLabel = account.email ?? account.name;
    for (const calendar of query.data?.calendars ?? []) {
      const shared = calendar.access === "read" && !calendar.primary;
      const groupKey = shared
        ? `shared:${calendar.calendarId}`
        : calendarKey(calendar);
      const existing = byCalendar.get(groupKey);
      if (
        existing &&
        existing.connectionId.localeCompare(calendar.connectionId) < 0
      ) {
        continue;
      }
      byCalendar.set(groupKey, {
        ...calendar,
        accountLabel,
        preferred: account.mailboxId === mailboxId,
        silentGuestUpdates: account.provider !== "microsoft_calendar",
      });
    }
  }
  const available = [...byCalendar.values()];
  const visible = available.filter(
    (calendar) => visibility.get(calendarKey(calendar)) ?? true
  );
  const eventQueries = useQueries({
    queries: visible.map(({ calendarId, connectionId }) => ({
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        await client.rpc.calendar.events(
          {
            calendarId,
            connectionId,
            end,
            query: search || undefined,
            start,
            timeZone,
          },
          { signal }
        ),
      queryKey: [
        ...key,
        "events",
        { calendarId, connectionId, end, search, start, timeZone },
      ],
      staleTime: 60_000,
    })),
  });

  const events = eventQueries
    .flatMap(({ data }, index) =>
      (data?.events ?? []).flatMap((event) => {
        if (event.status === "cancelled") {
          return [];
        }
        return [{ ...event, color: event.color ?? visible[index]?.color }];
      })
    )
    .toSorted(
      (a, b) => startOfEvent(a.time).getTime() - startOfEvent(b.time).getTime()
    );

  return {
    accessIssue: eligible.find((account) => account.status !== "connected"),
    available,
    events,
    loading:
      accounts.isPending ||
      calendars.some((query) => query.isPending) ||
      eventQueries.some((query) => query.isPending),
    problem:
      accounts.isError ||
      calendars.some((query) => query.isError) ||
      eventQueries.some((query) => query.isError),
    retry: () => {
      for (const query of [accounts, ...calendars, ...eventQueries]) {
        if (query.isError) {
          void query.refetch();
        }
      }
    },
    visible,
  };
};
