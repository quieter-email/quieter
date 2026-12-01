import { ORPCError } from "@orpc/server";
import type { CalendarRef } from "@quieter/calendar";
import type {
  CalendarAvailabilityInput,
  CalendarAvailabilityResult,
  CalendarAvailabilitySnapshot,
} from "@quieter/calendar/availability";
import { calculateCalendarAvailability } from "@quieter/calendar/availability";
import { reportError } from "@quieter/observability";

import { createCalendarReadScope } from "./service";

export const proposeCalendarAvailabilityForUser = async (
  input: CalendarAvailabilityInput & {
    after?: number;
    busyIntervals?: Parameters<
      typeof calculateCalendarAvailability
    >[0]["busyIntervals"];
    signal?: AbortSignal;
    userId: string;
  }
): Promise<CalendarAvailabilityResult> => {
  input.signal?.throwIfAborted();
  const deadline = AbortSignal.timeout(25_000);
  const signal = input.signal
    ? AbortSignal.any([input.signal, deadline])
    : deadline;
  const coverage: CalendarAvailabilityResult["coverage"] = [];
  const calendars: CalendarAvailabilitySnapshot[] = [];
  const buffer =
    Math.max(
      input.preferences.bufferBeforeMinutes,
      input.preferences.bufferAfterMinutes
    ) * 60_000;
  const horizonStart =
    input.after === undefined || Date.parse(input.start) > input.after
      ? input.start
      : new Date(input.after + 1).toISOString();
  const startsInRange = Date.parse(horizonStart) < Date.parse(input.end);
  const start = new Date(
    Date.parse(startsInRange ? horizonStart : input.start) - buffer
  ).toISOString();
  const end = new Date(Date.parse(input.end) + buffer).toISOString();
  const reader = createCalendarReadScope({ signal, userId: input.userId });
  const calendarLists = new Map<
    string,
    ReturnType<typeof reader.listCalendars>
  >();
  const readCalendar = async (
    calendar: CalendarRef
  ): Promise<{
    coverage: CalendarAvailabilityResult["coverage"][number];
    snapshot?: CalendarAvailabilitySnapshot;
  }> => {
    try {
      let list = calendarLists.get(calendar.connectionId);
      if (!list) {
        list = reader.listCalendars(calendar.connectionId);
        calendarLists.set(calendar.connectionId, list);
      }
      const available = await list;
      signal.throwIfAborted();
      const selected = available.calendars.find(
        (candidate) =>
          candidate.calendarId === calendar.calendarId ||
          (calendar.calendarId === "primary" && candidate.primary)
      );
      if (!selected) {
        throw new ORPCError("NOT_FOUND");
      }
      const { events } = await reader.listEvents({
        calendarId: selected.calendarId,
        connectionId: calendar.connectionId,
        end,
        start,
        timeZone: input.timeZone,
      });
      if (
        events.some(
          (event) =>
            event.time.kind === "all-day" && event.time.timeZone === undefined
        )
      ) {
        throw new ORPCError("BAD_REQUEST");
      }
      return {
        coverage: { calendar, status: "complete" },
        snapshot: { calendar: selected, events },
      };
    } catch (error) {
      input.signal?.throwIfAborted();
      let reason: Extract<
        CalendarAvailabilityResult["coverage"][number],
        { status: "unavailable" }
      >["reason"] = "temporary";
      if (error instanceof ORPCError) {
        switch (error.code) {
          case "UNAUTHORIZED": {
            reason = "reconnect";
            break;
          }
          case "FORBIDDEN": {
            reason = "permission";
            break;
          }
          case "NOT_FOUND": {
            reason = "not-found";
            break;
          }
          case "BAD_REQUEST": {
            reason = "unsupported";
            break;
          }
          default: {
            if (error.status >= 500) {
              reportError(error, { operation: "calendar:availability" });
            }
          }
        }
      } else if (!deadline.aborted) {
        reportError(error, { operation: "calendar:availability" });
      }
      return { coverage: { calendar, reason, status: "unavailable" } };
    }
  };
  for (let index = 0; index < input.calendars.length; index += 3) {
    const results = await Promise.all(
      input.calendars.slice(index, index + 3).map(readCalendar)
    );
    for (const result of results) {
      coverage.push(result.coverage);
      if (result.snapshot) {
        calendars.push(result.snapshot);
      }
    }
  }
  let status: CalendarAvailabilityResult["status"] = "partial";
  if (calendars.length === input.calendars.length) {
    status = "complete";
  } else if (calendars.length === 0) {
    status = "unavailable";
  }
  return {
    candidates:
      status === "complete" && startsInRange
        ? calculateCalendarAvailability({
            busyIntervals: input.busyIntervals,
            calendars,
            input: { ...input, start: horizonStart },
          })
        : [],
    checkedAt: new Date().toISOString(),
    coverage,
    explanation:
      status === "complete"
        ? "These times fit your selected calendars and working hours. Other people's availability has not been checked. Recheck before creating an event."
        : "Some selected calendars could not be checked. Reconnect the account, review calendar access, or retry with a shorter range before proposing times. Other people's availability has not been checked.",
    status,
    timeZone: input.timeZone,
  };
};
