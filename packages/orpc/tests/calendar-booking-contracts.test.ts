import { calendarAvailabilityInputSchema } from "@quieter/calendar/availability";
import { describe, expect, test } from "vite-plus/test";

import {
  calendarBookingBookInputSchema,
  calendarBookingCreateInputSchema,
  calendarBookingResultInputSchema,
  calendarBookingResultSchema,
  calendarBookingScopeSchema,
  calendarBookingViewInputSchema,
  calendarBookingViewSchema,
} from "../src/calendar/booking-contracts";

const personalCalendar = {
  calendarId: "personal-calendar",
  connectionId: "google-connection",
};
const workCalendar = {
  calendarId: "work-calendar",
  connectionId: "microsoft-connection",
};
const ownerInput = {
  availability: {
    calendars: [
      personalCalendar,
      { ...personalCalendar, calendarId: "shared-calendar" },
      workCalendar,
    ],
    end: "2027-03-29T13:00:00+02:00",
    limit: 20,
    preferences: {
      bufferAfterMinutes: 10,
      bufferBeforeMinutes: 15,
      durationMinutes: 30,
      stepMinutes: 15,
      workingHours: [{ endMinute: 13 * 60, startMinute: 9 * 60, weekday: 1 }],
    },
    start: "2027-03-29T09:00:00+02:00",
    timeZone: "Europe/Berlin",
  },
  destination: personalCalendar,
  expiresAt: "2027-03-29T12:00:00+02:00",
  title: "Office hours",
};
const googleBinding = {
  connectionId: personalCalendar.connectionId,
  googleSubject: "google-subject",
  mailboxId: "native-mailbox",
  provider: "google_calendar",
};
const microsoftBinding = {
  connectionId: workCalendar.connectionId,
  provider: "microsoft_calendar",
  providerAccountId: "microsoft-account",
};
const scope = {
  accountBindings: [googleBinding, microsoftBinding],
  availability: ownerInput.availability,
  destination: ownerInput.destination,
  version: 1,
};
const bookInput = {
  capability: "X0GD3H4UazJ6c-IXb5K1MF8C82Qw9b3pVyENi7rlg4k",
  guest: { name: "Alex Guest" },
  requestId: "e0ea95e7-2fa7-4ba2-9a42-6fb9a3c2cb51",
  start: "2027-03-29T10:00:00.123+02:00",
};
const slot = {
  end: "2027-03-29T10:30:00.123+02:00",
  start: bookInput.start,
};
const availableView = {
  durationMinutes: 30,
  kind: "available",
  next: "2027-03-29T11:00:00+02:00",
  slots: [slot],
  timeZone: "Europe/Berlin",
  title: ownerInput.title,
};
const confirmedResult = {
  kind: "confirmed",
  slot,
  timeZone: "Europe/Berlin",
  title: ownerInput.title,
};

