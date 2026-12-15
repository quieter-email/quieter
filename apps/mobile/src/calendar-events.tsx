import {
  Switch,
  Text,
  TextInput,
  Action,
  Icon,
  useColors,
} from "@quieter/ui-native";
import {
  skipToken,
  useMutation,
  useQuery,
  useIsMutating,
} from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { useContext, useImperativeHandle, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";

import {
  addDays,
  calendarEventQueries,
  CalendarFormat,
  calendarDateKey,
  calendarEventQueryKey,
  calendarKey,
  calendarQueryKey,
  calendarTimeZone,
  dateAtMidnight,
  eventTimeLabel,
  fullDay,
  eventRef,
  startOfEvent,
} from "./calendar-data";
import type {
  CalendarAccount,
  CalendarEvent,
  CalendarResponse,
  CalendarSummary,
  CalendarSources,
  CalendarTime,
} from "./calendar-data";
import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";
import { DateField, Sheet } from "./schedule-controls";
import { SettingsRow } from "./settings-components";
import { openWeb } from "./settings-links";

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
    borderRadius: 10,
    flex: 1,
    justifyContent: "center",
    minHeight: 44,
  },
  content: { gap: 20, paddingHorizontal: 20, paddingVertical: 16 },
  detail: { flex: 1, gap: 3 },
  draft: {
    borderRadius: 10,
    borderWidth: 2,
    paddingBottom: 10,
  },
  draftDescription: { paddingHorizontal: 14 },
  field: {
    borderRadius: 10,
    fontSize: 16,
    minHeight: 46,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  footer: {
    flexDirection: "row",
    gap: 10,
    paddingBottom: 4,
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  guests: { gap: 11 },
  label: { fontSize: 13, lineHeight: 19 },
  row: { alignItems: "center", flexDirection: "row", gap: 14, minHeight: 44 },
  stretch: { flex: 1 },
  text: { fontSize: 15, lineHeight: 23 },
  title: { fontSize: 18, fontWeight: "500", lineHeight: 24 },
});
const answers: { label: string; value: CalendarResponse }[] = [
  { label: "No", value: "declined" },
  { label: "Maybe", value: "tentative" },
  { label: "Yes", value: "accepted" },
];

export const CalendarAccess = ({
  client,
  mailboxId,
  issues,
  showConnect,
}: {
  client: MobileClient;
  mailboxId: string;
  issues: CalendarAccount[];
  showConnect: boolean;
}) => {
  const connect = (account?: CalendarAccount) => {
    // Permission changes happen in the browser. Refresh when the app regains focus.
    void client.queryClient.invalidateQueries({
      queryKey: calendarQueryKey(mailboxId),
      refetchType: "none",
    });
    if (account?.provider === "microsoft_calendar") {
      openWeb({ tab: "connectors" });
    } else if (account?.mailboxId) {
      openWeb({ mailboxId: account.mailboxId, tab: "mailboxes" });
    } else {
      openWeb({ tab: "mailboxes" });
    }
  };
  return (
    <>
      {issues.map((account) => (
        <SettingsRow
          key={account.id}
          external
          icon="CalendarDays"
          label={
            account.status === "needs-reconnect"
              ? "Reconnect calendar"
              : "Enable calendar"
          }
          subtitle={account.email ?? account.name}
          onPress={() => {
            connect(account);
          }}
        />
      ))}
      {showConnect && issues.length === 0 && (
        <SettingsRow
          external
          icon="CalendarDays"
          label="Connect a calendar"
          subtitle="Manage mailboxes on the web"
          onPress={() => {
            connect();
          }}
        />
      )}
    </>
  );
};

export type CalendarEventMode =
  | EditorMode
  | { kind: "event"; event: CalendarEvent; notice?: string };
type CalendarSaved = (event: CalendarEvent | undefined, date: Date) => void;

