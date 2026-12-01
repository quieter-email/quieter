import type { CalendarEvent } from "@quieter/calendar";
import { createStore } from "@tanstack/react-store";

import { createCalendarEventForm } from "./calendar-event-form";
import type { CalendarEditor, CalendarEventForm } from "./calendar-event-form";

export type CalendarEventEditorState = {
  baseEvent: CalendarEvent | undefined;
  conflict: boolean;
  initialValues: CalendarEventForm;
  problem: string;
  reviewing: boolean;
  reviewed: CalendarEvent | null;
  sourceEvent: CalendarEvent | undefined;
  values: CalendarEventForm;
};

export const createCalendarEventEditorStore = (
  editor: CalendarEditor,
  timeZone: string
) => {
  const event = editor.kind === "edit" ? editor.event : undefined;
  const values = createCalendarEventForm(editor, timeZone);
  return createStore<CalendarEventEditorState>({
    baseEvent: event,
    conflict: false,
    initialValues: values,
    problem: "",
    reviewed: null,
    reviewing: false,
    sourceEvent: event,
    values,
  });
};

export const isCalendarEditorDirty = (state: CalendarEventEditorState) =>
  JSON.stringify(state.values) !== JSON.stringify(state.initialValues);

export const receiveCalendarEvent = ({
  editor,
  store,
  timeZone,
}: {
  editor: Extract<CalendarEditor, { kind: "edit" }>;
  store: ReturnType<typeof createCalendarEventEditorStore>;
  timeZone: string;
}) => {
  store.setState((current) => {
    if (current.sourceEvent === editor.event) {
      return current;
    }
    if (isCalendarEditorDirty(current)) {
      return { ...current, sourceEvent: editor.event };
    }
    const values = createCalendarEventForm(editor, timeZone);
    return {
      ...current,
      baseEvent: editor.event,
      conflict: false,
      initialValues: values,
      problem: "",
      reviewed: null,
      sourceEvent: editor.event,
      values,
    };
  });
};

const editableFields = {
  Availability: ["availability"],
  "Date and time": [
    "allDay",
    "startDate",
    "startTime",
    "endDate",
    "endTime",
    "timeZone",
  ],
  Description: ["description"],
  "Event color": ["color"],
  Guests: ["attendees", "optionalGuestEmails"],
  Location: ["location"],
  "Meeting link": ["addMeeting"],
  Reminders: ["reminderKind", "reminderItems"],
  Repeat: ["recurrence"],
  Title: ["title"],
  Visibility: ["visibility"],
} satisfies Record<string, (keyof CalendarEventForm)[]>;

const describeCalendarField = (label: string, form: CalendarEventForm) => {
  switch (label) {
    case "Date and time": {
      return form.allDay
        ? `${form.startDate} to ${form.endDate}, all day`
        : `${form.startDate} ${form.startTime} to ${form.endDate} ${form.endTime}, ${form.timeZone}`;
    }
    case "Guests": {
      return form.optionalGuestEmails.length > 0
        ? `${form.attendees} (Optional: ${form.optionalGuestEmails.join(", ")})`
        : form.attendees || "No guests";
    }
    case "Reminders": {
      if (form.reminderKind === "custom") {
        return form.reminderItems
          .map((item) => `${item.method}, ${item.minutesBefore} min before`)
          .join(", ");
      }
      return form.reminderKind === "default"
        ? "Default reminders"
        : "No reminders";
    }
    case "Meeting link": {
      return form.addMeeting ? "Included" : "No link";
    }
    case "Availability": {
      return form.availability;
    }
    case "Description": {
      return form.description || "No description";
    }
    case "Event color": {
      return form.color ?? "Calendar default";
    }
    case "Location": {
      return form.location || "No location";
    }
    case "Repeat": {
      return form.recurrence.join(", ") || "Does not repeat";
    }
    case "Title": {
      return form.title || "Untitled event";
    }
    case "Visibility": {
      return form.visibility;
    }
    default: {
      return "Empty";
    }
  }
};

export type CalendarMergeChoice = "draft" | "latest";

export const mergeCalendarEditorValues = ({
  base,
  draft,
  latest,
  choices,
}: {
  base: CalendarEventForm;
  draft: CalendarEventForm;
  latest: CalendarEventForm;
  choices: Readonly<Record<string, CalendarMergeChoice>>;
}) => {
  const values = { ...latest };
  const conflicts = Object.entries(editableFields).flatMap(([label, keys]) => {
    const baseValue = JSON.stringify(keys.map((key) => base[key]));
    const draftValue = JSON.stringify(keys.map((key) => draft[key]));
    const latestValue = JSON.stringify(keys.map((key) => latest[key]));
    if (draftValue === baseValue || draftValue === latestValue) {
      return [];
    }
    const conflicted = latestValue !== baseValue;
    if (!conflicted || choices[label] === "draft") {
      for (const key of keys) {
        Object.assign(values, { [key]: draft[key] });
      }
    }
    return conflicted
      ? [
          {
            draft: describeCalendarField(label, draft),
            label,
            latest: describeCalendarField(label, latest),
          },
        ]
      : [];
  });
  return { conflicts, values };
};
