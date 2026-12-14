import {
  calendarDateSchema,
  calendarEventDraftSchema,
  calendarEventTimeSchema,
} from "@quieter/calendar";
import type {
  CalendarEvent,
  CalendarEventDraft,
  CalendarEventPatch,
  CalendarEventTime,
  CalendarRef,
} from "@quieter/calendar";
import {
  calendarWallTimeToInstant,
  getZonedDateTimeFields,
  moveCalendarEventTime,
} from "@quieter/calendar/time";
import { z } from "zod";

import { parseAdvancedRecurrence } from "./calendar-recurrence";

export type CalendarEditor =
  | {
      kind: "create";
      ref: CalendarRef;
      time: CalendarEventTime;
      operationId: string;
    }
  | { kind: "edit"; event: CalendarEvent; scope: "occurrence" | "series" };

export type CalendarEventForm = {
  addMeeting: boolean;
  allDay: boolean;
  attendees: string;
  availability: CalendarEventDraft["availability"];
  calendarKey: string;
  color: string | null;
  description: string;
  endDate: string;
  endTime: string;
  location: string;
  optionalGuestEmails: string[];
  recurrence: string[];
  reminderKind: "default" | "none" | "custom";
  reminderItems: {
    id: string;
    method: "notification" | "email";
    minutesBefore: string;
  }[];
  startDate: string;
  startTime: string;
  timeZone: string;
  title: string;
  visibility: CalendarEventDraft["visibility"];
};