export const CalendarEventSheet = ({
  client,
  mailboxId,
  online,
  close,
  mode,
  sources,
  edit,
  saved,
  children,
}: EventProps & {
  mode: CalendarEventMode | { kind: "choose"; title: string };
  sources: CalendarSources;
  edit: (event: CalendarEvent) => void;
  saved: CalendarSaved;
  children?: ReactNode;
}) => {
  const cancelEditor = useRef<() => void>(null);
  const busy = useIsMutating({ mutationKey: calendarQueryKey(mailboxId) }) > 0;
  const event = mode.kind === "event" ? mode.event : undefined;
  const detail = useQuery({
    placeholderData: event,
    queryFn: event
      ? async ({ signal }) =>
          await client.rpc.calendar.event(eventRef(event), { signal })
      : skipToken,
    queryKey: event
      ? calendarEventQueryKey(mailboxId, event)
      : [...calendarQueryKey(mailboxId), "event", null],
  });
  let title: string;
  let content: ReactNode;
  if (mode.kind === "choose") {
    ({ title } = mode);
    content = children;
  } else if (mode.kind === "event") {
    const current = detail.data ?? mode.event;
    title = current.title || "Untitled event";
    content = (
      <CalendarDetails
        calendarName={
          sources.available.find(
            (calendar) => calendarKey(calendar) === calendarKey(current)
          )?.name
        }
        client={client}
        mailboxId={mailboxId}
        current={current}
        detail={detail}
        edit={edit}
        notice={mode.notice}
        online={online}
      />
    );
  } else {
    title = mode.kind === "edit" ? "Edit event" : "New event";
    content = (
      <CalendarEditor
        calendars={sources.writable}
        cancelRef={cancelEditor}
        client={client}
        close={close}
        mailboxId={mailboxId}
        mode={mode}
        online={online}
        saved={saved}
      />
    );
  }
  return (
    <Sheet
      title={title}
      busy={busy}
      close={() => {
        if (cancelEditor.current) {
          cancelEditor.current();
        } else {
          close();
        }
      }}
    >
      {content}
    </Sheet>
  );
};

const CalendarDetails = ({
  calendarName,
  client,
  mailboxId,
  current,
  detail,
  online,
  edit,
  notice,
}: Omit<EventProps, "close"> & {
  calendarName?: string;
  notice?: string;
  current: CalendarEvent;
  detail: UseQueryResult<CalendarEvent>;
  edit: (event: CalendarEvent) => void;
}) => {
  const colors = useColors();
  const queryKey = calendarEventQueryKey(mailboxId, current);
  const response = useMutation({
    mutationFn: async (answer: CalendarResponse) =>
      await client.rpc.calendar.respond({
        ...eventRef(current),
        response: answer,
        version: current.version,
      }),
    mutationKey: [...queryKey, "respond"],
    onSuccess: (result) => {
      if (result.event) {
        client.queryClient.setQueryData(queryKey, result.event);
      }
      void client.queryClient.invalidateQueries(calendarEventQueries(result));
    },
  });
  const guest = current.attendees.find((attendee) => attendee.self);
  const editable =
    online &&
    !detail.isFetching &&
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
    <>
      <ScrollView contentContainerStyle={styles.content}>
        {notice && (
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.text, { color: colors.accent }]}
          >
            {notice}
          </Text>
        )}
        <View style={styles.row}>
          <Icon name="Clock" size={17} color={colors.muted} />
          <View style={styles.detail}>
            <Text style={[styles.text, { color: colors.text }]}>
              {fullDay.format(startOfEvent(current.time))}
            </Text>
            <Text style={[styles.label, { color: colors.muted }]}>
              {eventTimeLabel(current, clock)}
            </Text>
          </View>
        </View>
        {calendarName ? (
          <View style={styles.row}>
            <Icon name="Calendar" size={17} color={colors.muted} />
            <Text style={[styles.text, styles.stretch, { color: colors.text }]}>
              {calendarName}
            </Text>
          </View>
        ) : null}
        {current.recurringEventId || current.recurrence.length > 0 ? (
          <Text style={[styles.label, { color: colors.muted }]}>
            {current.recurringEventId
              ? "Part of a recurring series"
              : "Recurring event"}
          </Text>
        ) : null}
        {current.reminders.kind === "custom" &&
          current.reminders.items.length > 0 && (
            <View style={styles.row}>
              <Icon name="Bell" color={colors.muted} size={17} />
              <Text
                style={[styles.text, styles.stretch, { color: colors.text }]}
              >
                {current.reminders.items
                  .map(({ method, minutesBefore }) => {
                    const channel =
                      method === "email" ? "Email" : "Notification";
                    return minutesBefore === 0
                      ? `${channel} at start`
                      : `${channel} ${minutesBefore} min before`;
                  })
                  .join("\n")}
              </Text>
            </View>
          )}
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
                        : colors.section,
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
            {mailErrorMessage(
              response.error,
              "Couldn’t update your response. Try again."
            )}
          </Text>
        )}
        {current.attendees.length > 0 && (
          <View style={styles.guests}>
            <Text
              style={[styles.label, { color: colors.muted }]}
              accessibilityRole="header"
            >
              Guests
            </Text>
            {current.attendees.map((person) => (
              <View style={styles.row} key={person.email}>
                <Icon name="UserRound" size={17} color={colors.muted} />
                <View style={styles.detail}>
                  <Text
                    selectable
                    style={[styles.text, { color: colors.text }]}
                  >
                    {person.name || person.email}
                  </Text>
                  {person.name && person.email !== person.name ? (
                    <Text
                      selectable
                      style={[styles.label, { color: colors.muted }]}
                    >
                      {person.email}
                    </Text>
                  ) : null}
                </View>
              </View>
            ))}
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
              icon="PenLine"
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
              icon="Video"
              label="Join call"
              onPress={() => {
                void openMeeting();
              }}
            />
          </View>
        ) : null}
      </View>
    </>
  );
};

