import { Temporal } from "@js-temporal/polyfill";

import type { CalendarEventTime, CalendarView } from "./contracts";

export const getCalendarDates = ({
  date,
  view,
  weekStartsOn = 1,
}: {
  date: string;
  view: CalendarView;
  weekStartsOn?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
}): string[] => {
  const selected = Temporal.PlainDate.from(date);
  let start = selected;
  let count = 1;

  switch (view) {
    case "week": {
      start = selected.subtract({
        days: (selected.dayOfWeek - weekStartsOn + 7) % 7,
      });
      count = 7;
      break;
    }
    case "month": {
      const first = selected.with({ day: 1 });
      start = first.subtract({
        days: (first.dayOfWeek - weekStartsOn + 7) % 7,
      });
      count = 42;
      break;
    }
    case "agenda": {
      count = 30;
      break;
    }
    case "day": {
      break;
    }
    default: {
      const exhaustive: never = view;
      throw new Error("Unknown calendar view.", { cause: exhaustive });
    }
  }

  return Array.from({ length: count }, (_, offset) =>
    start.add({ days: offset }).toString()
  );
};

export const getCalendarRange = ({
  date,
  timeZone,
  view,
  weekStartsOn,
}: {
  date: string;
  timeZone: string;
  view: CalendarView;
  weekStartsOn?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
}): { dates: string[]; end: string; start: string } => {
  const dates = getCalendarDates({ date, view, weekStartsOn });
  const start = Temporal.PlainDate.from(dates[0] ?? date);
  const end = start.add({ days: dates.length });

  return {
    dates,
    end: end.toZonedDateTime(timeZone).toInstant().toString(),
    start: start.toZonedDateTime(timeZone).toInstant().toString(),
  };
};

export const getZonedDateTimeFields = ({
  instant,
  timeZone,
}: {
  instant: string;
  timeZone: string;
}): { date: string; time: string } => {
  const local = Temporal.Instant.from(instant).toZonedDateTimeISO(timeZone);
  return {
    date: local.toPlainDate().toString(),
    time: local.toPlainTime().toString({ smallestUnit: "minute" }),
  };
};

export const getNextZonedDateBoundary = ({
  now,
  timeZone,
}: {
  now: number;
  timeZone: string;
}): number => {
  const local =
    Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(timeZone);
  const date = local.toPlainDate();
  const tomorrow = date.add({ days: 1 });
  let boundary = tomorrow.toZonedDateTime(timeZone);
  if (boundary.epochMilliseconds <= now) {
    boundary = tomorrow.toPlainDateTime().toZonedDateTime(timeZone, {
      disambiguation: "later",
    });
  }
  // An offset change can roll the date back after midnight.
  if (local.offsetNanoseconds !== boundary.offsetNanoseconds) {
    const transition = local.getTimeZoneTransition("next");
    if (
      transition &&
      transition.epochMilliseconds < boundary.epochMilliseconds &&
      !transition.toPlainDate().equals(date)
    ) {
      return transition.epochMilliseconds;
    }
  }
  return boundary.epochMilliseconds;
};

export const calendarWallTimeToInstant = ({
  date,
  disambiguation = "reject",
  time,
  timeZone,
}: {
  date: string;
  disambiguation?: "reject" | "earlier" | "later" | "compatible";
  time: string;
  timeZone: string;
}): string =>
  Temporal.PlainDate.from(date)
    .toPlainDateTime(Temporal.PlainTime.from(time))
    .toZonedDateTime(timeZone, { disambiguation })
    .toInstant()
    .toString();

