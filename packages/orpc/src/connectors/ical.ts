import ICAL from "ical.js";

export type GoogleCalendarEventDate =
  | {
      date: string;
      dateTime?: never;
      timeZone?: never;
    }
  | {
      date?: never;
      dateTime: string;
      timeZone?: string;
    };

export type GoogleCalendarEventDraft = {
  description?: string;
  end: GoogleCalendarEventDate;
  iCalUID?: string;
  location?: string;
  recurrence?: string[];
  sequence?: number;
  start: GoogleCalendarEventDate;
  summary: string;
};

export class UnsupportedCalendarInvitationError extends Error {
  override name = "UnsupportedCalendarInvitationError";
}

const cancellationMessage =
  "This is a cancellation. Open your calendar to review the canceled event.";

const toCalendarDate = (
  date: ICAL.Time,
  property: ICAL.Property | null
): GoogleCalendarEventDate => {
  if (date.isDate) {
    return { date: date.toString() };
  }
  const dateTime = date.toString();
  if (dateTime.endsWith("Z")) {
    return { dateTime };
  }
  const timeZone: unknown = property?.getParameter("tzid");
  return {
    dateTime,
    ...(typeof timeZone === "string" ? { timeZone } : {}),
  };
};

export const parseIcsToGoogleCalendarEvent = (
  input: string
): GoogleCalendarEventDraft => {
  const calendar = ICAL.Component.fromString(input);
  const method = calendar.getFirstPropertyValue("method");
  if (
    typeof method === "string" &&
    !["REQUEST", "PUBLISH"].includes(method.toUpperCase())
  ) {
    throw new UnsupportedCalendarInvitationError(
      method.toUpperCase() === "CANCEL"
        ? cancellationMessage
        : "This calendar message is not a new invitation. Open your calendar to review the event."
    );
  }
  const events = calendar.getAllSubcomponents("vevent");
  const component = events.at(0);
  if (!component) {
    throw new Error("Calendar invitation does not include an event.");
  }
  if (events.length > 1) {
    throw new UnsupportedCalendarInvitationError(
      "This attachment contains multiple events. Import it from your calendar account."
    );
  }
  const status = component.getFirstPropertyValue("status");
  if (typeof status === "string" && status.toUpperCase() === "CANCELLED") {
    throw new UnsupportedCalendarInvitationError(cancellationMessage);
  }
  if (component.hasProperty("recurrence-id")) {
    throw new UnsupportedCalendarInvitationError(
      "This invitation changes one occurrence. Open your calendar to review it."
    );
  }
  const startProperty = component.getFirstProperty("dtstart");
  if (startProperty === null) {
    throw new Error("Calendar invitation does not include a start time.");
  }
  const event = new ICAL.Event(component);
  const endProperty = component.getFirstProperty("dtend");
  const endDate = event.endDate.clone();
  if (
    !event.startDate.isDate &&
    endProperty === null &&
    !component.hasProperty("duration")
  ) {
    endDate.adjust(0, 1, 0, 0);
  }
  const description = event.description?.trim();
  const location = event.location?.trim();
  const iCalUID = event.uid?.trim();
  const sequence = component.getFirstPropertyValue("sequence");
  const recurrence = component
    .getAllProperties()
    .filter((property) =>
      ["exdate", "exrule", "rdate", "rrule"].includes(property.name)
    )
    .map((property) => property.toICALString());
  return {
    ...(description ? { description } : {}),
    end: toCalendarDate(endDate, endProperty ?? startProperty),
    ...(iCalUID ? { iCalUID } : {}),
    ...(location ? { location } : {}),
    ...(recurrence.length > 0 ? { recurrence } : {}),
    ...(typeof sequence === "number" &&
    Number.isSafeInteger(sequence) &&
    sequence >= 0
      ? { sequence }
      : {}),
    start: toCalendarDate(event.startDate, startProperty),
    summary: event.summary?.trim() || "Calendar event",
  };
};