const CalendarEditor = ({
  cancelRef,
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
  saved: CalendarSaved;
  cancelRef: Ref<() => void>;
}) => {
  const colors = useColors();
  const original = mode.kind === "edit" ? mode.event : undefined;
  const { clock } = useContext(CalendarFormat);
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
  const [selection, setSelection] = useState(() => {
    const target = original ?? calendars.at(0);
    const key = target && calendarKey(target);
    return { current: key, initial: key };
  });
  const calendar = calendars.find(
    (candidate) => calendarKey(candidate) === selection.current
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
    onSuccess: (result) => {
      if (result.event) {
        client.queryClient.setQueryData(
          calendarEventQueryKey(mailboxId, result.event),
          result.event
        );
      }
      void client.queryClient.invalidateQueries(calendarEventQueries(result));
      saved(result.event, start);
    },
  });
  const field = [
    styles.field,
    { backgroundColor: colors.section, color: colors.text },
  ];
  const changed =
    mode.kind === "edit"
      ? Object.keys(changes).length > 0
      : Boolean(
          titleValue ||
          location ||
          description ||
          guests ||
          addMeeting ||
          allDay ||
          start.getTime() !== mode.start.getTime() ||
          end.getTime() !== mode.start.getTime() + 3_600_000 ||
          selection.current !== selection.initial
        );
  const draft = !original || changed;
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
  useImperativeHandle(cancelRef, () => cancel);
  return (
    <>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        {original &&
        (original.recurringEventId || original.recurrence.length > 0) ? (
          <Text style={[styles.label, { color: colors.muted }]}>
            {original.recurringEventId
              ? "Changes apply to this occurrence."
              : "Changes apply to the series."}
          </Text>
        ) : null}
        <View
          style={[
            styles.draft,
            {
              borderColor:
                original?.colorOverride ?? calendar?.color ?? colors.accent,
              borderStyle: draft ? "dotted" : "solid",
            },
          ]}
        >
          <TextInput
            editable={!submit.isPending}
            value={title}
            onChangeText={setTitle}
            accessibilityLabel="Event title"
            placeholder="Event title"
            placeholderTextColor={colors.muted}
            maxLength={1000}
            style={[styles.field, styles.title, { color: colors.text }]}
          />
          <Text
            style={[
              styles.label,
              styles.draftDescription,
              { color: colors.muted },
            ]}
          >
            {draft ? "Unsaved, " : ""}
            {start.toLocaleDateString(undefined, {
              day: "numeric",
              month: "short",
            })}
            {validTime ? `, ${eventTimeLabel({ time }, clock)}` : ""}
          </Text>
        </View>
        <View>
          <DateField
            disabled={submit.isPending}
            label="Starts"
            date={start}
            allDay={allDay}
            onChange={(value) => {
              if (validTime && allDay) {
                const days =
                  (Date.parse(calendarDateKey(end)) -
                    Date.parse(calendarDateKey(start))) /
                  86_400_000;
                const moved = addDays(value, days);
                moved.setHours(end.getHours(), end.getMinutes());
                setEnd(moved);
              } else if (validTime) {
                setEnd(
                  new Date(value.getTime() + (end.getTime() - start.getTime()))
                );
              }
              setStart(value);
            }}
          />
          <DateField
            disabled={submit.isPending}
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
              disabled={submit.isPending}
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
            disabled={Boolean(original) || submit.isPending}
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
        {!calendar && (
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            Calendar no longer available.
          </Text>
        )}
        {(chooseCalendar || (!calendar && !original)) &&
          calendars.map((candidate) => (
            <Pressable
              key={calendarKey(candidate)}
              disabled={submit.isPending}
              accessibilityRole="button"
              style={styles.row}
              onPress={() => {
                setSelection({ ...selection, current: calendarKey(candidate) });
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
            editable={!submit.isPending}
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
          editable={!submit.isPending}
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
              disabled={submit.isPending}
              accessibilityLabel="Video call link"
              value={addMeeting}
              onValueChange={setAddMeeting}
            />
          </View>
        )}
        {original?.permissions.editMeetingDetails !== false && (
          <TextInput
            editable={!submit.isPending}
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
            {mailErrorMessage(
              submit.error,
              "Couldn’t save. Check the details or reopen the latest version of the event."
            )}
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
              !calendar
            }
            onPress={() => {
              submit.mutate();
            }}
          />
        </View>
      </View>
    </>
  );
};
