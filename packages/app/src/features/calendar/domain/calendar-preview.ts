import type {
  CalendarAccount,
  CalendarEvent,
  CalendarEventTime,
  CalendarSummary,
} from "@quieter/calendar";
import { getCalendarRecurrencePreview } from "@quieter/calendar/recurrence";
import {
  calendarWallTimeToInstant,
  getCalendarDates,
  getZonedDateTimeFields,
} from "@quieter/calendar/time";

import {
  addCalendarDays,
  calendarTimesEqual,
  getCalendarEventKey,
} from "./calendar-event-form";

export const expandCalendarPreviewEvents = (
  events: CalendarEvent[],
  dates: string[],
  timeZone: string
): CalendarEvent[] => {
  const exceptions = new Set(
    events.filter((event) => event.recurringEventId).map(getCalendarEventKey)
  );
  return events.flatMap((event): CalendarEvent[] => {
    if (event.status === "cancelled") {
      return [];
    }
    if (!event.recurrence.length || event.recurringEventId) {
      return [event];
    }
    const { issue, times } = getCalendarRecurrencePreview({
      dates,
      recurrence: event.recurrence,
      time: event.time,
      timeZone,
    });
    if (issue) {
      return [event];
    }
    return times.flatMap((time) => {
      const start = time.kind === "all-day" ? time.startDate : time.start;
      const occurrence = {
        ...event,
        eventId: `${event.eventId}:${start}`,
        recurrence: [],
        recurringEventId: event.eventId,
        time,
      };
      return exceptions.has(getCalendarEventKey(occurrence))
        ? []
        : [occurrence];
    });
  });
};

const occurrenceDate = (time: CalendarEventTime) =>
  time.kind === "all-day"
    ? time.startDate
    : getZonedDateTimeFields({ instant: time.start, timeZone: time.timeZone })
        .date;

export const updatePreviewExceptions = (
  exceptions: CalendarEvent[],
  previous: CalendarEvent,
  series: CalendarEvent
) => {
  const updated: CalendarEvent[] = [];
  let detached = false;
  const previousDate = occurrenceDate(previous.time);
  const shift =
    (Date.parse(occurrenceDate(series.time)) - Date.parse(previousDate)) /
    86_400_000;
  // An exception's own time may have moved. Its id still identifies the original slot.
  const dates = exceptions.map(({ eventId }) => {
    const start = eventId.slice(previous.eventId.length + 1);
    return previous.time.kind === "all-day"
      ? start
      : getZonedDateTimeFields({
          instant: start,
          timeZone: previous.time.timeZone,
        }).date;
  });
  const originals = new Map(
    expandCalendarPreviewEvents(
      [previous],
      dates,
      previous.time.timeZone ?? "UTC"
    ).map((event) => [event.eventId, event])
  );
  const slots = new Map(
    expandCalendarPreviewEvents(
      [series],
      dates.map((date) => addCalendarDays(date, shift)),
      series.time.timeZone ?? "UTC"
    )
      .filter((event) => event.recurringEventId === series.eventId)
      .map((event) => [occurrenceDate(event.time), event])
  );
  for (const exception of exceptions) {
    const original = originals.get(exception.eventId);
    const slot =
      original &&
      slots.get(addCalendarDays(occurrenceDate(original.time), shift));
    if (!original || !slot) {
      if (exception.status !== "cancelled") {
        detached = true;
        updated.push({
          ...exception,
          eventId: `preview-${crypto.randomUUID()}`,
          recurringEventId: undefined,
        });
      }
      continue;
    }
    const overrides = Object.fromEntries(
      (
        [
          "attendees",
          "availability",
          "color",
          "colorOverride",
          "description",
          "location",
          "reminders",
          "title",
          "visibility",
        ] as const
      )
        .filter(
          (key) =>
            JSON.stringify(exception[key]) !== JSON.stringify(original[key])
        )
        .map((key) => [key, exception[key]])
    );
    updated.push({
      ...slot,
      ...overrides,
      status: exception.status,
      time: calendarTimesEqual(exception.time, original.time)
        ? slot.time
        : exception.time,
    });
  }
  return { detached, updated };
};

export const calendarPreviewEventColors = [
  "#7986cb",
  "#33b679",
  "#f6bf26",
  "#d50000",
  "#8e24aa",
];