export const getReminderPresetTime = ({
  days,
  timeZone,
  now = new Date(),
}: {
  days: 1 | 7;
  timeZone: string;
  now?: Date;
}) => {
  const local = getZonedDateTimeFields({
    instant: now.toISOString(),
    timeZone,
  });
  const day = new Date(`${local.date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return calendarWallTimeToInstant({
    date: day.toISOString().slice(0, 10),
    disambiguation: "reject",
    time: "09:00",
    timeZone,
  });
};

export const calendarInstantToWallTime = (instant: string, timeZone: string) =>
  Temporal.Instant.from(instant)
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .toString({ smallestUnit: "second" });

const nanosecondsPerMinute = 60_000_000_000;

const getClockTime = (time: Temporal.ZonedDateTime, showOffset = false) => {
  const local = time.toPlainDateTime();
  const repeated =
    local.toZonedDateTime(time.timeZoneId, { disambiguation: "earlier" })
      .offsetNanoseconds !==
    local.toZonedDateTime(time.timeZoneId, { disambiguation: "later" })
      .offsetNanoseconds;
  return {
    minute: time.hour * 60 + time.minute + time.second / 60,
    offset: showOffset || repeated ? time.offset : undefined,
  };
};

const getClockTimes = (
  start: Temporal.ZonedDateTime,
  end: Temporal.ZonedDateTime
) => {
  const showOffsets = start.offsetNanoseconds !== end.offsetNanoseconds;
  return {
    endTime: getClockTime(end, showOffsets),
    startTime: getClockTime(start, showOffsets),
  };
};

export const getCalendarEventClockTimes = (
  time: Extract<CalendarEventTime, { kind: "timed" }>,
  timeZone: string
) =>
  getClockTimes(
    Temporal.Instant.from(time.start).toZonedDateTimeISO(timeZone),
    Temporal.Instant.from(time.end).toZonedDateTimeISO(timeZone)
  );

export const createCalendarDayTimeAxis = (date: string, timeZone: string) => {
  const day = Temporal.PlainDate.from(date);
  const start = day.toZonedDateTime(timeZone);
  const end = day.add({ days: 1 }).toZonedDateTime(timeZone);
  const length =
    Number(end.epochNanoseconds - start.epochNanoseconds) /
    nanosecondsPerMinute;
  const hasClockChange = length !== 1440;
  const instantAt = (minute: number) => {
    if (!Number.isFinite(minute) || minute < 0 || minute > length) {
      throw new RangeError("Choose a time within the day.");
    }
    return Temporal.Instant.fromEpochNanoseconds(
      start.epochNanoseconds + BigInt(Math.round(minute * nanosecondsPerMinute))
    );
  };
  const hourMarks: number[] = [];
  if (hasClockChange && length > 0) {
    // Mark wall-clock hours and the exact clock change, even on half-hour shifts.
    let section = start;
    while (section.epochNanoseconds < end.epochNanoseconds) {
      const transition = section.getTimeZoneTransition("next");
      const sectionStart =
        Number(section.epochNanoseconds - start.epochNanoseconds) /
        nanosecondsPerMinute;
      const sectionEnd =
        transition && transition.epochNanoseconds < end.epochNanoseconds
          ? Number(transition.epochNanoseconds - start.epochNanoseconds) /
            nanosecondsPerMinute
          : length;
      if (sectionStart > 0) {
        hourMarks.push(sectionStart);
      }
      const pastHour = section.minute + section.second / 60;
      for (
        let minute = sectionStart + 60 - pastHour;
        minute < sectionEnd;
        minute += 60
      ) {
        hourMarks.push(minute);
      }
      section = transition ?? end;
    }
  }
  const boundaryChangesOffset =
    start.offsetNanoseconds !== end.offsetNanoseconds;
  return {
    clockTimeAt: (minute: number) =>
      hasClockChange || (minute === length && boundaryChangesOffset)
        ? getClockTime(instantAt(minute).toZonedDateTimeISO(timeZone))
        : { minute, offset: undefined },
    clockTimesAt: (startMinute: number, endMinute: number) =>
      hasClockChange || (endMinute === length && boundaryChangesOffset)
        ? getClockTimes(
            instantAt(startMinute).toZonedDateTimeISO(timeZone),
            instantAt(endMinute).toZonedDateTimeISO(timeZone)
          )
        : {
            endTime: { minute: endMinute, offset: undefined },
            startTime: { minute: startMinute, offset: undefined },
          },
    date,
    end: end.toInstant(),
    hasClockChange,
    hourMarks,
    instantAt,
    length,
    minuteAt: (instant: Temporal.Instant | string) =>
      Number(
        Temporal.Instant.from(instant).epochNanoseconds - start.epochNanoseconds
      ) / nanosecondsPerMinute,
    start: start.toInstant(),
  };
};

export type CalendarDayTimeAxis = ReturnType<typeof createCalendarDayTimeAxis>;

export const createCalendarEventTimeSplitter =
  (axes: ReadonlyMap<string, CalendarDayTimeAxis>) =>
  (time: CalendarEventTime) => {
    if (time.kind === "all-day") {
      return [...axes.keys()]
        .filter((date) => date >= time.startDate && date < time.endDate)
        .map((date) => ({
          allDay: true,
          date,
          endMinute: 1440,
          startMinute: 0,
        }));
    }

    const start = Temporal.Instant.from(time.start);
    const end = Temporal.Instant.from(time.end);
    return [...axes.values()]
      .filter(
        (axis) =>
          axis.length > 0 &&
          Temporal.Instant.compare(start, axis.end) < 0 &&
          Temporal.Instant.compare(end, axis.start) > 0
      )
      .map((axis) => ({
        allDay: false,
        date: axis.date,
        endMinute: Math.min(axis.length, axis.minuteAt(end)),
        startMinute: Math.max(0, axis.minuteAt(start)),
      }));
  };

export const moveCalendarEventTime = ({
  axes,
  date,
  minute,
  source,
  time,
  timeZone,
}: {
  axes?: ReadonlyMap<string, CalendarDayTimeAxis>;
  date: string;
  minute: number;
  source?: { date: string; minute: number };
  time: CalendarEventTime;
  timeZone: string;
}): CalendarEventTime => {
  const targetDate = Temporal.PlainDate.from(date);
  const dayShift = source
    ? Temporal.PlainDate.from(source.date).until(targetDate, {
        largestUnit: "day",
      }).days
    : 0;
  if (time.kind === "all-day") {
    const duration = Temporal.PlainDate.from(time.startDate).until(
      Temporal.PlainDate.from(time.endDate),
      { largestUnit: "day" }
    );
    const start = source
      ? Temporal.PlainDate.from(time.startDate).add({ days: dayShift })
      : targetDate;
    return {
      endDate: start.add(duration).toString(),
      kind: "all-day",
      startDate: start.toString(),
    };
  }

  const axis = axes?.get(date);
  const originalStart = Temporal.Instant.from(time.start);
  let start: Temporal.Instant;
  if (axis) {
    const target = axis.instantAt(minute);
    const sourceAxis = source && axes?.get(source.date);
    const sourceOffset = sourceAxis
      ? originalStart.epochNanoseconds -
        sourceAxis.instantAt(source.minute).epochNanoseconds
      : 0n;
    start = Temporal.Instant.fromEpochNanoseconds(
      target.epochNanoseconds + sourceOffset
    );
  } else {
    if (!Number.isInteger(minute) || minute < 0 || minute >= 1440) {
      throw new RangeError("Choose a time within the day.");
    }
    const originalLocal = originalStart.toZonedDateTimeISO(timeZone);
    const target = source
      ? originalLocal
          .toPlainDateTime()
          .add({ days: dayShift, minutes: minute - source.minute })
      : targetDate.toPlainDateTime({
          hour: Math.floor(minute / 60),
          minute: minute % 60,
        });
    start = target
      .toZonedDateTime(timeZone, { disambiguation: "reject" })
      .toInstant();
  }
  const duration =
    Temporal.Instant.from(time.end).epochNanoseconds -
    originalStart.epochNanoseconds;
  return {
    ...time,
    end: Temporal.Instant.fromEpochNanoseconds(
      start.epochNanoseconds + duration
    ).toString(),
    start: start.toString(),
  };
};
