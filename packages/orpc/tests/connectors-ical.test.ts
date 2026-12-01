import { describe, expect, test } from "vite-plus/test";

import { parseIcsToGoogleCalendarEvent } from "../src/connectors/ical";

describe("ICS connector parsing", () => {
  test("keeps alarm properties separate from the event and honors its duration", () => {
    const event = parseIcsToGoogleCalendarEvent(
      [
        "BEGIN:VCALENDAR",
        "BEGIN:VEVENT",
        "DTSTART:20260701T090000Z",
        "DURATION:PT90M",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER:-PT15M",
        "DESCRIPTION:Private reminder",
        "DURATION:PT5M",
        "REPEAT:2",
        "END:VALARM",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n")
    );
    expect(event).toStrictEqual({
      end: { dateTime: "2026-07-01T10:30:00Z" },
      start: { dateTime: "2026-07-01T09:00:00Z" },
      summary: "Calendar event",
    });
  });

  test("parses a timed event with timezone, folded description, location, uid, and recurrence", () => {
    const event = parseIcsToGoogleCalendarEvent(
      [
        "BEGIN:VCALENDAR",
        "BEGIN:VEVENT",
        "UID:event-1@example.com",
        "SEQUENCE:2",
        "SUMMARY:Planning sync",
        "DESCRIPTION:Discuss roadmap",
        " and launch notes",
        "LOCATION:Conference Room",
        "DTSTART;TZID=Europe/Berlin:20260701T090000",
        "DTEND;TZID=Europe/Berlin:20260701T100000",
        "RRULE:FREQ=WEEKLY;COUNT=3",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n")
    );

    expect(event).toStrictEqual({
      description: "Discuss roadmapand launch notes",
      end: { dateTime: "2026-07-01T10:00:00", timeZone: "Europe/Berlin" },
      iCalUID: "event-1@example.com",
      location: "Conference Room",
      recurrence: ["RRULE:FREQ=WEEKLY;COUNT=3"],
      sequence: 2,
      start: { dateTime: "2026-07-01T09:00:00", timeZone: "Europe/Berlin" },
      summary: "Planning sync",
    });
  });

  test("rejects cancelled events without relying on the calendar method", () => {
    expect(() =>
      parseIcsToGoogleCalendarEvent(
        [
          "BEGIN:VCALENDAR",
          "BEGIN:VEVENT",
          "UID:previously-scheduled@example.test",
          "DTSTART:20260701T090000Z",
          "STATUS:CANCELLED",
          "END:VEVENT",
          "END:VCALENDAR",
        ].join("\r\n")
      )
    ).toThrow(/cancellation/u);
  });

  test("parses an all-day event with an implicit exclusive end date", () => {
    const event = parseIcsToGoogleCalendarEvent(
      [
        "BEGIN:VCALENDAR",
        "BEGIN:VEVENT",
        "SUMMARY:Launch day",
        "DTSTART;VALUE=DATE:20260701",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\n")
    );

    expect(event.start).toStrictEqual({ date: "2026-07-01" });
    expect(event.end).toStrictEqual({ date: "2026-07-02" });
    expect(event.summary).toBe("Launch day");
  });
});