export const calendarPreviewAccounts: CalendarAccount[] = [
  {
    email: "alex@example.com",
    id: "preview-calendar-account",
    mailboxId: "preview-mailbox",
    name: "Alex Morgan",
    status: "connected",
  },
];

export const calendarPreviewCalendars: CalendarSummary[] = [
  {
    access: "owner",
    calendarId: "preview-work",
    color: "#7986cb",
    connectionId: "preview-calendar-account",
    name: "Work",
    primary: true,
    selected: true,
    supportsMeetings: true,
    timeZone: "Europe/Berlin",
  },
  {
    access: "owner",
    calendarId: "preview-personal",
    color: "#33b679",
    connectionId: "preview-calendar-account",
    name: "Personal",
    primary: false,
    selected: true,
    supportsMeetings: false,
    timeZone: "Europe/Berlin",
  },
];

export const createCalendarPreviewEvents = ({
  date,
  timeZone,
}: {
  date: string;
  timeZone: string;
}): CalendarEvent[] => {
  const dates = getCalendarDates({ date, view: "week" });
  const monday = dates[0] ?? date;
  const definitions = [
    {
      day: 0,
      duration: 60,
      hour: 9,
      location: "Focus time",
      personal: false,
      title: "A quiet start",
    },
    {
      day: 0,
      duration: 45,
      hour: 11,
      location: "Studio",
      personal: false,
      title: "Weekly planning",
    },
    {
      day: 1,
      duration: 90,
      hour: 10,
      location: "Meeting room 2",
      personal: false,
      title: "Design review",
    },
    {
      day: 1,
      duration: 60,
      hour: 15,
      location: "Riverside",
      personal: true,
      title: "A walk outside",
    },
    {
      day: 2,
      duration: 120,
      hour: 9,
      location: "Focus time",
      personal: false,
      title: "Time to make things",
    },
    {
      day: 2,
      duration: 45,
      hour: 13,
      location: "Studio",
      personal: false,
      title: "Catch up with Maya",
    },
    {
      day: 3,
      duration: 60,
      hour: 10,
      location: "Meeting room 1",
      personal: false,
      title: "Product conversations",
    },
    {
      day: 3,
      duration: 90,
      hour: 14,
      location: "Library",
      personal: true,
      title: "Read, think, explore",
    },
    {
      day: 4,
      duration: 60,
      hour: 10,
      location: "Studio",
      personal: false,
      title: "Team catch up",
    },
    {
      day: 4,
      duration: 60,
      hour: 13,
      location: "The corner café",
      personal: true,
      title: "Lunch with Sam",
    },
  ];
  const events: CalendarEvent[] = definitions.map((definition, index) => {
    const eventDate = addCalendarDays(monday, definition.day);
    const start = calendarWallTimeToInstant({
      date: eventDate,
      time: `${String(definition.hour).padStart(2, "0")}:00`,
      timeZone,
    });
    return {
      attendees: definition.personal
        ? []
        : [
            {
              email: "alex@example.com",
              name: "Alex",
              optional: false,
              organizer: true,
              response: "accepted",
              self: true,
            },
          ],
      availability: "busy",
      calendarId: definition.personal ? "preview-personal" : "preview-work",
      connectionId: "preview-calendar-account",
      description: definition.personal
        ? "Make a little room for yourself."
        : "Space to discuss what matters and decide what comes next.",
      eventId: `preview-event-${index}`,
      location: definition.location,
      meetingPending: false,
      organizer: { email: "alex@example.com", name: "Alex", self: true },
      permissions: { delete: true, edit: true, respond: false },
      recurrence: [],
      reminders: { kind: "default" },
      status: "confirmed",
      time: {
        end: new Date(
          Date.parse(start) + definition.duration * 60_000
        ).toISOString(),
        kind: "timed",
        start,
        timeZone,
      },
      title: definition.title,
      version: `preview-${index}`,
      visibility: "default",
    };
  });
  const firstEvent = events.at(0);
  if (firstEvent) {
    events.push({
      ...firstEvent,
      calendarId: "preview-personal",
      description: "A sample all-day event. You can edit or move it.",
      eventId: "preview-all-day",
      location: "",
      time: {
        endDate: addCalendarDays(monday, 3),
        kind: "all-day",
        startDate: addCalendarDays(monday, 2),
      },
      title: "A day worth celebrating",
      version: "preview-all-day",
    });
  }
  return events;
};