describe("owner booking contracts", () => {
  test("rejects booking range precision that native persistence would truncate", () => {
    const availability = {
      ...ownerInput.availability,
      start: "2027-03-29T09:00:00.0001+02:00",
    };
    expect(
      calendarAvailabilityInputSchema.safeParse(availability).success
    ).toBeTruthy();
    expect(
      calendarBookingCreateInputSchema.safeParse({
        ...ownerInput,
        availability,
      }).success
    ).toBeFalsy();
    expect(
      calendarBookingScopeSchema.safeParse({ ...scope, availability }).success
    ).toBeFalsy();
  });

  test("rejects client-supplied private authority", () => {
    expect(
      calendarBookingCreateInputSchema.safeParse({ ...ownerInput, scope })
        .success
    ).toBeFalsy();
  });

  test("rejects a destination outside the explicit calendar set", () => {
    expect(
      calendarBookingCreateInputSchema.safeParse({
        ...ownerInput,
        destination: {
          ...personalCalendar,
          connectionId: "unchecked-connection",
        },
      }).success
    ).toBeFalsy();
  });

  test("compares expiry as an instant and leaves current-time validity to the service", () => {
    expect(
      calendarBookingCreateInputSchema.safeParse({
        ...ownerInput,
        expiresAt: "2027-03-29T11:00:00Z",
      }).success
    ).toBeTruthy();
    expect(
      calendarBookingCreateInputSchema.safeParse({
        ...ownerInput,
        expiresAt: "2027-03-29T11:00:00.001Z",
      }).success
    ).toBeFalsy();
    expect(
      calendarBookingCreateInputSchema.safeParse({
        ...ownerInput,
        expiresAt: "2000-01-01T00:00:00Z",
      }).success
    ).toBeTruthy();
  });

  test.each([
    [googleBinding],
    [googleBinding, { ...microsoftBinding, connectionId: "other-connection" }],
  ])("rejects missing or unrelated account bindings", (...accountBindings) => {
    expect(
      calendarBookingScopeSchema.safeParse({
        ...scope,
        accountBindings,
      }).success
    ).toBeFalsy();
  });

  test("rejects unresolved primary aliases in stored scope", () => {
    const primary = { ...personalCalendar, calendarId: "primary" };
    const input = {
      ...ownerInput,
      availability: { ...ownerInput.availability, calendars: [primary] },
      destination: primary,
    };

    expect(
      calendarBookingCreateInputSchema.safeParse(input).success
    ).toBeTruthy();
    expect(
      calendarBookingScopeSchema.safeParse({
        ...scope,
        accountBindings: [googleBinding],
        availability: input.availability,
        destination: primary,
      }).success
    ).toBeFalsy();
  });

  test("rejects stored scope changes that add authority or change the destination", () => {
    expect(
      calendarBookingScopeSchema.safeParse({ ...scope, userId: "forged-owner" })
        .success
    ).toBeFalsy();
    expect(
      calendarBookingScopeSchema.safeParse({
        ...scope,
        destination: { ...personalCalendar, calendarId: "unchecked-calendar" },
      }).success
    ).toBeFalsy();
  });
});

describe("guest booking inputs", () => {
  test("rejects guest-supplied booking authority", () => {
    expect(
      calendarBookingBookInputSchema.safeParse({ ...bookInput, scope }).success
    ).toBeFalsy();
  });

  test("bounds guest notes", () => {
    expect(
      calendarBookingBookInputSchema.safeParse({
        ...bookInput,
        guest: { name: "Alex", note: "a".repeat(8000) },
      }).success
    ).toBeFalsy();
  });

  test("rejects noncanonical booking capabilities", () => {
    expect(
      calendarBookingBookInputSchema.safeParse({
        ...bookInput,
        capability: `${bookInput.capability.slice(0, -1)}l`,
      }).success
    ).toBeFalsy();
  });

  test("limits view and receipt lookup to their bearer and opaque cursor or identity", () => {
    expect(
      calendarBookingViewInputSchema.parse({
        after: availableView.next,
        capability: bookInput.capability,
      })
    ).toMatchObject({ after: "2027-03-29T11:00:00+02:00" });
    expect(
      calendarBookingResultInputSchema.safeParse({
        capability: bookInput.capability,
        requestId: bookInput.requestId,
      }).success
    ).toBeTruthy();
    expect(
      calendarBookingViewInputSchema.safeParse({
        calendarId: "forged-calendar",
        capability: bookInput.capability,
      }).success
    ).toBeFalsy();
    expect(
      calendarBookingResultInputSchema.safeParse({
        capability: bookInput.capability,
        guest: bookInput.guest,
        requestId: bookInput.requestId,
      }).success
    ).toBeFalsy();
  });
});

describe("public booking projections", () => {
  test("rejects private guest details in successful public projections", () => {
    expect(
      calendarBookingViewSchema.safeParse({
        ...availableView,
        guest: bookInput.guest,
      }).success
    ).toBeFalsy();
    expect(
      calendarBookingResultSchema.safeParse({
        ...confirmedResult,
        guest: bookInput.guest,
      }).success
    ).toBeFalsy();
  });

  test("rejects private nested data and diagnostic details in generic outcomes", () => {
    expect(
      calendarBookingViewSchema.safeParse({
        ...availableView,
        slots: [{ ...slot, eventId: "private-event" }],
      }).success
    ).toBeFalsy();
    expect(
      calendarBookingResultSchema.safeParse({
        ...confirmedResult,
        slot: { ...slot, guest: bookInput.guest },
      }).success
    ).toBeFalsy();
    expect(
      calendarBookingViewSchema.safeParse({
        kind: "unavailable",
        reason: "private-provider-failure",
      }).success
    ).toBeFalsy();
    expect(
      calendarBookingResultSchema.safeParse({
        kind: "pending",
        reservationId: "private-reservation",
      }).success
    ).toBeFalsy();
  });
});
