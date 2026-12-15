import {
  Text,
  TextInput,
  Icon,
  IconButton,
  useColors,
} from "@quieter/ui-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useNetInfo } from "@react-native-community/netinfo";
import type { Dispatch, SetStateAction } from "react";
import { useContext, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  addDays,
  useCalendarFormat,
  CalendarFormat,
  calendarDateKey,
  calendarDateLabel,
  calendarKey,
  calendarTimeZone,
  dateAtMidnight,
  datesForView,
  dayWithEvents,
  eventKey,
  monthStart,
  viewOptions,
  useCalendarData,
} from "./calendar-data";
import type { CalendarEvent, CalendarView } from "./calendar-data";
import {
  CalendarAccess,
  CalendarEditor,
  CalendarEventSheet,
} from "./calendar-events";
import { ViewMenu } from "./calendar-menu";
import {
  CalendarAgenda,
  CalendarMonth,
  CalendarTimeline,
} from "./calendar-views";
import type { MobileClient } from "./data";
import { Sheet } from "./schedule-controls";

type CalendarProps = {
  client: MobileClient;
  mailboxId: string;
  openDrawer: () => void;
  bottomInset: number;
  visibility: ReadonlyMap<string, boolean>;
  setVisibility: Dispatch<SetStateAction<ReadonlyMap<string, boolean>>>;
};

type CalendarScreen =
  | { kind: "event"; event: CalendarEvent }
  | { kind: "overlap"; events: CalendarEvent[] }
  | { kind: "edit"; event: CalendarEvent }
  | { kind: "create"; start: Date }
  | { kind: "calendars" };

