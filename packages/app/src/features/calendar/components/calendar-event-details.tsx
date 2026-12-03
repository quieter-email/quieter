"use client";

import { Cancel01Icon } from "@hugeicons/core-free-icons";
import type { CalendarEvent } from "@quieter/calendar";
import { getCalendarEventClockTimes } from "@quieter/calendar/time";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Pill } from "@quieter/ui/pill";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { WorkspaceHeader } from "@quieter/ui/workspace-section";

import { addCalendarDays } from "../domain/calendar-event-form";

const responseLabels = {
  accepted: "Going",
  declined: "Declined",
  "needs-action": "Awaiting response",
  tentative: "Maybe",
};
const responseDescriptions = {
  accepted: "You are going.",
  declined: "You declined this invitation.",
  "needs-action": "You have not responded yet.",
  tentative: "You might attend.",
};

export const CalendarEventDetails = ({
  calendarName,
  event,
  onClose,
  onDelete,
  onRespond,
  pending,
  timeZone,
}: {
  calendarName: string;
  event: CalendarEvent;
  onClose: () => void;
  onDelete: () => void;
  onRespond: (response: "accepted" | "tentative" | "declined") => void;
  pending: boolean;
  timeZone: string;
}) => {
  const { timeFormat } = useDateTimePreferences();
  const self = event.attendees.find((attendee) => attendee.self);
  const dateFormatter = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "long",
    timeZone,
    weekday: "long",
  });
  const timeFormatter = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    hour12: timeFormat === "12h",
    minute: "2-digit",
    timeZone,
  });
  const clocks =
    event.time.kind === "timed"
      ? getCalendarEventClockTimes(event.time, timeZone)
      : undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <WorkspaceHeader>
        <div className="flex items-center gap-2">
          <Text as="h2" className="flex-1" size="sm" truncate weight="medium">
            Event details
          </Text>
          <IconButtonTooltip label="Close event details">
            <Button
              chrome="toolbar"
              aria-label="Close event details"
              onClick={onClose}
              size="icon-sm"
              variant="ghost"
            >
              <Icon aria-hidden icon={Cancel01Icon} />
            </Button>
          </IconButtonTooltip>
        </div>
      </WorkspaceHeader>
      <div className="mb-2 min-h-0 flex-1 scroll-fade-y space-y-2 overflow-y-auto px-2">
        <Surface variant="section">
          <div className="flex flex-col gap-4">
            <div className="space-y-2">
              <Pill size="xs" tone="neutral">
                {calendarName}
              </Pill>
              <Text as="h3" size="sm" weight="medium">
                {event.title || "Untitled event"}
              </Text>
              {event.permissions.edit ? null : (
                <p className="text-caption text-muted-fg">
                  {event.permissions.editInProvider === true
                    ? "Open this meeting in Outlook to make changes or cancel it."
                    : "This event is read only."}
                </p>
              )}
            </div>
            <div className="space-y-1 text-body-sm">
              {event.time.kind === "timed" ? (
                <>
                  <p>{dateFormatter.format(new Date(event.time.start))}</p>
                  <p>
                    {timeFormatter.format(new Date(event.time.start))}
                    {clocks?.startTime.offset
                      ? ` UTC${clocks.startTime.offset}`
                      : ""}{" "}
                    to {timeFormatter.format(new Date(event.time.end))}
                    {clocks?.endTime.offset
                      ? ` UTC${clocks.endTime.offset}`
                      : ""}
                  </p>
                  {dateFormatter.format(new Date(event.time.start)) ===
                  dateFormatter.format(new Date(event.time.end)) ? null : (
                    <p>Ends {dateFormatter.format(new Date(event.time.end))}</p>
                  )}
                  <p className="text-caption text-muted-fg">
                    {timeZone.replaceAll("_", " ")}
                  </p>
                </>
              ) : (
                <>
                  <p>
                    {new Intl.DateTimeFormat(undefined, {
                      day: "numeric",
                      month: "long",
                      timeZone: "UTC",
                      weekday: "long",
                    }).format(new Date(`${event.time.startDate}T12:00:00Z`))}
                  </p>
                  {event.time.endDate ===
                  addCalendarDays(event.time.startDate, 1) ? null : (
                    <p>Through {addCalendarDays(event.time.endDate, -1)}</p>
                  )}
                  <p className="text-caption text-muted-fg">All day</p>
                </>
              )}
              {event.recurringEventId || event.recurrence.length > 0 ? (
                <Pill size="xs" tone="neutral">
                  Repeating event
                </Pill>
              ) : null}
              {event.meetingPending ? (
                <p className="text-caption text-muted-fg">
                  The meeting link is unavailable.
                </p>
              ) : null}
            </div>
          </div>
        </Surface>
        {event.location ||
        (event.permissions.respond && self) ||
        event.attendees.length > 0 ||
        event.description ? (
          <Surface variant="section">
            <div className="flex flex-col gap-4">
              {event.location ? (
                <div className="space-y-1">
                  <h4 className="text-caption text-muted-fg">Location</h4>
                  <p className="text-body-sm wrap-break-word">
                    {event.location}
                  </p>
                </div>
              ) : null}
              {event.permissions.respond && self ? (
                <div className="space-y-2">
                  <h4 className="text-caption text-muted-fg">Your response</h4>
                  <ActionFooter>
                    <Button
                      aria-pressed={self.response === "declined"}
                      disabled={pending}
                      onClick={() => {
                        onRespond("declined");
                      }}
                      size="sm"
                      variant="secondary"
                    >
                      No
                    </Button>
                    <Button
                      aria-pressed={self.response === "tentative"}
                      disabled={pending}
                      onClick={() => {
                        onRespond("tentative");
                      }}
                      size="sm"
                      variant="secondary"
                    >
                      Maybe
                    </Button>
                    <Button
                      aria-pressed={self.response === "accepted"}
                      disabled={pending}
                      onClick={() => {
                        onRespond("accepted");
                      }}
                      size="sm"
                    >
                      Yes
                    </Button>
                  </ActionFooter>
                  <p className="text-caption text-muted-fg">
                    {responseDescriptions[self.response]}
                  </p>
                </div>
              ) : null}
              {event.attendees.length > 0 ? (
                <div className="space-y-2">
                  <h4 className="text-caption text-muted-fg">Guests</h4>
                  <ul className="space-y-2">
                    {event.attendees.map((guest) => (
                      <li className="min-w-0 text-body-sm" key={guest.email}>
                        <p className="truncate" title={guest.email}>
                          {guest.name ?? guest.email}
                          {guest.self ? " (you)" : ""}
                        </p>
                        <p className="text-caption text-muted-fg">
                          {guest.organizer ? "Organizer, " : ""}
                          {responseLabels[guest.response]}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {event.description ? (
                <div className="space-y-1">
                  <h4 className="text-caption text-muted-fg">Description</h4>
                  <p className="text-body-sm wrap-break-word whitespace-pre-wrap">
                    {event.description}
                  </p>
                </div>
              ) : null}
            </div>
          </Surface>
        ) : null}
        <Surface variant="section">
          <div className="space-y-2 text-caption text-muted-fg">
            <p>
              {event.availability === "busy" ? "Busy" : "Free"},{" "}
              {event.visibility === "default"
                ? "calendar visibility"
                : `${event.visibility} event`}
            </p>
            {event.reminders.kind === "default" ? (
              <p>Calendar default reminders</p>
            ) : null}
            {event.reminders.kind === "custom" &&
            event.reminders.items.length === 0 ? (
              <p>No reminders</p>
            ) : null}
            {event.reminders.kind === "custom"
              ? event.reminders.items.map((reminder) => (
                  <p key={`${reminder.method}-${reminder.minutesBefore}`}>
                    {reminder.method === "email" ? "Email" : "Notification"},{" "}
                    {reminder.minutesBefore === 0
                      ? "when the event starts"
                      : `${reminder.minutesBefore} minutes before`}
                  </p>
                ))
              : null}
          </div>
        </Surface>
      </div>
      {event.permissions.delete ? (
        <Surface className="mx-2 mb-2 shrink-0" variant="section">
          <ActionFooter>
            {event.permissions.delete ? (
              <Button
                disabled={pending}
                onClick={onDelete}
                variant="destructive"
              >
                Delete
              </Button>
            ) : null}
          </ActionFooter>
        </Surface>
      ) : null}
    </div>
  );
};
