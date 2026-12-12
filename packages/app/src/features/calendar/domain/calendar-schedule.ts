import type {
  CalendarEvent,
  CalendarEventTime,
  CalendarSummary,
} from "@quieter/calendar";
import { getCalendarRecurrencePreview } from "@quieter/calendar/recurrence";
import { createCalendarEventTimeSplitter } from "@quieter/calendar/time";
import type { CalendarDayTimeAxis } from "@quieter/calendar/time";
import type { ScheduleItem } from "@quieter/ui/schedule";

import {
  getCalendarEventKey,
  getCalendarRefKey,
  parseCalendarEventFormTime,
} from "./calendar-event-form";
import type { CalendarEventForm } from "./calendar-event-form";

export const matchesCalendarEvent = (event: CalendarEvent, query: string) => {
  const text = `${event.title} ${event.location ?? ""} ${event.description ?? ""}`;
  return text.toLocaleLowerCase().includes(query.toLocaleLowerCase());
};

export const getCalendarSchedule = ({
  axes,
  calendars,
  dates,
  draft,
  events,
  timeZone,
}: {
  axes: ReadonlyMap<string, CalendarDayTimeAxis>;
  calendars: CalendarSummary[];
  dates: string[];
  draft?: { form: CalendarEventForm; id: string; time: CalendarEventTime };
  events: CalendarEvent[];
  timeZone: string;
}): { items: ScheduleItem[]; previewIssue?: string } => {
  let previewIssue: string | undefined;
  const records: (Pick<
    ScheduleItem,
    | "color"
    | "detail"
    | "id"
    | "occurrenceId"
    | "preview"
    | "readOnly"
    | "title"
    | "tone"
  > & { time: CalendarEventTime })[] = events.map((event) => {
    const calendar = calendars.find(
      (candidate) =>
        candidate.connectionId === event.connectionId &&
        candidate.calendarId === event.calendarId
    );
    return {
      color: event.colorOverride ?? calendar?.color ?? event.color,
      detail: event.location,
      id: getCalendarEventKey(event),
      readOnly: !event.permissions.edit,
      time: event.time,
      title: event.title || "Untitled event",
      tone: event.status === "tentative" ? "warning" : "blue",
    };
  });
  if (draft) {
    let time: CalendarEventTime | undefined;
    try {
      time = parseCalendarEventFormTime(
        draft.form,
        draft.form.allDay ? undefined : draft.time
      );
    } catch {
      time = undefined;
    }
    if (time) {
      const calendar = calendars.find(
        (candidate) => getCalendarRefKey(candidate) === draft.form.calendarKey
      );
      const preview = getCalendarRecurrencePreview({
        dates,
        recurrence: draft.form.recurrence,
        time,
        timeZone,
      });
      previewIssue = preview.issue;
      for (const occurrence of preview.times) {
        records.push({
          color: draft.form.color ?? calendar?.color,
          detail: draft.form.location,
          id: draft.id,
          occurrenceId: `${draft.id}:${occurrence.kind === "all-day" ? occurrence.startDate : occurrence.start}`,
          preview: true,
          time: occurrence,
          title: draft.form.title.trim() || "Untitled event",
          tone: "blue",
        });
      }
    }
  }
  const splitTime = createCalendarEventTimeSplitter(axes);
  const items = records.flatMap(({ time, ...record }) =>
    splitTime(time).map((segment) => ({
      ...record,
      ...segment,
    }))
  );
  return { items, previewIssue };
};
