import type { Reminder } from "@quieter/mail/reminders";
import { formatMessageListDate } from "@quieter/mail/thread-list";
import type { ThreadListEntry } from "@quieter/mail/thread-list";
import {
  Action,
  Avatar,
  Icon,
  IconButton,
  Text,
  TextInput,
  useColors,
} from "@quieter/ui-native";
import { useNetInfo } from "@react-native-community/netinfo";
import { useQuery } from "@tanstack/react-query";
import { useContext, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAgendaMail } from "./agenda-mail";
import {
  addDays,
  calendarDateKey,
  calendarFormat,
  CalendarFormat,
  calendarKey,
  calendarQueryKey,
  calendarTimeZone,
  dateAtMidnight,
  dayWithEvents,
  eventKey,
  eventTimeLabel,
  fullDay,
  useCalendarData,
} from "./calendar-data";
import type { CalendarEvent } from "./calendar-data";
import { CalendarEditor, CalendarEventSheet } from "./calendar-events";
import type { MobileClient } from "./data";
import { ReminderEditor, useReminderList, useReminderSave } from "./reminders";
import { Sheet } from "./schedule-controls";
import type { Mailbox } from "./sidebar";

type AgendaProps = {
  client: MobileClient;
  mailbox: Mailbox;
  visibility: ReadonlyMap<string, boolean>;
  repliesOnly: boolean;
  bottomInset: number;
  openDrawer: () => void;
  openCalendar: (date: Date) => void;
  openReminders: () => void;
  openInbox: () => void;
  openSearch: (text: string) => void;
  openThread: (threadId: string, queue: string[]) => void;
  openReplies: (entries: { threadId: string; messageId: string }[]) => void;
};

type AgendaSheet =
  | { kind: "event"; event: CalendarEvent }
  | { kind: "edit"; event: CalendarEvent }
  | { kind: "reminder"; date: Date; reminder?: Reminder }
  | { kind: "search"; text: string };

const Link = ({ label, onPress }: { label: string; onPress: () => void }) => {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
    >
      <Text
        numberOfLines={1}
        style={[styles.linkText, { color: colors.accent }]}
      >
        {label}
      </Text>
    </Pressable>
  );
};

const MailRow = ({
  date,
  thread,
  onPress,
  due,
}: {
  date: Date;
  thread: ThreadListEntry;
  onPress: () => void;
  due?: Reminder;
}) => {
  const scheme = useColorScheme() ?? "light";
  const colors = useColors();
  const { clock } = useContext(CalendarFormat);
  const { anchorMessage, participants, subject } = thread;
  const sender = participants[0].label;
  const timestamp = formatMessageListDate(
    anchorMessage,
    date,
    clock.resolvedOptions().hour12 === true ? "12h" : "24h"
  );
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.mail, pressed && styles.pressed]}
    >
      <Avatar
        label={sender}
        muted={false}
        uri={anchorMessage.senderAvatarUrls?.[scheme]}
      />
      <View style={styles.copy}>
        <Text numberOfLines={1} style={[styles.sender, { color: colors.text }]}>
          {sender}
        </Text>
        <Text numberOfLines={1} style={[styles.body, { color: colors.text }]}>
          {subject}
        </Text>
      </View>
      <Text
        style={[styles.caption, { color: due ? colors.accent : colors.muted }]}
      >
        {due ? `Due ${clock.format(Date.parse(due.dueAt))}` : timestamp}
      </Text>
    </Pressable>
  );
};

type Mail = ReturnType<typeof useAgendaMail>;

const MailStatus = ({ mail }: { mail: Mail }) => {
  const colors = useColors();
  if (mail.failed) {
    return (
      <Link
        label="Couldn’t load mail. Retry"
        onPress={() => {
          mail.refresh();
        }}
      />
    );
  }
  if (mail.loading) {
    return (
      <ActivityIndicator
        accessibilityLabel="Loading mail"
        color={colors.muted}
      />
    );
  }
  if (mail.hasNextPage) {
    return (
      <Link
        label="Check more mail for replies"
        onPress={() => {
          mail.loadMore();
        }}
      />
    );
  }
  if (mail.replies.length === 0) {
    return (
      <Text style={[styles.body, { color: colors.muted }]}>
        {mail.canReply
          ? "No replies waiting."
          : "You can’t reply from this mailbox."}
      </Text>
    );
  }
  return null;
};

