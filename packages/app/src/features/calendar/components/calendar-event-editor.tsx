"use client";

import {
  ArrowRight01Icon,
  Calendar03Icon,
  Cancel01Icon,
  Clock01Icon,
  Globe02Icon,
  PaintBoardIcon,
  SquareLock01Icon,
  TextAlignLeftIcon,
} from "@hugeicons/core-free-icons";
import { getCalendarConnectionQueryKey } from "@quieter/app/lib/calendar-query";
import { toastError } from "@quieter/app/lib/error-toast";
import { rpc } from "@quieter/app/lib/orpc";
import type {
  CalendarAccount,
  CalendarEvent,
  CalendarEventDraft,
  CalendarRef,
  CalendarSummary,
} from "@quieter/calendar";
import { getCalendarEventClockTimes } from "@quieter/calendar/time";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { ColorSwatch } from "@quieter/ui/color-swatch";
import { DatePicker } from "@quieter/ui/date-picker";
import { Field, FieldDescription, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@quieter/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { Textarea } from "@quieter/ui/textarea";
import { TimePicker } from "@quieter/ui/time-picker";
import { WorkspaceHeader } from "@quieter/ui/workspace-section";
import { useQuery } from "@tanstack/react-query";
import { useSelector } from "@tanstack/react-store";
import { useEffect, useState } from "react";
import { z } from "zod";

import {
  isCalendarEditorDirty,
  mergeCalendarEditorValues,
  receiveCalendarEvent,
} from "../domain/calendar-event-editor";
import type {
  CalendarMergeChoice,
  createCalendarEventEditorStore,
} from "../domain/calendar-event-editor";
import {
  createCalendarEventForm,
  getCalendarEventFormTimeSeed,
  getCalendarRefKey,
  parseCalendarEventForm,
} from "../domain/calendar-event-form";
import type { CalendarEditor } from "../domain/calendar-event-form";
import { isCalendarVersionConflict } from "../domain/calendar-mutation";
import { calendarPreviewEventColors } from "../domain/calendar-preview";
import { CalendarEventGuests } from "./calendar-event-guests";
import { CalendarEventLocation } from "./calendar-event-location";
import { CalendarEventRecurrence } from "./calendar-event-recurrence";
import { CalendarEventReminders } from "./calendar-event-reminders";
import { CalendarTimeZonePicker } from "./calendar-time-zone-picker";

const emptyLocationSuggestions: readonly string[] = [];

export const CalendarEventEditor = ({
  accounts,
  calendars,
  defaultCalendarKey,
  editor,
  events,
  locationSuggestions = emptyLocationSuggestions,
  onCancel,
  onClose,
  onDefaultCalendarChange,
  onDelete,
  onRespond,
  onScopeChange,
  onReload,
  onSave,
  pending,
  fixedProposalTime = false,
  preview,
  previewIssue,
  proposedGuests,
  store,
  timeZone,
  userId,
}: {
  accounts: readonly CalendarAccount[];
  calendars: CalendarSummary[];
  defaultCalendarKey?: string | null;
  editor: CalendarEditor;
  events: readonly CalendarEvent[];
  locationSuggestions?: readonly string[];
  onClose: () => void;
  onCancel?: () => void;
  onDefaultCalendarChange?: (key: string) => void;
  onDelete?: () => void;
  onRespond?: (
    event: CalendarEvent,
    response: "accepted" | "tentative" | "declined"
  ) => Promise<CalendarEvent | undefined>;
  onScopeChange?: (scope: "occurrence" | "series") => Promise<void>;
  onReload: (event: CalendarEvent) => Promise<CalendarEvent>;
  onSave: (input: {
    editor: CalendarEditor;
    ref: CalendarRef;
    draft: CalendarEventDraft;
    original: CalendarEvent | undefined;
  }) => Promise<CalendarEvent | undefined>;
  pending: boolean;
  fixedProposalTime?: boolean;
  preview: boolean;
  previewIssue?: string;
  proposedGuests?: string;
  store: ReturnType<typeof createCalendarEventEditorStore>;
  timeZone: string;
  userId: string;
}) => {
  useEffect(() => {
    if (editor.kind === "edit") {
      receiveCalendarEvent({ editor, store, timeZone });
    }
  }, [editor, store, timeZone]);
  const state = useSelector(store, (current) => current);
  const form = state.values;
  const { baseEvent } = state;
  const initialTime = editor.kind === "create" ? editor.time : baseEvent?.time;
  const timeSeed = getCalendarEventFormTimeSeed(form, initialTime);
  const clockTimes =
    timeSeed && initialTime?.kind === "timed"
      ? getCalendarEventClockTimes(initialTime, form.timeZone)
      : undefined;
  const startOffset = timeSeed?.start
    ? clockTimes?.startTime.offset
    : undefined;
  const endOffset = timeSeed?.end ? clockTimes?.endTime.offset : undefined;
  const self = baseEvent?.attendees.find((attendee) => attendee.self);
  const dirty = isCalendarEditorDirty(state);
  const [mergeChoices, setMergeChoices] = useState<
    Record<string, CalendarMergeChoice>
  >({});
  const proposalTime =
    fixedProposalTime &&
    editor.kind === "create" &&
    editor.time.kind === "timed"
      ? editor.time
      : undefined;
  const selectedCalendar = calendars.find(
    (calendar) => getCalendarRefKey(calendar) === form.calendarKey
  );
  const isOutlook =
    accounts.find((account) => account.id === selectedCalendar?.connectionId)
      ?.provider === "microsoft_calendar";
  const meetingDetailsLocked =
    baseEvent?.permissions.editMeetingDetails === false;
  const usesSilentGuestWrites =
    !isOutlook &&
    (form.attendees.trim() !== "" ||
      baseEvent?.attendees.some((attendee) => !attendee.self) === true);
  const latestValues =
    editor.kind === "edit" && state.reviewed
      ? createCalendarEventForm({ ...editor, event: state.reviewed }, timeZone)
      : null;
  const merge =
    latestValues &&
    mergeCalendarEditorValues({
      base: state.initialValues,
      choices: mergeChoices,
      draft: form,
      latest: latestValues,
    });
  const visibilityOptions = [
    { label: "Default visibility", value: "default" },
    { label: "Private", value: "private" },
    ...(isOutlook ? [] : [{ label: "Public", value: "public" }]),
  ];
  const calendarOptions = calendars
    .filter(
      (calendar) => calendar.access === "write" || calendar.access === "owner"
    )
    .map((calendar) => {
      const account = accounts.find(
        (entry) => entry.id === calendar.connectionId
      );
      const accountLabel = account?.email ?? account?.name;
      return {
        label:
          accountLabel && calendar.name !== accountLabel
            ? `${calendar.name} (${accountLabel})`
            : calendar.name,
        value: getCalendarRefKey(calendar),
      };
    });
  const colorsQuery = useQuery({
    enabled: !preview && !isOutlook && selectedCalendar !== undefined,
    queryFn: async ({ signal }) =>
      await rpc.calendar.colors(
        { connectionId: selectedCalendar?.connectionId ?? "" },
        { signal }
      ),
    queryKey: [
      ...getCalendarConnectionQueryKey(
        userId,
        selectedCalendar?.connectionId ?? "none"
      ),
      "colors",
    ],
    staleTime: 24 * 60 * 60 * 1000,
  });
  const colors = new Set(
    (preview
      ? calendarPreviewEventColors
      : (colorsQuery.data?.colors ?? [])
    ).map((color) => color.toLowerCase())
  );
  for (const event of events) {
    if (
      event.connectionId === selectedCalendar?.connectionId &&
      event.colorOverride
    ) {
      colors.add(event.colorOverride.toLowerCase());
    }
  }
  if (form.color) {
    colors.add(form.color.toLowerCase());
  }
  const isOccurrence =
    editor.kind === "edit" &&
    editor.scope === "occurrence" &&
    editor.event.recurringEventId !== undefined;
  let description = "";
  if (preview) {
    description = "Sample calendar. Changes stay in this preview.";
  } else if (editor.kind === "edit" && editor.scope === "series") {
    description = "Changes apply to the entire recurring series.";
  } else if (isOccurrence) {
    description = "Changes apply to this occurrence only.";
  }
  const submit = async () => {
    if (
      !selectedCalendar ||
      pending ||
      state.conflict ||
      (editor.kind === "edit" && !dirty)
    ) {
      return;
    }
    let draft: CalendarEventDraft;
    try {
      draft = parseCalendarEventForm(form, state.baseEvent, {
        fixedTime: proposalTime,
        initialTime:
          editor.kind === "create" && form.allDay ? undefined : initialTime,
      });
    } catch (error) {
      let message = "Check the event details.";
      if (error instanceof z.ZodError) {
        message = error.issues[0]?.message ?? message;
      } else if (error instanceof RangeError) {
        message =
          "Check the dates and times. This local time may be skipped or occur twice in the selected time zone.";
      } else if (error instanceof Error) {
        ({ message } = error);
      }
      store.setState((current) => ({ ...current, problem: message }));
      toastError({ message, status: 400 }, { boundary: "calendar" });
      return;
    }
    store.setState((current) => ({ ...current, problem: "" }));
    try {
      const saved = await onSave({
        draft,
        editor:
          editor.kind === "edit" && state.baseEvent
            ? { ...editor, event: state.baseEvent }
            : editor,
        original: state.baseEvent,
        ref: {
          calendarId: selectedCalendar.calendarId,
          connectionId: selectedCalendar.connectionId,
        },
      });
      if (saved) {
        const values = createCalendarEventForm(
          {
            event: saved,
            kind: "edit",
            scope: editor.kind === "edit" ? editor.scope : "occurrence",
          },
          timeZone
        );
        store.setState((current) => ({
          ...current,
          baseEvent: saved,
          initialValues: values,
          values,
        }));
      }
    } catch (error) {
      const conflict = isCalendarVersionConflict(error);
      store.setState((current) => ({
        ...current,
        conflict,
        problem: conflict
          ? "This event changed elsewhere. Your draft is still here."
          : "Your event could not be saved. Your draft is still here.",
      }));
    }
  };
  const reviewLatest = async () => {
    if (!state.baseEvent) {
      return;
    }
    setMergeChoices({});
    store.setState((current) => ({
      ...current,
      reviewed: null,
      reviewing: true,
    }));
    try {
      const reviewed = await onReload(state.baseEvent);
      store.setState((current) => ({ ...current, reviewed, reviewing: false }));
    } catch (error) {
      store.setState((current) => ({ ...current, reviewing: false }));
      toastError(error, { boundary: "calendar" });
    }
  };
  const respond = async (response: "accepted" | "tentative" | "declined") => {
    if (!state.baseEvent || !onRespond || dirty || pending) {
      return;
    }
    const saved = await onRespond(state.baseEvent, response);
    if (saved) {
      store.setState((current) => ({ ...current, baseEvent: saved }));
    }
  };
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(submitEvent) => {
        submitEvent.preventDefault();
        void submit();
      }}
    >
      <WorkspaceHeader className="shrink-0">
        <div className="flex items-center gap-2">
          <Text as="h2" className="flex-1" size="sm" weight="medium">
            {editor.kind === "create" ? "New event" : "Event details"}
          </Text>
          {dirty ? (
            <Text size="caption" tone="muted">
              Unsaved
            </Text>
          ) : null}
          <IconButtonTooltip label="Close event details">
            <Button
              chrome="toolbar"
              aria-label="Close event details"
              disabled={pending}
              onClick={onClose}
              size="icon-sm"
              variant="ghost"
            >
              <Icon aria-hidden icon={Cancel01Icon} />
            </Button>
          </IconButtonTooltip>
        </div>
      </WorkspaceHeader>
      <div className="mb-2 min-h-0 flex-1 scroll-fade-y overflow-y-auto">
        <fieldset className="min-w-0 space-y-5 px-4 py-1" disabled={pending}>
          {state.problem ? (
            <p className="py-2 text-body-sm text-destructive" role="alert">
              {state.problem}
            </p>
          ) : null}
          {state.conflict ? (
            <Surface variant="section">
              <div className="space-y-3">
                <Button
                  onClick={() => {
                    void reviewLatest();
                  }}
                  pending={state.reviewing}
                  size="sm"
                  variant="secondary"
                >
                  Review latest event
                </Button>
                {state.reviewed && latestValues && merge ? (
                  <div className="space-y-3">
                    <Text as="p" size="sm">
                      Changes you made will be combined with the latest event.
                      {merge.conflicts.length > 0
                        ? " Choose which value to keep for each field below."
                        : ""}
                    </Text>
                    {merge.conflicts.map(({ label, draft, latest }) => (
                      <Field key={label}>
                        <FieldLabel
                          htmlFor={`calendar-merge-${label.replaceAll(" ", "-")}`}
                        >
                          {label}
                        </FieldLabel>
                        <Text
                          as="p"
                          className="wrap-anywhere whitespace-pre-wrap"
                          size="sm"
                        >
                          Your draft: {draft}
                        </Text>
                        <Text
                          as="p"
                          className="wrap-anywhere whitespace-pre-wrap"
                          size="sm"
                        >
                          Latest: {latest}
                        </Text>
                        <Select
                          items={[
                            { label: "Keep my change", value: "draft" },
                            { label: "Use latest change", value: "latest" },
                          ]}
                          onValueChange={(choice) => {
                            if (choice === "draft" || choice === "latest") {
                              setMergeChoices((current) => ({
                                ...current,
                                [label]: choice,
                              }));
                            }
                          }}
                          value={mergeChoices[label] ?? null}
                        >
                          <SelectTrigger
                            id={`calendar-merge-${label.replaceAll(" ", "-")}`}
                          >
                            <SelectValue placeholder="Choose a value" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="draft">
                              Keep my change
                            </SelectItem>
                            <SelectItem value="latest">
                              Use latest change
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>
                    ))}
                    <Button
                      disabled={merge.conflicts.some(
                        ({ label }) => !mergeChoices[label]
                      )}
                      onClick={() => {
                        store.setState((current) => ({
                          ...current,
                          baseEvent: current.reviewed ?? current.baseEvent,
                          conflict: false,
                          initialValues: latestValues,
                          problem: "",
                          reviewed: null,
                          values: merge.values,
                        }));
                      }}
                      size="sm"
                    >
                      Apply reviewed changes
                    </Button>
                  </div>
                ) : null}
              </div>
            </Surface>
          ) : null}
          <fieldset aria-label="Event and time" className="@container min-w-0">
            <div className="flex flex-col gap-4">
              <Field className="ml-6 w-auto">
                <FieldLabel className="sr-only" htmlFor="calendar-event-title">
                  Title
                </FieldLabel>
                <Input
                  aria-label="Event title"
                  chrome="ghost"
                  id="calendar-event-title"
                  maxLength={1000}
                  onChange={(changeEvent) => {
                    store.setState((current) => ({
                      ...current,
                      values: {
                        ...current.values,
                        title: changeEvent.target.value,
                      },
                    }));
                  }}
                  placeholder="Untitled event"
                  required
                  value={form.title}
                />
                {preview ||
                isOccurrence ||
                (editor.kind === "edit" && editor.scope === "series") ? (
                  <FieldDescription className="ml-2.5">
                    {description}
                  </FieldDescription>
                ) : null}
              </Field>
              {onScopeChange && editor.kind === "edit" ? (
                <Field className="ml-6 w-auto">
                  <FieldLabel className="ml-2.5" htmlFor="calendar-event-scope">
                    Apply changes to
                  </FieldLabel>
                  <Select
                    disabled={dirty || pending}
                    items={[
                      { label: "This event", value: "occurrence" },
                      { label: "Entire series", value: "series" },
                    ]}
                    onValueChange={(value) => {
                      if (value === "occurrence" || value === "series") {
                        void onScopeChange(value);
                      }
                    }}
                    value={editor.scope}
                  >
                    <SelectTrigger id="calendar-event-scope" variant="ghost">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="occurrence">This event</SelectItem>
                      <SelectItem value="series">Entire series</SelectItem>
                    </SelectContent>
                  </Select>
                  {dirty ? (
                    <FieldDescription className="ml-2.5">
                      Save or cancel your changes before switching.
                    </FieldDescription>
                  ) : null}
                </Field>
              ) : null}
              {proposalTime ? (
                <Text className="ml-8.5" tone="muted">
                  {new Intl.DateTimeFormat(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone: proposalTime.timeZone,
                  }).format(new Date(proposalTime.start))}
                  {", "}
                  {proposalTime.timeZone}. The agreed time and duration are
                  fixed.
                </Text>
              ) : (
                <div className="space-y-1">
                  <label
                    className="flex cursor-default items-center gap-2 py-1 text-body-sm"
                    htmlFor="calendar-event-all-day"
                  >
                    <Checkbox
                      disabled={pending}
                      id="calendar-event-all-day"
                      checked={form.allDay}
                      onCheckedChange={(checked) => {
                        store.setState((current) => ({
                          ...current,
                          values: { ...current.values, allDay: checked },
                        }));
                      }}
                    >
                      <CheckboxIndicator />
                    </Checkbox>
                    <span className="ml-2.5">All day</span>
                  </label>
                  <div className="grid grid-cols-[1rem_minmax(0,1fr)] items-start gap-x-2 gap-y-1 @min-[18rem]:grid-cols-[1rem_minmax(0,1fr)_auto_minmax(0,1fr)]">
                    <Icon className="mt-2" icon={Calendar03Icon} tone="muted" />
                    <Field className="min-w-0">
                      <FieldLabel
                        className="sr-only"
                        htmlFor="calendar-event-start-date"
                      >
                        Starts
                      </FieldLabel>
                      <DatePicker
                        chrome="ghost"
                        id="calendar-event-start-date"
                        onValueChange={(value) => {
                          store.setState((current) => ({
                            ...current,
                            values: {
                              ...current.values,
                              startDate: value,
                            },
                          }));
                        }}
                        required
                        disabled={pending}
                        value={form.startDate}
                      />
                    </Field>
                    <Icon
                      className="mt-2.5"
                      icon={ArrowRight01Icon}
                      size={12}
                      tone="muted"
                    />
                    <Field className="min-w-0">
                      <FieldLabel
                        className="sr-only"
                        htmlFor="calendar-event-end-date"
                      >
                        Ends
                      </FieldLabel>
                      <DatePicker
                        chrome="ghost"
                        id="calendar-event-end-date"
                        min={form.startDate}
                        onValueChange={(value) => {
                          store.setState((current) => ({
                            ...current,
                            values: {
                              ...current.values,
                              endDate: value,
                            },
                          }));
                        }}
                        required
                        disabled={pending}
                        value={form.endDate}
                      />
                      {form.allDay ? (
                        <FieldDescription className="ml-2.5">
                          Includes this date.
                        </FieldDescription>
                      ) : null}
                    </Field>
                    {form.allDay ? null : (
                      <>
                        <Icon
                          className="mt-2"
                          icon={Clock01Icon}
                          tone="muted"
                        />
                        <Field className="min-w-0">
                          <FieldLabel
                            className="sr-only"
                            htmlFor="calendar-event-start-time"
                          >
                            Start time
                          </FieldLabel>
                          <TimePicker
                            chrome="ghost"
                            id="calendar-event-start-time"
                            onValueChange={(value) => {
                              store.setState((current) => ({
                                ...current,
                                values: {
                                  ...current.values,
                                  startTime: value,
                                },
                              }));
                            }}
                            required
                            disabled={pending}
                            value={form.startTime}
                          />
                          {startOffset ? (
                            <FieldDescription className="ml-2.5">
                              UTC{startOffset}
                            </FieldDescription>
                          ) : null}
                        </Field>
                        <Icon
                          className="mt-2.5"
                          icon={ArrowRight01Icon}
                          size={12}
                          tone="muted"
                        />
                        <Field className="min-w-0">
                          <FieldLabel
                            className="sr-only"
                            htmlFor="calendar-event-end-time"
                          >
                            End time
                          </FieldLabel>
                          <TimePicker
                            chrome="ghost"
                            id="calendar-event-end-time"
                            onValueChange={(value) => {
                              store.setState((current) => ({
                                ...current,
                                values: {
                                  ...current.values,
                                  endTime: value,
                                },
                              }));
                            }}
                            required
                            disabled={pending}
                            value={form.endTime}
                          />
                          {endOffset ? (
                            <FieldDescription className="ml-2.5">
                              UTC{endOffset}
                            </FieldDescription>
                          ) : null}
                        </Field>
                      </>
                    )}
                  </div>
                  {form.allDay ? null : (
                    <Field>
                      <div className="grid min-h-8 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2">
                        <Icon icon={Globe02Icon} tone="muted" />
                        <FieldLabel
                          className="sr-only"
                          htmlFor="calendar-event-time-zone"
                        >
                          Time zone
                        </FieldLabel>
                        <CalendarTimeZonePicker
                          aria-label="Event time zone"
                          disabled={pending}
                          id="calendar-event-time-zone"
                          onValueChange={(value) => {
                            store.setState((current) => ({
                              ...current,
                              values: { ...current.values, timeZone: value },
                            }));
                          }}
                          value={form.timeZone}
                          variant="ghost"
                        />
                      </div>
                    </Field>
                  )}
                  {isOccurrence ? null : (
                    <CalendarEventRecurrence
                      allDay={form.allDay}
                      disabled={pending}
                      onChange={(recurrence) => {
                        store.setState((current) => ({
                          ...current,
                          values: { ...current.values, recurrence },
                        }));
                      }}
                      startDate={form.startDate}
                      timeZone={form.timeZone}
                      value={form.recurrence}
                    />
                  )}
                  {previewIssue ? (
                    <Text
                      aria-live="polite"
                      className="ml-8.5"
                      size="caption"
                      tone="muted"
                    >
                      {previewIssue}
                    </Text>
                  ) : null}
                </div>
              )}
            </div>
          </fieldset>
          <fieldset aria-label="Guests and location" className="min-w-0">
            <div className="flex flex-col gap-1">
              {proposedGuests ? (
                <div className="ml-8.5 space-y-2">
                  <Text as="p" className="wrap-anywhere" size="sm">
                    Reply recipients: {proposedGuests}
                  </Text>
                  {!isOutlook && form.attendees.trim() === "" ? (
                    <Button
                      onClick={() => {
                        store.setState((current) => ({
                          ...current,
                          values: {
                            ...current.values,
                            attendees: proposedGuests,
                          },
                        }));
                      }}
                      size="sm"
                      variant="secondary"
                    >
                      Add reply recipients as guests
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {isOutlook ? (
                <Text className="ml-8.5" tone="muted">
                  Use Outlook to add guests and send invitations.
                </Text>
              ) : (
                <CalendarEventGuests
                  attendees={baseEvent?.attendees}
                  disabled={pending}
                  onChange={(attendees) => {
                    store.setState((current) => ({
                      ...current,
                      values: { ...current.values, attendees },
                    }));
                  }}
                  onOptionalGuestEmailsChange={(optionalGuestEmails) => {
                    store.setState((current) => ({
                      ...current,
                      values: { ...current.values, optionalGuestEmails },
                    }));
                  }}
                  optionalGuestEmails={form.optionalGuestEmails}
                  preview={preview}
                  value={form.attendees}
                />
              )}
              {usesSilentGuestWrites ? (
                <Text className="ml-8.5" tone="muted">
                  Saving here skips guest invitations and updates.
                </Text>
              ) : null}
              {baseEvent?.organizer &&
              !baseEvent.attendees.some((guest) => guest.organizer) ? (
                <div className="ml-6 space-y-1 pl-2.5">
                  <Text size="caption" tone="muted">
                    Organizer
                  </Text>
                  <Text as="p" size="sm">
                    {baseEvent.organizer.name ??
                      baseEvent.organizer.email ??
                      (baseEvent.organizer.self ? "You" : "Event organizer")}
                  </Text>
                </div>
              ) : null}
              {baseEvent?.permissions.respond === true && self && onRespond ? (
                <Field className="ml-8.5 w-auto">
                  <FieldLabel>Your response</FieldLabel>
                  <div className="flex gap-2">
                    {(
                      [
                        { label: "No", value: "declined" },
                        { label: "Maybe", value: "tentative" },
                        { label: "Yes", value: "accepted" },
                      ] as const
                    ).map((response) => (
                      <Button
                        aria-pressed={self.response === response.value}
                        disabled={pending || dirty}
                        key={response.value}
                        onClick={() => {
                          void respond(response.value);
                        }}
                        size="sm"
                        variant="option"
                      >
                        {response.label}
                      </Button>
                    ))}
                  </div>
                </Field>
              ) : null}
              <CalendarEventLocation
                disabled={pending}
                onValueChange={(location) => {
                  store.setState((current) => ({
                    ...current,
                    values: { ...current.values, location },
                  }));
                }}
                suggestions={locationSuggestions}
                value={form.location}
              />
              <div className="flex items-start gap-2">
                <span className="flex h-9 items-center">
                  <Icon icon={TextAlignLeftIcon} tone="muted" />
                </span>
                <Field className="ml-2.5">
                  <FieldLabel
                    className="sr-only"
                    htmlFor="calendar-event-description"
                  >
                    Description
                  </FieldLabel>
                  <Textarea
                    variant="prompt"
                    rows={1}
                    disabled={meetingDetailsLocked}
                    id="calendar-event-description"
                    maxLength={50_000}
                    onChange={(event) => {
                      store.setState((current) => ({
                        ...current,
                        values: {
                          ...current.values,
                          description: event.target.value,
                        },
                      }));
                    }}
                    placeholder="Add description"
                    value={form.description}
                  />
                  {meetingDetailsLocked ? (
                    <FieldDescription>
                      Use Outlook to change the description or meeting link.
                    </FieldDescription>
                  ) : null}
                  {baseEvent?.meetingPending === true ? (
                    <FieldDescription>
                      The meeting link is unavailable.
                    </FieldDescription>
                  ) : null}
                </Field>
              </div>
            </div>
          </fieldset>
          <fieldset aria-label="Calendar and notifications" className="min-w-0">
            <div className="flex flex-col gap-1">
              <Field>
                <div className="grid min-h-8 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2">
                  <Icon icon={Calendar03Icon} tone="muted" />
                  <FieldLabel
                    className="sr-only"
                    htmlFor="calendar-event-calendar"
                  >
                    Calendar
                  </FieldLabel>
                  {editor.kind === "edit" ? (
                    <Text className="ml-2.5" size="sm">
                      {selectedCalendar?.name ?? "Calendar"}
                    </Text>
                  ) : (
                    <Select
                      disabled={pending}
                      items={calendarOptions}
                      onValueChange={(value) => {
                        if (value) {
                          const nextCalendar = calendars.find(
                            (calendar) => getCalendarRefKey(calendar) === value
                          );
                          const nextIsOutlook =
                            accounts.find(
                              (account) =>
                                account.id === nextCalendar?.connectionId
                            )?.provider === "microsoft_calendar";
                          if (
                            (form.addMeeting &&
                              nextCalendar?.supportsMeetings !== true) ||
                            (nextIsOutlook &&
                              (form.attendees.trim() !== "" ||
                                form.color !== null ||
                                form.visibility === "public" ||
                                (form.reminderKind === "custom" &&
                                  (form.reminderItems.length > 1 ||
                                    form.reminderItems.some(
                                      (item) => item.method === "email"
                                    )))))
                          ) {
                            const problem =
                              "This calendar cannot save some of your event settings. Remove those settings before switching calendars.";
                            store.setState((current) => ({
                              ...current,
                              problem,
                            }));
                            toastError(
                              { message: problem, status: 400 },
                              { boundary: "calendar" }
                            );
                            return;
                          }
                          store.setState((current) => ({
                            ...current,
                            problem: "",
                            values: {
                              ...current.values,
                              calendarKey: value,
                              reminderItems:
                                nextIsOutlook &&
                                current.values.reminderKind !== "custom"
                                  ? current.values.reminderItems
                                      .slice(0, 1)
                                      .map((item) => ({
                                        ...item,
                                        method: "notification",
                                      }))
                                  : current.values.reminderItems,
                            },
                          }));
                        }
                      }}
                      value={form.calendarKey}
                    >
                      <SelectTrigger
                        id="calendar-event-calendar"
                        variant="ghost"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {calendarOptions.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              </Field>
              {editor.kind === "create" &&
              selectedCalendar &&
              onDefaultCalendarChange ? (
                <div className="ml-8.5">
                  {defaultCalendarKey === form.calendarKey ? (
                    <Text tone="muted">Default for new events</Text>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        onDefaultCalendarChange(form.calendarKey);
                      }}
                    >
                      Use as default for new events
                    </Button>
                  )}
                </div>
              ) : null}
              {isOutlook ? null : (
                <Field>
                  <div className="grid min-h-8 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2">
                    <Icon icon={PaintBoardIcon} tone="muted" />
                    <FieldLabel className="sr-only">Event color</FieldLabel>
                    <Popover>
                      <PopoverTrigger
                        aria-label="Event color"
                        className="justify-self-start"
                        disabled={pending}
                        render={<Button size="sm" variant="ghost" />}
                      >
                        <ColorSwatch
                          color={
                            form.color ??
                            selectedCalendar?.color ??
                            "var(--color-q-blue)"
                          }
                        />
                        {form.color ? "Custom color" : "Calendar default"}
                      </PopoverTrigger>
                      <PopoverContent align="start">
                        <PopoverTitle>Event color</PopoverTitle>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {[...colors].map((color) => (
                            <IconButtonTooltip
                              key={color}
                              label={`Use ${color}`}
                            >
                              <Button
                                aria-label={`Use ${color}`}
                                aria-pressed={
                                  form.color?.toLowerCase() === color
                                }
                                onClick={() => {
                                  store.setState((current) => ({
                                    ...current,
                                    values: { ...current.values, color },
                                  }));
                                }}
                                size="icon-sm"
                                variant="option"
                              >
                                <ColorSwatch
                                  color={color}
                                  shape="square"
                                  size="lg"
                                />
                              </Button>
                            </IconButtonTooltip>
                          ))}
                        </div>
                        {colorsQuery.isError ? (
                          <p className="mt-3 text-caption text-muted-fg">
                            Colors could not load.
                          </p>
                        ) : null}
                        <div className="mt-3">
                          <ActionFooter>
                            <Button
                              onClick={() => {
                                store.setState((current) => ({
                                  ...current,
                                  values: { ...current.values, color: null },
                                }));
                              }}
                              size="sm"
                              variant="secondary"
                            >
                              <ColorSwatch
                                color={
                                  selectedCalendar?.color ??
                                  "var(--color-q-blue)"
                                }
                              />
                              Calendar default
                            </Button>
                          </ActionFooter>
                        </div>
                      </PopoverContent>
                    </Popover>
                  </div>
                </Field>
              )}
              <CalendarEventReminders
                disabled={pending}
                singleNotification={isOutlook}
                allowDefault={!isOutlook || editor.kind === "create"}
                items={form.reminderItems}
                kind={form.reminderKind}
                onItemsChange={(reminderItems) => {
                  store.setState((current) => ({
                    ...current,
                    values: { ...current.values, reminderItems },
                  }));
                }}
                onKindChange={(reminderKind) => {
                  store.setState((current) => ({
                    ...current,
                    values: { ...current.values, reminderKind },
                  }));
                }}
              />
              <div className="space-y-1">
                <Field>
                  <div className="grid min-h-8 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2">
                    <Icon icon={Clock01Icon} tone="muted" />
                    <FieldLabel
                      className="sr-only"
                      htmlFor="calendar-event-availability"
                    >
                      Show as
                    </FieldLabel>
                    <Select
                      items={[
                        { label: "Busy", value: "busy" },
                        { label: "Free", value: "free" },
                      ]}
                      onValueChange={(value) => {
                        if (value === "busy" || value === "free") {
                          store.setState((current) => ({
                            ...current,
                            values: { ...current.values, availability: value },
                          }));
                        }
                      }}
                      value={form.availability}
                    >
                      <SelectTrigger
                        id="calendar-event-availability"
                        variant="ghost"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="busy">Busy</SelectItem>
                        <SelectItem value="free">Free</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </Field>
                <Field>
                  <div className="grid min-h-8 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2">
                    <Icon icon={SquareLock01Icon} tone="muted" />
                    <FieldLabel
                      className="sr-only"
                      htmlFor="calendar-event-visibility"
                    >
                      Visibility
                    </FieldLabel>
                    <Select
                      disabled={pending || isOccurrence}
                      items={visibilityOptions}
                      onValueChange={(value) => {
                        if (
                          value === "default" ||
                          value === "private" ||
                          (value === "public" && !isOutlook)
                        ) {
                          store.setState((current) => ({
                            ...current,
                            values: { ...current.values, visibility: value },
                          }));
                        }
                      }}
                      value={form.visibility}
                    >
                      <SelectTrigger
                        id="calendar-event-visibility"
                        variant="ghost"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {visibilityOptions.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </Field>
              </div>
            </div>
          </fieldset>
        </fieldset>
      </div>
      {dirty || editor.kind === "create" || onDelete ? (
        <footer className="shrink-0 p-4">
          <ActionFooter>
            {dirty || editor.kind === "create" ? (
              <Button
                disabled={pending}
                onClick={() => {
                  if (editor.kind === "create") {
                    (onCancel ?? onClose)();
                  } else {
                    store.setState((current) => {
                      const values = current.sourceEvent
                        ? createCalendarEventForm(
                            { ...editor, event: current.sourceEvent },
                            timeZone
                          )
                        : current.initialValues;
                      return {
                        ...current,
                        baseEvent: current.sourceEvent ?? current.baseEvent,
                        conflict: false,
                        initialValues: values,
                        problem: "",
                        reviewed: null,
                        values,
                      };
                    });
                  }
                }}
                variant="secondary"
              >
                Cancel
              </Button>
            ) : null}
            {onDelete ? (
              <Button
                disabled={pending}
                onClick={onDelete}
                variant="destructive"
              >
                Delete
              </Button>
            ) : null}
            {dirty || editor.kind === "create" ? (
              <Button
                disabled={!selectedCalendar || state.conflict}
                pending={pending}
                type="submit"
              >
                {editor.kind === "create" ? "Create event" : "Save changes"}
              </Button>
            ) : null}
          </ActionFooter>
        </footer>
      ) : null}
    </form>
  );
};
