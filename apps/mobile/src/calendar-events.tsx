import { useMutation, useQuery } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { useContext, useRef, useState } from "react";
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";

import {
  addDays,
  CalendarFormat,
  calendarDateKey,
  calendarEventQueryKey,
  calendarKey,
  calendarQueryKey,
  calendarTimeZone,
  dateAtMidnight,
  eventDayLabel,
  eventRef,
  startOfEvent,
} from "./calendar-data";
import type {
  CalendarEvent,
  CalendarResponse,
  CalendarSummary,
  CalendarTime,
} from "./calendar-data";
import type { MobileClient } from "./data";
import { DateField, Sheet } from "./schedule-controls";
import { Action, Icon, useColors } from "./ui";

type EventProps = {
  client: MobileClient;
  mailboxId: string;
  close: () => void;
  online: boolean;
};
type EditorMode =
  | { kind: "create"; start: Date }
  | { kind: "edit"; event: CalendarEvent };
const styles = StyleSheet.create({
  choice: {
    alignItems: "center",
    borderRadius: 13,
    flex: 1,
    justifyContent: "center",
    minHeight: 48,
  },
  content: { gap: 18, padding: 20 },
  field: {
    borderRadius: 14,
    fontSize: 16,
    minHeight: 50,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  footer: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  label: { fontSize: 14, lineHeight: 21 },
  row: { alignItems: "center", flexDirection: "row", gap: 12, minHeight: 44 },
  stretch: { flex: 1 },
  text: { fontSize: 16, lineHeight: 24 },
  title: { flex: 1, fontSize: 21, fontWeight: "600", lineHeight: 27 },
});
const answers: { label: string; value: CalendarResponse }[] = [
  { label: "No", value: "declined" },
  { label: "Maybe", value: "tentative" },
  { label: "Yes", value: "accepted" },
];

export const CalendarEventSheet = ({
  client,
  mailboxId,
  event,
  online,
  close,
  edit,
}: EventProps & {
  event: CalendarEvent;
  edit: (event: CalendarEvent) => void;
}) => {
  const colors = useColors();
  const queryKey = calendarEventQueryKey(mailboxId, event);
  const detail = useQuery({
    placeholderData: event,
    queryFn: async ({ signal }) =>
      await client.rpc.calendar.event(eventRef(event), { signal }),
    queryKey,
  });
  const current = detail.data ?? event;
  const response = useMutation({
    mutationFn: async (answer: CalendarResponse) =>
      await client.rpc.calendar.respond({
        ...eventRef(current),
        response: answer,
        version: current.version,
      }),
    mutationKey: [...queryKey, "respond"],
    onSuccess: async (result) => {
      if (result.event) {
        client.queryClient.setQueryData(queryKey, result.event);
      }
      await client.queryClient.invalidateQueries({
        queryKey: calendarQueryKey(mailboxId),
      });
    },
  });
  const guest = current.attendees.find((attendee) => attendee.self);
  const editable =
    online &&
    !detail.isError &&
    !response.isPending &&
    !detail.isPlaceholderData &&
    current.status !== "cancelled";
  const { clock } = useContext(CalendarFormat);
  const meeting = current.meetingUrl;
  const canJoin = meeting?.startsWith("https://") === true;
  const openMeeting = async () => {
    if (!meeting || !canJoin) {
      return;
    }
    try {
      await Linking.openURL(meeting);
    } catch {
      Alert.alert("Couldn’t open the meeting link.");
    }
  };
  return (
    <Sheet title={current.title} close={close} busy={response.isPending}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.text, { color: colors.muted }]}>
          {eventDayLabel(current, clock)}
        </Text>
        {detail.isError && (
          <Action
            secondary
            label="Retry loading event"
            onPress={() => void detail.refetch()}
          />
        )}
        {current.status === "cancelled" && (
          <Text style={{ color: colors.danger }}>Event canceled</Text>
        )}
        {current.permissions.respond && (
          <View style={styles.row}>
            {answers.map(({ value, label }) => {
              const selected = guest?.response === value;
              return (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  disabled={!editable || selected}
                  accessibilityState={{
                    disabled: !editable || selected,
                    selected,
                  }}
                  onPress={() => {
                    response.mutate(value);
                  }}
                  style={[
                    styles.choice,
                    {
                      backgroundColor: selected
                        ? colors.active
                        : colors.surface,
                    },
                  ]}
                >
                  <Text style={[styles.text, { color: colors.text }]}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
        {response.isError && (
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            Couldn’t update your response. Try again.
          </Text>
        )}
        {current.attendees.length > 0 && (
          <View style={styles.row}>
            <Icon name="Users" color={colors.muted} />
            <Text style={[styles.text, styles.stretch, { color: colors.text }]}>
              {current.attendees
                .map((person) => person.name || person.email)
                .join(", ")}
            </Text>
          </View>
        )}
        {current.location ? (
          <View style={styles.row}>
            <Icon name="MapPin" color={colors.muted} />
            <Text
              selectable
              style={[styles.text, styles.stretch, { color: colors.text }]}
            >
              {current.location}
            </Text>
          </View>
        ) : null}
        {current.description ? (
          <Text selectable style={[styles.text, { color: colors.text }]}>
            {current.description}
          </Text>
        ) : null}
        {current.meetingPending && (
          <Text style={[styles.label, { color: colors.muted }]}>
            The meeting link is being prepared.
          </Text>
        )}
      </ScrollView>
      <View style={styles.footer}>
        {current.permissions.edit && (
          <View style={styles.stretch}>
            <Action
              label="Edit"
              secondary={canJoin}
              disabled={!editable}
              onPress={() => {
                edit(current);
              }}
            />
          </View>
        )}
        {meeting && canJoin ? (
          <View style={styles.stretch}>
            <Action
              label="Join call"
              onPress={() => {
                void openMeeting();
              }}
            />
          </View>
        ) : null}
      </View>
    </Sheet>
  );
};

export const CalendarEditor = ({
  client,
  mailboxId,
  mode,
  calendars,
  close,
  saved,
  online,
}: EventProps & {
  mode: EditorMode;
  calendars: CalendarSummary[];
  saved: (event: CalendarEvent | undefined, date: Date) => void;
}) => {
  const colors = useColors();
  const original = mode.kind === "edit" ? mode.event : undefined;
  const operationId = useRef<string | null>(null);
  const [title, setTitle] = useState(original?.title ?? "");
  const [location, setLocation] = useState(original?.location ?? "");
  const [description, setDescription] = useState(original?.description ?? "");
  const [allDay, setAllDay] = useState(original?.time.kind === "all-day");
  const [start, setStart] = useState(() =>
    mode.kind === "edit" ? startOfEvent(mode.event.time) : mode.start
  );
  const [end, setEnd] = useState(() => {
    if (!original) {
      return new Date(start.getTime() + 3_600_000);
    }
    if (original.time.kind === "all-day") {
      return addDays(new Date(`${original.time.endDate}T00:00:00`), -1);
    }
    return new Date(original.time.end);
  });
  const [calendar, setCalendar] = useState(() =>
    original
      ? calendars.find(
          (candidate) => calendarKey(candidate) === calendarKey(original)
        )
      : calendars.at(0)
  );
  const [chooseCalendar, setChooseCalendar] = useState(false);
  const [addMeeting, setAddMeeting] = useState(false);
  const [guests, setGuests] = useState("");
  const timeZone = calendarTimeZone();
  const time: CalendarTime = allDay
    ? {
        endDate: calendarDateKey(addDays(end, 1)),
        kind: "all-day",
        startDate: calendarDateKey(start),
        timeZone: original?.time.timeZone ?? timeZone,
      }
    : {
        end: end.toISOString(),
        kind: "timed",
        start: start.toISOString(),
        timeZone: original?.time.timeZone ?? timeZone,
      };
  const validTime = allDay
    ? dateAtMidnight(start) <= dateAtMidnight(end)
    : start < end;
  const changedTime =
    original?.time.kind !== time.kind ||
    (original.time.kind === "all-day" &&
      time.kind === "all-day" &&
      (original.time.startDate !== time.startDate ||
        original.time.endDate !== time.endDate)) ||
    (original.time.kind === "timed" &&
      time.kind === "timed" &&
      (Date.parse(original.time.start) !== start.getTime() ||
        Date.parse(original.time.end) !== end.getTime()));
  const titleValue = title.trim();
  const changes = {
    ...(titleValue === original?.title ? {} : { title: titleValue }),
    ...(changedTime ? { time } : {}),
    ...(description === original?.description ? {} : { description }),
    ...(location === original?.location ? {} : { location }),
  };
  const submit = useMutation({
    mutationFn: async () => {
      if (original) {
        return await client.rpc.calendar.update({
          ...eventRef(original),
          changes,
          version: original.version,
        });
      }
      if (!calendar) {
        throw new Error("Choose a calendar.");
      }
      operationId.current ??= randomUUID();
      return await client.rpc.calendar.create({
        calendarId: calendar.calendarId,
        connectionId: calendar.connectionId,
        event: {
          addMeeting: calendar.supportsMeetings && addMeeting,
          attendees: [...new Set(guests.split(/[,;\s]+/u).filter(Boolean))].map(
            (email) => ({ email, optional: false })
          ),
          availability: "busy",
          description,
          location,
          recurrence: [],
          reminders: { kind: "default" },
          time,
          title: titleValue,
          visibility: "default",
        },
        operationId: operationId.current,
      });
    },
    mutationKey: [...calendarQueryKey(mailboxId), "save"],
    onSuccess: async (result) => {
      if (result.event) {
        client.queryClient.setQueryData(
          calendarEventQueryKey(mailboxId, result.event),
          result.event
        );
      }
      await client.queryClient.invalidateQueries({
        queryKey: calendarQueryKey(mailboxId),
      });
      saved(result.event, start);
    },
  });
  const field = [
    styles.field,
    { backgroundColor: colors.surface, color: colors.text },
  ];
  const changed = original
    ? Object.keys(changes).length > 0
    : Boolean(titleValue || location || description || guests);
  const cancel = () => {
    if (!changed) {
      close();
      return;
    }
    Alert.alert("Discard changes?", undefined, [
      { style: "cancel", text: "Keep editing" },
      { onPress: close, style: "destructive", text: "Discard" },
    ]);
  };
  return (
    <Sheet
      title={original ? "Edit event" : "New event"}
      busy={submit.isPending}
      close={cancel}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        {original?.recurringEventId ? (
          <Text style={[styles.label, { color: colors.muted }]}>
            Changes apply to this occurrence.
          </Text>
        ) : null}
        <TextInput
          value={title}
          onChangeText={setTitle}
          accessibilityLabel="Event title"
          placeholder="Event title"
          placeholderTextColor={colors.muted}
          maxLength={1000}
          style={[...field, styles.title, { flex: 0 }]}
        />
        <View>
          <DateField
            label="Starts"
            date={start}
            allDay={allDay}
            onChange={(value) => {
              const duration = end.getTime() - start.getTime();
              setStart(value);
              if (value >= end) {
                setEnd(
                  new Date(
                    value.getTime() + Math.max(duration, allDay ? 0 : 3_600_000)
                  )
                );
              }
            }}
          />
          <DateField
            label="Ends"
            date={end}
            allDay={allDay}
            onChange={setEnd}
          />
          <View style={styles.row}>
            <Text style={[styles.text, styles.stretch, { color: colors.text }]}>
              All day
            </Text>
            <Switch
              accessibilityLabel="All day"
              value={allDay}
              onValueChange={(value) => {
                setAllDay(value);
                if (!value && end <= start) {
                  setEnd(new Date(start.getTime() + 3_600_000));
                }
              }}
            />
          </View>
          {!validTime && (
            <Text style={{ color: colors.danger }}>
              Choose an end after the start.
            </Text>
          )}
          {!allDay && (
            <Text style={[styles.label, { color: colors.muted }]}>
              Times shown in {timeZone}
            </Text>
          )}
        </View>
        {calendar && (
          <Pressable
            accessibilityRole="button"
            disabled={Boolean(original)}
            style={styles.row}
            onPress={() => {
              setChooseCalendar(!chooseCalendar);
            }}
          >
            <Icon name="CalendarDays" color={calendar.color ?? colors.muted} />
            <Text style={[styles.text, styles.stretch, { color: colors.text }]}>
              {calendar.name}
              {calendar.name === calendar.accountLabel ? null : (
                <Text
                  style={{ color: colors.muted }}
                >{`\n${calendar.accountLabel}`}</Text>
              )}
            </Text>
            {!original && <Icon name="ChevronDown" />}
          </Pressable>
        )}
        {chooseCalendar &&
          calendars.map((candidate) => (
            <Pressable
              key={calendarKey(candidate)}
              accessibilityRole="button"
              style={styles.row}
              onPress={() => {
                setCalendar(candidate);
                setChooseCalendar(false);
                setAddMeeting(false);
              }}
            >
              <Text
                style={[styles.text, styles.stretch, { color: colors.text }]}
              >
                {candidate.name}
                {candidate.name === candidate.accountLabel ? null : (
                  <Text
                    style={{ color: colors.muted }}
                  >{`\n${candidate.accountLabel}`}</Text>
                )}
              </Text>
              {calendar && calendarKey(calendar) === calendarKey(candidate) && (
                <Icon name="Check" />
              )}
            </Pressable>
          ))}
        {!original && (
          <TextInput
            value={guests}
            onChangeText={setGuests}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Guests"
            placeholder="Guest email addresses"
            placeholderTextColor={colors.muted}
            style={field}
          />
        )}
        {guests.trim() ||
        original?.attendees.some((person) => !person.self) === true ? (
          <Text style={[styles.label, { color: colors.muted }]}>
            {calendar?.silentGuestUpdates === true
              ? "Saving here skips guest invitations and updates."
              : "Saving may notify guests."}
          </Text>
        ) : null}
        <TextInput
          value={location}
          onChangeText={setLocation}
          accessibilityLabel="Location"
          placeholder="Add a location"
          placeholderTextColor={colors.muted}
          maxLength={2000}
          style={field}
        />
        {!original && calendar?.supportsMeetings === true && (
          <View style={styles.row}>
            <Text style={[styles.text, styles.stretch, { color: colors.text }]}>
              Video call link
            </Text>
            <Switch
              accessibilityLabel="Video call link"
              value={addMeeting}
              onValueChange={setAddMeeting}
            />
          </View>
        )}
        {original?.permissions.editMeetingDetails !== false && (
          <TextInput
            multiline
            value={description}
            onChangeText={setDescription}
            accessibilityLabel="Description"
            placeholder="Description"
            placeholderTextColor={colors.muted}
            maxLength={50_000}
            style={field}
          />
        )}
        {!online && (
          <Text style={{ color: colors.muted }}>
            Reconnect to save this event.
          </Text>
        )}
        {submit.isError && (
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            Couldn’t save. Check the details or reopen the latest version of the
            event.
          </Text>
        )}
      </ScrollView>
      <View style={styles.footer}>
        <View style={styles.stretch}>
          <Action
            label="Cancel"
            secondary
            disabled={submit.isPending}
            onPress={cancel}
          />
        </View>
        <View style={styles.stretch}>
          <Action
            label={submit.isPending ? "Saving…" : "Save"}
            disabled={
              !online ||
              submit.isPending ||
              !titleValue ||
              !validTime ||
              !changed ||
              (!original && !calendar)
            }
            onPress={() => {
              submit.mutate();
            }}
          />
        </View>
      </View>
    </Sheet>
  );
};