const CalendarWorkspace = ({
  client,
  mailboxId,
  openDrawer,
  bottomInset,
  visibility,
  setVisibility,
}: CalendarProps) => {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const netInfo = useNetInfo();
  const { width } = useWindowDimensions();
  const [now, setNow] = useState(() => new Date());
  const [date, setDate] = useState(() => dateAtMidnight(new Date()));
  const [view, setView] = useState<CalendarView>("three");
  const [sheet, setSheet] = useState<CalendarScreen>();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");
  const viewPicked = useRef(false);
  const viewKey = `quieter:calendar-view:${mailboxId}`;

  useEffect(() => {
    let current = true;
    const restore = async () => {
      try {
        const stored = await AsyncStorage.getItem(viewKey);
        const choice = viewOptions.find((value) => value === stored);
        if (current && !viewPicked.current && choice) {
          setView(choice);
        }
      } catch {
        // Storage may be unavailable. Keep the current view for this session.
      }
    };
    void restore();
    return () => {
      current = false;
    };
  }, [viewKey]);

  useEffect(() => {
    const interval = setInterval(() => {
      setNow(new Date());
    }, 30_000);
    return () => {
      clearInterval(interval);
    };
  }, []);

  const pickView = async (value: CalendarView) => {
    viewPicked.current = true;
    setView(value);
    try {
      await AsyncStorage.setItem(viewKey, value);
    } catch {
      // A failed preference write must not block navigation.
    }
  };

  const navigate = (direction: 1 | -1, fast = false) => {
    setDate((current) => {
      if (view === "month" || view === "agenda") {
        const month = monthStart(current, direction);
        const last = addDays(monthStart(month, 1), -1).getDate();
        return addDays(month, Math.min(last, current.getDate()) - 1);
      }
      if (view === "week") {
        return addDays(current, direction * 7);
      }
      const step = view === "three" && fast ? 3 : 1;
      return addDays(current, direction * step);
    });
  };

  const gesture = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, { dx, dy, x0 }) =>
      x0 > (Platform.OS === "android" ? 54 : 32) &&
      x0 < width - 22 &&
      Math.abs(dx) > 18 &&
      Math.abs(dx) > Math.abs(dy) * 1.5,
    onPanResponderRelease: (_, { dx, vx }) => {
      if (Math.abs(dx) >= 24) {
        navigate(dx < 0 ? 1 : -1, Math.abs(vx) > 0.8);
      }
    },
  });
  const { weekStartsOn } = useContext(CalendarFormat);
  const dates = datesForView(view, date, weekStartsOn);
  const first = dates[0] ?? date;
  const last = dates.at(-1) ?? date;
  const searchStart = addDays(date, -30);
  const searchEnd = addDays(date, 61);
  const data = useCalendarData({
    client,
    end: (search ? searchEnd : addDays(last, 1)).toISOString(),
    mailboxId,
    search,
    start: (search ? searchStart : first).toISOString(),
    timeZone: calendarTimeZone(),
    visibility,
  });
  const days = dates.map((day) => dayWithEvents(day, data.events));
  const today = calendarDateKey(now);
  const selectedEvent =
    sheet?.kind === "event" || sheet?.kind === "edit"
      ? eventKey(sheet.event)
      : undefined;
  const openEvents = (events: CalendarEvent[]) => {
    const event = events.at(0);
    if (event) {
      setSheet(
        events.length === 1
          ? { event, kind: "event" }
          : { events, kind: "overlap" }
      );
    }
  };
  const openDay = (day: Date) => {
    setDate(day);
    void pickView("day");
  };
  const create = (start: Date) => {
    setSheet({ kind: "create", start });
  };
  const online =
    netInfo.isConnected !== false && netInfo.isInternetReachable !== false;
  const canCreate = online && data.writable.length > 0;
  const notice = (() => {
    if (!online) {
      return {
        label: data.events.length
          ? "You’re offline. Showing loaded events."
          : "You’re offline.",
      };
    }
    if (data.problem) {
      return {
        action: "Retry",
        label: "Some calendars couldn’t load.",
        onPress: data.retry,
      };
    }
    if (data.loading) {
      return null;
    }
    if (data.available.length === 0) {
      return {
        action: "Set up",
        label: data.accessIssues.length
          ? "Calendar access needs attention."
          : "No calendars are connected.",
        onPress: () => {
          setSheet({ kind: "calendars" });
        },
      };
    }
    if (data.visible.length === 0) {
      return {
        action: "Choose calendars",
        label: "No calendars visible.",
        onPress: () => {
          setSheet({ kind: "calendars" });
        },
      };
    }
    return null;
  })();

  return (
    <View
      style={[
        styles.root,
        { backgroundColor: colors.background, paddingTop: insets.top },
      ]}
    >
      <View style={styles.header}>
        <IconButton name="Menu" label="Open sidebar" onPress={openDrawer} />
        {searchOpen ? (
          <TextInput
            accessibilityLabel="Search calendar"
            onChangeText={setSearchDraft}
            onSubmitEditing={() => {
              setSearch(searchDraft.trim());
            }}
            placeholder="Search calendar"
            placeholderTextColor={colors.muted}
            returnKeyType="search"
            maxLength={500}
            value={searchDraft}
            style={[
              styles.searchInput,
              { backgroundColor: colors.section, color: colors.text },
            ]}
          />
        ) : (
          <Text
            numberOfLines={2}
            accessibilityRole="header"
            style={[styles.title, { color: colors.text }]}
          >
            {calendarDateLabel(view, date, dates)}
          </Text>
        )}
        <IconButton
          name={searchOpen ? "X" : "Search"}
          label={searchOpen ? "Close search" : "Search calendar"}
          onPress={() => {
            if (searchOpen) {
              setSearch("");
              setSearchDraft("");
            }
            setSearchOpen(!searchOpen);
          }}
        />
        {data.available.length > 0 && (
          <IconButton
            name="Ellipsis"
            label="Choose calendars"
            onPress={() => {
              setSheet({ kind: "calendars" });
            }}
          />
        )}
      </View>
      {!search && (
        <View style={styles.controls}>
          <ViewMenu
            view={view}
            onPick={(value) => {
              void pickView(value);
            }}
          />
          <View style={styles.spacer} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Previous calendar dates"
            onPress={() => {
              navigate(-1);
            }}
            style={({ pressed }) => [
              styles.chevronTarget,
              pressed && styles.pressed,
            ]}
          >
            <Icon name="ChevronLeft" size={16} color={colors.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setDate(dateAtMidnight(new Date()));
            }}
            style={({ pressed }) => [
              styles.todayTarget,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.buttonText, { color: colors.text }]}>
              Today
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Next calendar dates"
            onPress={() => {
              navigate(1);
            }}
            style={({ pressed }) => [
              styles.chevronTarget,
              pressed && styles.pressed,
            ]}
          >
            <Icon name="ChevronRight" size={16} color={colors.text} />
          </Pressable>
        </View>
      )}
      {notice && (
        <View style={[styles.notice, { backgroundColor: colors.control }]}>
          <Text style={[styles.noticeCopy, { color: colors.text }]}>
            {notice.label}
          </Text>
          {notice.action && (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                notice.onPress?.();
              }}
              hitSlop={8}
            >
              <Text style={[styles.buttonText, { color: colors.accent }]}>
                {notice.action}
              </Text>
            </Pressable>
          )}
        </View>
      )}
      {data.loading && online && (
        <ActivityIndicator
          accessibilityLabel="Loading calendar"
          color={colors.muted}
          style={styles.loading}
        />
      )}
      <View style={styles.body} {...(search ? {} : gesture.panHandlers)}>
        {search && (
          <CalendarAgenda
            bottomInset={bottomInset + 54}
            days={Array.from({ length: 91 }, (_, index) =>
              dayWithEvents(addDays(searchStart, index), data.events)
            )}
            empty={data.loading ? "" : "No matching events"}
            open={openEvents}
            selectedEvent={selectedEvent}
            today={today}
          />
        )}
        {!search && view === "month" && (
          <CalendarMonth
            bottomInset={bottomInset + 54}
            days={days}
            open={openEvents}
            selectDate={setDate}
            selected={date}
            selectedEvent={selectedEvent}
            today={today}
          />
        )}
        {!search && view === "agenda" && (
          <CalendarAgenda
            days={days}
            focusDate={date}
            selectedEvent={selectedEvent}
            today={today}
            open={openEvents}
            openDay={openDay}
            bottomInset={bottomInset + 54}
          />
        )}
        {!search && view !== "month" && view !== "agenda" && (
          <CalendarTimeline
            bottomInset={bottomInset + 54}
            date={date}
            days={days}
            now={now}
            view={view}
            selectedEvent={selectedEvent}
            open={openEvents}
            selectDay={view === "day" ? setDate : openDay}
            create={canCreate ? create : undefined}
          />
        )}
      </View>
      {canCreate && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New event"
          style={({ pressed }) => [
            styles.fab,
            {
              backgroundColor: colors.primary,
              bottom: bottomInset + 4,
              opacity: pressed ? 0.8 : 1,
            },
          ]}
          onPress={() => {
            const start = new Date(date);
            const current = new Date();
            if (calendarDateKey(start) === calendarDateKey(current)) {
              const quarter = 15 * 60_000;
              start.setTime(
                (Math.floor(current.getTime() / quarter) + 1) * quarter
              );
            } else {
              start.setHours(9);
            }
            create(start);
          }}
        >
          <Icon name="Plus" size={18} color={colors.onPrimary} />
        </Pressable>
      )}
      {sheet?.kind === "calendars" && (
        <Sheet
          title="Calendars"
          close={() => {
            setSheet(undefined);
          }}
        >
          <ScrollView contentContainerStyle={styles.calendarList}>
            {data.available.map((calendar) => {
              const key = calendarKey(calendar);
              const enabled = visibility.get(key) ?? true;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: enabled }}
                  style={styles.calendarItem}
                  onPress={() => {
                    setVisibility((current) =>
                      new Map(current).set(key, !enabled)
                    );
                  }}
                >
                  <View
                    style={[
                      styles.calendarDot,
                      { backgroundColor: calendar.color ?? colors.primary },
                    ]}
                  />
                  <Text style={[styles.noticeCopy, { color: colors.text }]}>
                    {calendar.name}
                    {calendar.name === calendar.accountLabel ? null : (
                      <Text
                        style={{ color: colors.muted }}
                      >{`\n${calendar.accountLabel}`}</Text>
                    )}
                  </Text>
                  <Icon
                    name={enabled ? "CircleCheck" : "Circle"}
                    size={20}
                    color={enabled ? colors.primary : colors.muted}
                  />
                </Pressable>
              );
            })}
            {online && (
              <CalendarAccess
                client={client}
                mailboxId={mailboxId}
                issues={data.accessIssues}
                showConnect={
                  !data.problem && !data.loading && data.available.length === 0
                }
              />
            )}
          </ScrollView>
        </Sheet>
      )}
      {sheet?.kind === "overlap" && (
        <Sheet
          title={`${sheet.events.length} events`}
          close={() => {
            setSheet(undefined);
          }}
        >
          <CalendarAgenda
            days={[
              {
                date,
                events: sheet.events,
                key: calendarDateKey(date),
              },
            ]}
            today={today}
            open={openEvents}
          />
        </Sheet>
      )}
      {sheet?.kind === "event" && (
        <CalendarEventSheet
          client={client}
          mailboxId={mailboxId}
          event={sheet.event}
          calendarName={
            data.available.find(
              (calendar) => calendarKey(calendar) === calendarKey(sheet.event)
            )?.name
          }
          online={online}
          close={() => {
            setSheet(undefined);
          }}
          edit={(event) => {
            setSheet({ event, kind: "edit" });
          }}
        />
      )}
      {(sheet?.kind === "create" || sheet?.kind === "edit") && (
        <CalendarEditor
          client={client}
          mailboxId={mailboxId}
          mode={sheet}
          online={online}
          calendars={data.writable}
          close={() => {
            setSheet(
              sheet.kind === "edit"
                ? { event: sheet.event, kind: "event" }
                : undefined
            );
          }}
          saved={(event, eventDate) => {
            if (event) {
              setVisibility((current) =>
                new Map(current).set(calendarKey(event), true)
              );
            }
            setSheet(event ? { event, kind: "event" } : undefined);
            setDate(dateAtMidnight(eventDate));
            setSearch("");
            setSearchDraft("");
            setSearchOpen(false);
          }}
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  body: { flex: 1 },
  buttonText: { fontSize: 14, fontWeight: "500" },
  calendarDot: { borderRadius: 5, height: 9, width: 9 },
  calendarItem: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    minHeight: 52,
  },
  calendarList: { paddingHorizontal: 20 },
  chevronTarget: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 46,
    width: 44,
  },
  controls: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 46,
    paddingLeft: 20,
    paddingRight: 6,
  },
  fab: {
    alignItems: "center",
    borderRadius: 15,
    boxShadow: "0 3px 8px rgba(0,0,0,0.13)",
    height: 46,
    justifyContent: "center",
    position: "absolute",
    right: 20,
    width: 46,
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 56,
    paddingHorizontal: 5,
  },
  loading: { position: "absolute", right: 12, top: "23%", zIndex: 1 },
  notice: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 12,
    marginBottom: 8,
    marginHorizontal: 20,
    padding: 12,
  },
  noticeCopy: { flex: 1, fontSize: 15 },
  pressed: { opacity: 0.5 },
  root: { flex: 1 },
  searchInput: {
    borderRadius: 10,
    flex: 1,
    fontSize: 16,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  spacer: { flex: 1 },
  title: { flex: 1, fontSize: 20, fontWeight: "500", lineHeight: 26 },
  todayTarget: {
    justifyContent: "center",
    minHeight: 46,
    paddingHorizontal: 4,
  },
});

export const Calendar = (props: CalendarProps) => {
  const format = useCalendarFormat(props.client);
  return (
    <CalendarFormat value={format}>
      <CalendarWorkspace key={props.mailboxId} {...props} />
    </CalendarFormat>
  );
};