const EventRow = ({
  event,
  onPress,
}: {
  event: CalendarEvent;
  onPress: () => void;
}) => {
  const colors = useColors();
  const { clock } = useContext(CalendarFormat);
  return (
    <Pressable
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      onPress={onPress}
    >
      <Icon name="CalendarDays" size={16} color={event.color ?? colors.muted} />
      <Text
        numberOfLines={2}
        style={[styles.body, styles.fill, { color: colors.text }]}
      >
        {event.title}
      </Text>
      <Text style={[styles.caption, { color: colors.muted }]}>
        {event.time.kind === "all-day"
          ? "All day"
          : clock.format(Date.parse(event.time.start))}
      </Text>
    </Pressable>
  );
};

const joinMeeting = async (url: string) => {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert("Couldn’t open the meeting link.");
  }
};

const NextMeeting = ({
  event,
  now,
  onPress,
}: {
  event: CalendarEvent;
  now: number;
  onPress: () => void;
}) => {
  const colors = useColors();
  const { clock } = useContext(CalendarFormat);
  if (event.time.kind !== "timed") {
    return null;
  }
  const minutes = Math.ceil((Date.parse(event.time.start) - now) / 60_000);
  let until = "In progress";
  if (minutes > 0) {
    until =
      minutes < 60
        ? `In ${minutes} min`
        : `In ${Math.floor(minutes / 60)} hr${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  }
  const link = event.meetingUrl;
  return (
    <View style={[styles.meeting, { backgroundColor: colors.section }]}>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [
          styles.row,
          styles.fill,
          pressed && styles.pressed,
        ]}
      >
        <Icon
          name={link ? "Video" : "CalendarDays"}
          size={16}
          color={colors.accent}
        />
        <View style={styles.copy}>
          <Text
            numberOfLines={2}
            style={[styles.sender, { color: colors.text }]}
          >
            {event.title}
          </Text>
          <Text style={[styles.caption, { color: colors.muted }]}>
            {until}, {eventTimeLabel(event, clock)}
          </Text>
        </View>
      </Pressable>
      {link?.startsWith("https://") === true && !event.meetingPending && (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Join meeting"
          style={({ pressed }) => [styles.join, pressed && styles.pressed]}
          onPress={() => {
            void joinMeeting(link);
          }}
        >
          <Text
            style={[
              styles.joinText,
              { backgroundColor: colors.control, color: colors.accent },
            ]}
          >
            Join
          </Text>
        </Pressable>
      )}
    </View>
  );
};

const Day = ({
  client,
  mailbox,
  mail,
  date,
  today,
  now,
  setDate,
  visibility,
  openCalendar,
  openInbox,
  openReminders,
  openThread,
  openSearch,
  openDrawer,
  startQueue,
  bottomInset,
}: AgendaProps & {
  date: Date;
  setDate: (date?: Date) => void;
  today: boolean;
  now: number;
  mail: Mail;
  startQueue: (index: number) => void;
}) => {
  const colors = useColors();
  const { clock } = useContext(CalendarFormat);
  const mailboxId = mailbox.id;
  const [sheet, setSheet] = useState<AgendaSheet>();
  const network = useNetInfo();
  const online =
    network.isConnected !== false && network.isInternetReachable !== false;
  const close = () => {
    setSheet(undefined);
  };
  const end = addDays(date, 1);
  const calendar = useCalendarData({
    client,
    end: end.toISOString(),
    mailboxId,
    search: "",
    start: date.toISOString(),
    timeZone: calendarTimeZone(),
    visibility,
  });
  const { events } = dayWithEvents(
    date,
    calendar.events.filter(
      (event) =>
        !event.attendees.some(
          (person) => person.self && person.response === "declined"
        )
    )
  );
  const upcoming = today
    ? events.filter(
        (event) =>
          event.time.kind === "timed" && Date.parse(event.time.end) > now
      )
    : [];
  const next =
    upcoming.find(
      (event) =>
        event.time.kind === "timed" &&
        Date.parse(event.time.start) <= now &&
        !event.meetingPending &&
        event.meetingUrl?.startsWith("https://") === true
    ) ?? upcoming.at(0);
  const reminders = useReminderList(client, mailboxId);
  const save = useReminderSave(client, mailboxId);
  const { fetchNextPage, hasNextPage, isFetching, isError } = reminders;
  // Active reminders are ordered by due time. Stop once this day is covered.
  const pages = reminders.data?.pages;
  const last = pages?.at(-1)?.items.at(-1);
  const moreDue =
    hasNextPage && (!last || Date.parse(last.dueAt) < end.getTime());
  const autoPage =
    moreDue && !isFetching && !isError && (pages?.length ?? 0) < 3
      ? pages?.length
      : undefined;
  useEffect(() => {
    if (autoPage !== undefined) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [autoPage, fetchNextPage]);
  const due = (reminders.data?.pages.flatMap((page) => page.items) ?? [])
    .filter((item) => {
      const time = Date.parse(item.dueAt);
      return (
        item.status === "active" &&
        time >= date.getTime() &&
        time < end.getTime()
      );
    })
    .toSorted(
      (a, b) =>
        Date.parse(a.dueAt) - Date.parse(b.dueAt) || a.id.localeCompare(b.id)
    );
  const add = () => {
    const morning = new Date(date);
    morning.setHours(9, 0, 0, 0);
    const dueAt =
      today && morning.getTime() <= now
        ? new Date(Math.min(now + 3_600_000, end.getTime() - 60_000))
        : morning;
    setSheet({ date: dueAt, kind: "reminder" });
  };
  const search = sheet?.kind === "search" ? sheet.text.trim() : "";
  const matches = events.filter((event) =>
    `${event.title} ${event.location ?? ""} ${event.description ?? ""}`
      .toLocaleLowerCase()
      .includes(search.toLocaleLowerCase())
  );
  const searchMail = () => {
    close();
    openSearch(search);
  };
  const openEvent = (event: CalendarEvent) => {
    setSheet({ event, kind: "event" });
  };
  const empty = [styles.body, { color: colors.muted }];
  const eventStatus = (count: number, searching = false) => {
    if (calendar.problem) {
      return (
        <Link
          label="Couldn’t load the full schedule. Retry"
          onPress={() => {
            calendar.retry();
          }}
        />
      );
    }
    if (count > 0) {
      return null;
    }
    const message = searching ? "No matching events." : "No events scheduled.";
    return (
      <Text style={empty}>
        {calendar.loading ? "Loading schedule…" : message}
      </Text>
    );
  };

  return (
    <>
      <View style={styles.header}>
        <IconButton name="Menu" label="Open sidebar" onPress={openDrawer} />
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: colors.text }]}
        >
          Today
        </Text>
        <IconButton
          name="Search"
          label="Search mail and events"
          onPress={() => {
            setSheet({ kind: "search", text: "" });
          }}
        />
      </View>
      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={mail.refreshing || reminders.isRefetching}
            onRefresh={() => {
              mail.refresh();
              void reminders.refetch();
              void client.queryClient.invalidateQueries({
                queryKey: calendarQueryKey(mailboxId),
              });
            }}
          />
        }
        contentContainerStyle={[
          styles.content,
          { paddingBottom: bottomInset + 20 },
        ]}
      >
        <View style={styles.date}>
          <Text
            accessibilityRole="header"
            style={[styles.dateText, { color: colors.text }]}
          >
            {fullDay.format(date)}
          </Text>
          {!today && (
            <Link
              label="Today"
              onPress={() => {
                setDate();
              }}
            />
          )}
          <IconButton
            label="Previous day"
            name="ChevronLeft"
            onPress={() => {
              setDate(addDays(date, -1));
            }}
          />
          <IconButton
            label="Next day"
            name="ChevronRight"
            onPress={() => {
              setDate(addDays(date, 1));
            }}
          />
        </View>
        {next && (
          <NextMeeting
            event={next}
            now={now}
            onPress={() => {
              openEvent(next);
            }}
          />
        )}
        <View style={styles.section}>
          <View style={styles.row}>
            <Text
              accessibilityRole="header"
              style={[styles.sectionTitle, { color: colors.text }]}
            >
              Needs a reply
            </Text>
            {mail.replies.length > 0 && (
              <Link
                label="Open replies"
                onPress={() => {
                  startQueue(0);
                }}
              />
            )}
          </View>
          {mail.replies.slice(0, 3).map(({ thread }, index) => (
            <MailRow
              date={date}
              key={thread.threadId}
              thread={thread}
              due={due.find(
                ({ target }) =>
                  target.kind === "thread" &&
                  target.threadId === thread.threadId
              )}
              onPress={() => {
                startQueue(index);
              }}
            />
          ))}
          <MailStatus mail={mail} />
        </View>
        <View style={styles.section}>
          <View style={styles.row}>
            <Text
              accessibilityRole="header"
              style={[styles.sectionTitle, { color: colors.text }]}
            >
              Schedule
            </Text>
            <Link
              label="Calendar"
              onPress={() => {
                openCalendar(date);
              }}
            />
          </View>
          {eventStatus(events.length)}
          {events.map((event) => (
            <EventRow
              key={eventKey(event)}
              event={event}
              onPress={() => {
                openEvent(event);
              }}
            />
          ))}
        </View>
        <View style={styles.following}>
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open reminders"
              style={[styles.fill, styles.link]}
              onPress={openReminders}
            >
              <Text style={[styles.sender, { color: colors.text }]}>
                Reminders
              </Text>
            </Pressable>
            <Link label="+ Add" onPress={add} />
          </View>
          {isError && (
            <Link
              label="Couldn’t load reminders. Retry"
              onPress={() => {
                void reminders.refetch();
              }}
            />
          )}
          {!isError && due.length === 0 && (!moreDue || isFetching) && (
            <Text style={empty}>
              {reminders.isPending || moreDue
                ? "Loading reminders…"
                : "No reminders due."}
            </Text>
          )}
          {due.map((reminder) => {
            const { target } = reminder;
            const sender =
              target.kind === "thread"
                ? mail.threads.find(
                    ({ thread }) =>
                      thread.threadId === target.threadId &&
                      thread.anchorMessage.id === target.anchorMessageId
                  )?.thread.participants[0].label
                : undefined;
            return (
              <View key={reminder.id} style={styles.reminder}>
                <IconButton
                  name="Circle"
                  color={colors.muted}
                  label={`Complete ${reminder.title}`}
                  disabled={save.isPending}
                  onPress={() => {
                    save.mutate({
                      command: { kind: "complete" },
                      expectedVersion: reminder.version,
                      mailboxId,
                      reminderId: reminder.id,
                    });
                  }}
                />
                <Pressable
                  onPress={() => {
                    setSheet({
                      date: new Date(reminder.dueAt),
                      kind: "reminder",
                      reminder,
                    });
                  }}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.row,
                    styles.fill,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.copy}>
                    <Text style={[styles.body, { color: colors.text }]}>
                      {reminder.title}
                    </Text>
                    {sender && (
                      <Text
                        numberOfLines={1}
                        style={[styles.caption, { color: colors.muted }]}
                      >
                        {sender}
                      </Text>
                    )}
                  </View>
                  <Text style={[styles.caption, { color: colors.muted }]}>
                    {clock.format(Date.parse(reminder.dueAt))}
                  </Text>
                </Pressable>
              </View>
            );
          })}
          {moreDue && !isError && autoPage === undefined && !isFetching && (
            <Link
              label="Load more reminders"
              onPress={() => {
                void fetchNextPage({ cancelRefetch: false });
              }}
            />
          )}
        </View>
        <View style={styles.following}>
          <View style={styles.row}>
            <Text
              accessibilityRole="header"
              style={[styles.sectionTitle, { color: colors.text }]}
            >
              Other mail
            </Text>
            <Link label="Inbox" onPress={openInbox} />
          </View>
          {!mail.failed &&
            !mail.loading &&
            !mail.hasNextPage &&
            !mail.other.length && <Text style={empty}>No other mail.</Text>}
          {mail.other.slice(0, 4).map(({ thread }) => (
            <MailRow
              date={date}
              key={thread.threadId}
              thread={thread}
              onPress={() => {
                openThread(
                  thread.threadId,
                  mail.other.map((row) => row.thread.threadId)
                );
              }}
            />
          ))}
        </View>
      </ScrollView>
      {sheet?.kind === "search" && (
        <Sheet title="Search mail and events" close={close}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.search}
          >
            <TextInput
              value={sheet.text}
              onChangeText={(text) => {
                setSheet({ kind: "search", text });
              }}
              style={[
                styles.input,
                { backgroundColor: colors.section, color: colors.text },
              ]}
              autoCapitalize="none"
              accessibilityLabel="Search mail and events"
              placeholder="Search mail and events"
              placeholderTextColor={colors.muted}
              returnKeyType="search"
              onSubmitEditing={searchMail}
            />
            <Action
              secondary
              label={search ? `Search mail for “${search}”` : "Search all mail"}
              onPress={searchMail}
            />
            <Text style={[styles.caption, { color: colors.muted }]}>
              Events on {fullDay.format(date)}
            </Text>
            {eventStatus(matches.length, !!search)}
            {matches.map((event) => (
              <EventRow
                key={eventKey(event)}
                event={event}
                onPress={() => {
                  openEvent(event);
                }}
              />
            ))}
          </ScrollView>
        </Sheet>
      )}
      {sheet?.kind === "event" && (
        <CalendarEventSheet
          client={client}
          mailboxId={mailboxId}
          event={sheet.event}
          online={online}
          close={close}
          calendarName={
            calendar.available.find(
              (item) => calendarKey(item) === calendarKey(sheet.event)
            )?.name
          }
          edit={(event) => {
            setSheet({ event, kind: "edit" });
          }}
        />
      )}
      {sheet?.kind === "edit" && (
        <CalendarEditor
          client={client}
          mailboxId={mailboxId}
          mode={sheet}
          online={online}
          calendars={calendar.available.filter(
            ({ access }) => access === "owner" || access === "write"
          )}
          close={() => {
            openEvent(sheet.event);
          }}
          saved={(event, day) => {
            setDate(dateAtMidnight(day));
            if (event) {
              openEvent(event);
            } else {
              close();
            }
          }}
        />
      )}
      {sheet?.kind === "reminder" && (
        <ReminderEditor
          client={client}
          mailboxId={mailboxId}
          reminder={sheet.reminder}
          date={sheet.date}
          close={close}
          openMessage={(threadId) => {
            openThread(threadId, []);
          }}
        />
      )}
    </>
  );
};

export const Agenda = (props: AgendaProps) => {
  const { mailbox, client, openReplies, repliesOnly, openDrawer, bottomInset } =
    props;
  const colors = useColors();
  const [selected, setSelected] = useState<Date>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const interval = setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      clearInterval(interval);
    };
  }, []);
  const current = dateAtMidnight(new Date(now));
  const date = repliesOnly ? current : (selected ?? current);
  const today = calendarDateKey(date) === calendarDateKey(current);
  const preferences = useQuery(
    client.orpc.accountPreferences.get.queryOptions()
  );
  const format = useMemo(
    () =>
      calendarFormat(
        preferences.data?.weekStartsOn ?? 1,
        preferences.data ? preferences.data.timeFormat === "12h" : undefined
      ),
    [preferences.data]
  );
  const mail = useAgendaMail(
    client,
    mailbox,
    today,
    date.getTime(),
    addDays(date, 1).getTime()
  );
  const startQueue = (index: number) => {
    const entries = [
      ...mail.replies.slice(index),
      ...mail.replies.slice(0, index),
    ];
    if (entries.length) {
      openReplies(
        entries.map(({ thread }) => ({
          messageId: thread.anchorMessage.id,
          threadId: thread.threadId,
        }))
      );
    }
  };
  return (
    <CalendarFormat value={format}>
      <SafeAreaView
        edges={["top", "left", "right"]}
        style={[styles.fill, { backgroundColor: colors.background }]}
      >
        {repliesOnly ? (
          <>
            <View style={styles.header}>
              <IconButton
                name="Menu"
                label="Open sidebar"
                onPress={openDrawer}
              />
              <Text
                accessibilityRole="header"
                style={[styles.title, { color: colors.text }]}
              >
                Reply First
              </Text>
              <IconButton
                name="Search"
                label="Search mail"
                onPress={() => {
                  props.openSearch("");
                }}
              />
            </View>
            <FlatList
              data={mail.replies}
              keyExtractor={({ thread }) => thread.threadId}
              refreshing={mail.refreshing}
              onRefresh={() => {
                mail.refresh();
              }}
              contentContainerStyle={[
                styles.content,
                { paddingBottom: bottomInset + 20 },
              ]}
              ListHeaderComponent={
                <View style={styles.row}>
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>
                    Needs a reply
                    {mail.replies.length > 0
                      ? `  ${mail.replies.length}${mail.hasNextPage ? "+" : ""}`
                      : ""}
                  </Text>
                  {mail.replies.length > 0 && (
                    <Action
                      label="Start"
                      icon="Reply"
                      onPress={() => {
                        startQueue(0);
                      }}
                    />
                  )}
                </View>
              }
              ListFooterComponent={<MailStatus mail={mail} />}
              renderItem={({ item, index }) => (
                <MailRow
                  date={date}
                  thread={item.thread}
                  onPress={() => {
                    startQueue(index);
                  }}
                />
              )}
            />
          </>
        ) : (
          <Day
            {...props}
            date={date}
            now={now}
            today={today}
            mail={mail}
            setDate={setSelected}
            startQueue={startQueue}
          />
        )}
      </SafeAreaView>
    </CalendarFormat>
  );
};

const styles = StyleSheet.create({
  body: { fontSize: 14, lineHeight: 20 },
  caption: { fontSize: 13, lineHeight: 18 },
  content: { paddingHorizontal: 20, paddingTop: 4 },
  copy: { flex: 1, gap: 2 },
  date: {
    alignItems: "center",
    flexDirection: "row",
    marginRight: -12,
    minHeight: 48,
  },
  dateText: { flex: 1, fontSize: 18, fontWeight: "500", lineHeight: 24 },
  fill: { flex: 1 },
  following: { marginTop: 6 },
  header: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 56,
    paddingHorizontal: 5,
  },
  input: {
    borderRadius: 10,
    fontSize: 16,
    minHeight: 46,
    paddingHorizontal: 12,
  },
  join: { justifyContent: "center", minHeight: 48 },
  joinText: {
    borderRadius: 9,
    fontSize: 13,
    fontWeight: "500",
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  link: { justifyContent: "center", minHeight: 48 },
  linkText: { fontSize: 14, fontWeight: "500", lineHeight: 20 },
  mail: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    minHeight: 64,
    paddingVertical: 10,
  },
  meeting: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 12,
    minHeight: 70,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  pressed: { opacity: 0.6 },
  reminder: { alignItems: "center", flexDirection: "row", marginLeft: -16 },
  row: { alignItems: "center", flexDirection: "row", gap: 12, minHeight: 48 },
  search: { gap: 10, paddingHorizontal: 20, paddingVertical: 12 },
  section: { marginTop: 12 },
  sectionTitle: { flex: 1, fontSize: 15, fontWeight: "500", lineHeight: 21 },
  sender: { fontSize: 15, fontWeight: "500", lineHeight: 21 },
  title: { flex: 1, fontSize: 20, fontWeight: "500", lineHeight: 26 },
});