export const addCalendarDays = (date: string, count: number) => {
  const value = new Date(`${date}T12:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
};

export const getCalendarRefKey = (ref: CalendarRef) =>
  JSON.stringify([ref.connectionId, ref.calendarId]);

export const getCalendarEventKey = (
  event: Pick<CalendarEvent, "connectionId" | "calendarId" | "eventId">
) => JSON.stringify([event.connectionId, event.calendarId, event.eventId]);

export const createCalendarEventForm = (
  editor: CalendarEditor,
  timeZone: string
): CalendarEventForm => {
  const event = editor.kind === "edit" ? editor.event : undefined;
  const time = editor.kind === "edit" ? editor.event.time : editor.time;
  const zone = time.timeZone ?? timeZone;
  const start =
    time.kind === "timed"
      ? getZonedDateTimeFields({ instant: time.start, timeZone: zone })
      : { date: time.startDate, time: "09:00" };
  const end =
    time.kind === "timed"
      ? getZonedDateTimeFields({ instant: time.end, timeZone: zone })
      : { date: addCalendarDays(time.endDate, -1), time: "10:00" };
  const reminders =
    event?.reminders.kind === "custom" ? event.reminders.items : [];
  let reminderKind: CalendarEventForm["reminderKind"] = "default";
  if (event?.reminders.kind === "custom") {
    reminderKind = reminders.length > 0 ? "custom" : "none";
  }
  return {
    addMeeting: Boolean(event?.meetingUrl || event?.meetingPending),
    allDay: time.kind === "all-day",
    attendees: event?.attendees.map((guest) => guest.email).join(", ") ?? "",
    availability: event?.availability ?? "busy",
    calendarKey: getCalendarRefKey(
      editor.kind === "edit" ? editor.event : editor.ref
    ),
    color: event?.colorOverride ?? null,
    description: event?.description ?? "",
    endDate: end.date,
    endTime: end.time.slice(0, 5),
    location: event?.location ?? "",
    optionalGuestEmails:
      event?.attendees
        .filter((guest) => guest.optional)
        .map((guest) => guest.email) ?? [],
    recurrence: event?.recurrence ?? [],
    reminderItems:
      reminders.length > 0
        ? reminders.map((reminder, index) => ({
            id: `reminder-${index}`,
            method: reminder.method,
            minutesBefore: String(reminder.minutesBefore),
          }))
        : [{ id: "reminder-0", method: "notification", minutesBefore: "30" }],
    reminderKind,
    startDate: start.date,
    startTime: start.time.slice(0, 5),
    timeZone: zone,
    title: event?.title ?? "",
    visibility: event?.visibility ?? "default",
  };
};

export const getCalendarEventFormTimeSeed = (
  form: CalendarEventForm,
  initialTime: CalendarEventTime | undefined
) => {
  if (
    form.allDay ||
    initialTime?.kind !== "timed" ||
    initialTime.timeZone !== form.timeZone
  ) {
    return null;
  }
  const start = getZonedDateTimeFields({
    instant: initialTime.start,
    timeZone: form.timeZone,
  });
  const end = getZonedDateTimeFields({
    instant: initialTime.end,
    timeZone: form.timeZone,
  });
  return {
    end:
      end.date === form.endDate && end.time === form.endTime
        ? initialTime.end
        : undefined,
    start:
      start.date === form.startDate && start.time === form.startTime
        ? initialTime.start
        : undefined,
  };
};

export const parseCalendarEventFormTime = (
  form: CalendarEventForm,
  initialTime?: CalendarEventTime
): CalendarEventTime => {
  calendarDateSchema.parse(form.startDate);
  calendarDateSchema.parse(form.endDate);
  const seed = getCalendarEventFormTimeSeed(form, initialTime);
  const time: CalendarEventTime = form.allDay
    ? {
        endDate: addCalendarDays(form.endDate, 1),
        kind: "all-day",
        startDate: form.startDate,
        timeZone: initialTime?.timeZone,
      }
    : {
        end:
          seed?.end ??
          calendarWallTimeToInstant({
            date: form.endDate,
            time: form.endTime,
            timeZone: form.timeZone,
          }),
        kind: "timed",
        start:
          seed?.start ??
          calendarWallTimeToInstant({
            date: form.startDate,
            time: form.startTime,
            timeZone: form.timeZone,
          }),
        timeZone: form.timeZone,
      };
  return calendarEventTimeSchema.parse(time);
};

export type CalendarEventTimeChange = Partial<
  Pick<
    CalendarEventForm,
    "startDate" | "startTime" | "endDate" | "endTime" | "allDay" | "timeZone"
  >
>;

export const changeCalendarEventTime = (
  form: CalendarEventForm,
  changes: CalendarEventTimeChange,
  initialTime?: CalendarEventTime
) => {
  const next = { ...form, ...changes };
  if (next.startDate === form.startDate && next.startTime === form.startTime) {
    return next;
  }
  try {
    const [hour = 0, minute = 0] = next.startTime.split(":").map(Number);
    const moved = moveCalendarEventTime({
      date: next.startDate,
      minute: hour * 60 + minute,
      time: parseCalendarEventFormTime(form, initialTime),
      timeZone: next.timeZone,
    });
    if (moved.kind === "all-day") {
      return { ...next, endDate: addCalendarDays(moved.endDate, -1) };
    }
    const end = getZonedDateTimeFields({
      instant: moved.end,
      timeZone: next.timeZone,
    });
    return { ...next, endDate: end.date, endTime: end.time };
  } catch (error) {
    if (error instanceof RangeError || error instanceof z.ZodError) {
      return next;
    }
    throw error;
  }
};

export const calendarTimesEqual = (
  left: CalendarEventTime,
  right: CalendarEventTime
) =>
  left.kind === "all-day" && right.kind === "all-day"
    ? left.startDate === right.startDate && left.endDate === right.endDate
    : left.kind === "timed" &&
      right.kind === "timed" &&
      Date.parse(left.start) === Date.parse(right.start) &&
      Date.parse(left.end) === Date.parse(right.end) &&
      left.timeZone === right.timeZone;

export const parseCalendarEventForm = (
  form: CalendarEventForm,
  original?: CalendarEvent,
  {
    fixedTime,
    initialTime = original?.time,
  }: {
    fixedTime?: Extract<CalendarEventTime, { kind: "timed" }>;
    initialTime?: CalendarEventTime;
  } = {}
): CalendarEventDraft => {
  const time = fixedTime ?? parseCalendarEventFormTime(form, initialTime);
  if (
    form.recurrence.length > 0 &&
    (!original ||
      JSON.stringify(form.recurrence) !== JSON.stringify(original.recurrence) ||
      !calendarTimesEqual(time, original.time))
  ) {
    parseAdvancedRecurrence(form.recurrence.join("\n"), {
      allDay: form.allDay,
      startDate: form.startDate,
      timeZone: form.timeZone,
    });
  }
  const guests = form.attendees
    .split(/[,;\n]/u)
    .map((email) => email.trim())
    .filter(Boolean);
  const optionalEmails = new Set(
    form.optionalGuestEmails.map((email) => email.toLowerCase())
  );
  const seenEmails = new Set<string>();
  const attendees = guests.flatMap((email) => {
    const normalizedEmail = email.toLowerCase();
    if (seenEmails.has(normalizedEmail)) {
      return [];
    }
    seenEmails.add(normalizedEmail);
    const guest = original?.attendees.find(
      (attendee) => attendee.email.toLowerCase() === normalizedEmail
    );
    return [
      {
        email: guest?.email ?? email,
        name: guest?.name,
        optional: optionalEmails.has(normalizedEmail),
      },
    ];
  });
  let reminders: CalendarEventDraft["reminders"] = { kind: "default" };
  if (form.reminderKind === "none") {
    reminders = { items: [], kind: "custom" };
  } else if (form.reminderKind === "custom") {
    reminders = {
      items: form.reminderItems.map((reminder) => ({
        method: reminder.method,
        minutesBefore:
          reminder.minutesBefore.trim() === ""
            ? Number.NaN
            : Number(reminder.minutesBefore),
      })),
      kind: "custom",
    };
  }
  return calendarEventDraftSchema.parse({
    addMeeting: form.addMeeting,
    attendees,
    availability: form.availability,
    color: form.color,
    description: form.description,
    location: form.location,
    recurrence: form.recurrence,
    reminders,
    time,
    title: form.title,
    visibility: form.visibility,
  });
};

export const createCalendarEventChanges = ({
  draft,
  original,
}: {
  draft: CalendarEventDraft;
  original: CalendarEvent;
}): CalendarEventPatch | undefined => {
  const changes: CalendarEventPatch = {};
  if (draft.title !== original.title) {
    changes.title = draft.title;
  }
  if (
    draft.color !== undefined &&
    draft.color !== (original.colorOverride ?? null)
  ) {
    changes.color = draft.color;
  }
  if (draft.description !== original.description) {
    changes.description = draft.description;
  }
  if (draft.location !== original.location) {
    changes.location = draft.location;
  }
  if (draft.availability !== original.availability) {
    changes.availability = draft.availability;
  }
  if (draft.visibility !== original.visibility) {
    changes.visibility = draft.visibility;
  }
  if (
    draft.addMeeting !== Boolean(original.meetingUrl || original.meetingPending)
  ) {
    changes.addMeeting = draft.addMeeting;
  }
  if (!calendarTimesEqual(draft.time, original.time)) {
    changes.time = draft.time;
  }
  if (
    JSON.stringify(draft.recurrence) !== JSON.stringify(original.recurrence)
  ) {
    changes.recurrence = draft.recurrence;
  }
  if (JSON.stringify(draft.reminders) !== JSON.stringify(original.reminders)) {
    changes.reminders = draft.reminders;
  }
  const originalGuests = original.attendees.map(
    ({ email, name, optional }) => ({ email, name, optional })
  );
  if (JSON.stringify(draft.attendees) !== JSON.stringify(originalGuests)) {
    changes.attendees = draft.attendees;
  }
  return Object.keys(changes).length > 0 ? changes : undefined;
};

export const getCalendarTimeZoneOptions = (selected: string) =>
  [...new Set([selected, "UTC", ...Intl.supportedValuesOf("timeZone")])]
    .toSorted()
    .map((zone) => ({
      label: zone.replaceAll("_", " "),
      value: zone,
    }));
