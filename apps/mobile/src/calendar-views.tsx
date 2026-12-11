import type { ComponentRef } from "react";
import { useContext, useRef } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";

import {
  addDays,
  CalendarFormat,
  calendarDateKey,
  dayOfMonth,
  eventDayLabel,
  eventKey,
  eventTimeLabel,
  weekday,
  weekStart,
} from "./calendar-data";
import type { CalendarDay, CalendarEvent, CalendarView } from "./calendar-data";
import { Icon, useColors } from "./ui";

const hourHeight = 56;
const gutter = 46;
const minutesPerDay = 24 * 60;
const hours = Array.from({ length: 24 }, (_, hour) => hour);

const agendaHeading = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "long",
  weekday: "long",
});
type OpenEvents = (events: CalendarEvent[]) => void;
type TimedEvent = { event: CalendarEvent; start: number; end: number };

const minuteOfDay = (date: Date) => date.getHours() * 60 + date.getMinutes();

const timedEvents = (day: CalendarDay) => {
  const endOfDay = addDays(day.date, 1);
  return day.events
    .flatMap(({ time, ...item }): TimedEvent[] => {
      if (time.kind !== "timed") {
        return [];
      }
      const startTime = new Date(time.start);
      const endTime = new Date(time.end);
      const start = startTime <= day.date ? 0 : minuteOfDay(startTime);
      const end = endTime >= endOfDay ? minutesPerDay : minuteOfDay(endTime);
      return [
        { end: Math.max(start + 1, end), event: { ...item, time }, start },
      ];
    })
    .toSorted((a, b) => a.start - b.start);
};

type PositionedEvents = {
  events: CalendarEvent[];
  start: number;
  end: number;
  lane: number;
  lanes: number;
};

const placeEvents = (
  timed: TimedEvent[],
  maxLanes: number
): PositionedEvents[] => {
  const groups: { members: TimedEvent[]; end: number }[] = [];
  for (const event of timed) {
    const group = groups.at(-1);
    if (group && event.start < group.end) {
      group.members.push(event);
      group.end = Math.max(group.end, event.end);
    } else {
      groups.push({ end: event.end, members: [event] });
    }
  }

  return groups.flatMap(({ members, end }) => {
    const laneEnds: number[] = [];
    const positioned = members.map(({ event, start, end: memberEnd }) => {
      const firstFreeLane = laneEnds.findIndex((laneEnd) => laneEnd <= start);
      const lane = firstFreeLane === -1 ? laneEnds.length : firstFreeLane;
      laneEnds[lane] = memberEnd;
      return { end: memberEnd, events: [event], lane, start };
    });
    if (laneEnds.length > maxLanes) {
      return [
        {
          end,
          events: members.map(({ event }) => event),
          lane: 0,
          lanes: 1,
          start: positioned[0]?.start ?? 0,
        },
      ];
    }
    return positioned.map((event) => ({ ...event, lanes: laneEnds.length }));
  });
};

export const CalendarAgenda = ({
  days,
  today,
  open,
  openDay,
  bottomInset = 0,
  empty = "No events scheduled",
}: {
  days: CalendarDay[];
  today: string;
  open: OpenEvents;
  openDay?: (day: Date) => void;
  bottomInset?: number;
  empty?: string;
}) => {
  const colors = useColors();
  const { clock } = useContext(CalendarFormat);
  const eventDays = days.filter((day) => day.events.length > 0);
  return (
    <ScrollView
      contentContainerStyle={[
        styles.agenda,
        { paddingBottom: bottomInset + 16 },
      ]}
      keyboardShouldPersistTaps="handled"
    >
      {eventDays.length === 0 && (
        <Text style={{ color: colors.muted }}>{empty}</Text>
      )}
      {eventDays.map((day) => (
        <View key={day.key} style={styles.agendaDay}>
          <Pressable
            disabled={!openDay}
            onPress={() => openDay?.(day.date)}
            accessibilityRole="button"
          >
            <Text style={[styles.agendaHeading, { color: colors.text }]}>
              {day.key === today ? "Today, " : ""}
              {agendaHeading.format(day.date)}
            </Text>
          </Pressable>
          {day.events.map((event) => (
            <Pressable
              key={eventKey(event)}
              accessibilityRole="button"
              accessibilityLabel={`${event.title}, ${eventDayLabel(event, clock)}`}
              onPress={() => {
                open([event]);
              }}
              style={({ pressed }) => [
                styles.agendaEvent,
                pressed && { backgroundColor: colors.control },
              ]}
            >
              <View
                style={[
                  styles.eventMarker,
                  { backgroundColor: event.color ?? colors.primary },
                ]}
              />
              <View style={styles.agendaCopy}>
                <Text style={[styles.agendaTitle, { color: colors.text }]}>
                  {event.title}
                </Text>
                <Text style={{ color: colors.muted }}>
                  {[eventTimeLabel(event, clock), event.location]
                    .filter(Boolean)
                    .join(", ")}
                </Text>
              </View>
              <Icon name="ChevronRight" size={14} color={colors.muted} />
            </Pressable>
          ))}
        </View>
      ))}
    </ScrollView>
  );
};

export const CalendarMonth = ({
  days,
  selected,
  today,
  open,
  selectDate,
  bottomInset,
}: {
  days: CalendarDay[];
  selected: Date;
  today: string;
  open: OpenEvents;
  selectDate: (day: Date) => void;
  bottomInset: number;
}) => {
  const colors = useColors();
  const selectedKey = calendarDateKey(selected);
  return (
    <>
      <View style={styles.monthGrid}>
        <View style={styles.dateRow}>
          {days.slice(0, 7).map(({ date, key }) => (
            <Text key={key} style={[styles.weekday, { color: colors.muted }]}>
              {weekday.format(date)}
            </Text>
          ))}
        </View>
        {Array.from({ length: 6 }, (_, index) => (
          <View key={index} style={styles.dateRow}>
            {days
              .slice(index * 7, index * 7 + 7)
              .map(({ date, events, key }) => {
                const chosen = key === selectedKey;
                const activeMonth = date.getMonth() === selected.getMonth();
                const baseColor = activeMonth ? colors.text : colors.muted;
                return (
                  <Pressable
                    key={key}
                    onPress={() => {
                      selectDate(date);
                    }}
                    style={styles.monthCell}
                    accessibilityRole="button"
                    accessibilityLabel={`${agendaHeading.format(date)}, ${events.length} events`}
                    accessibilityState={{ selected: chosen }}
                  >
                    <View
                      style={[
                        styles.monthSelection,
                        chosen && { backgroundColor: colors.primary },
                      ]}
                    >
                      <Text
                        style={{
                          color: chosen ? colors.onPrimary : baseColor,
                          fontWeight: key === today || chosen ? "700" : "400",
                          opacity: activeMonth || chosen ? 1 : 0.62,
                        }}
                      >
                        {dayOfMonth.format(date)}
                      </Text>
                      {events.length > 0 && (
                        <View
                          style={[
                            styles.monthMark,
                            {
                              backgroundColor: chosen
                                ? colors.onPrimary
                                : (events[0]?.color ?? colors.primary),
                            },
                          ]}
                        />
                      )}
                    </View>
                  </Pressable>
                );
              })}
          </View>
        ))}
      </View>
      <CalendarAgenda
        bottomInset={bottomInset}
        days={days.filter(({ key }) => key === selectedKey)}
        today={today}
        open={open}
        empty={`No events on ${agendaHeading.format(selected)}`}
      />
    </>
  );
};

export const CalendarTimeline = ({
  days,
  date,
  now,
  view,
  bottomInset,
  open,
  selectDay,
  create,
}: {
  days: CalendarDay[];
  date: Date;
  now: Date;
  view: CalendarView;
  bottomInset: number;
  open: OpenEvents;
  selectDay: (date: Date) => void;
  create?: (start: Date) => void;
}) => {
  const colors = useColors();
  const {
    clock,
    hours: hoursFormat,
    weekStartsOn,
  } = useContext(CalendarFormat);
  const timeline = useRef<ComponentRef<typeof ScrollView>>(null);
  const initiallyAligned = useRef(false);
  const { width } = useWindowDimensions();
  const today = calendarDateKey(now);
  const selectedKey = calendarDateKey(date);
  const dayMode = view === "day";
  const columnWidth = (width - gutter) / Math.max(1, days.length);
  const maxLanes = columnWidth >= 94 ? 2 : 1;
  const initialHour = Math.max(0, Math.min(20, now.getHours() - 1));
  const todayColumn = days.findIndex(({ key }) => key === today);
  const dateLabels = dayMode
    ? Array.from({ length: 7 }, (_, index) =>
        addDays(weekStart(date, weekStartsOn), index)
      )
    : days.map((day) => day.date);

  return (
    <>
      <View style={[styles.dateRow, !dayMode && styles.gutterStart]}>
        {dateLabels.map((label) => {
          const key = calendarDateKey(label);
          const chosen = key === (dayMode ? selectedKey : today);
          const selectedColor = dayMode ? colors.onPrimary : colors.text;
          const dateText =
            view === "week"
              ? dayOfMonth.format(label)
              : `${weekday.format(label)} ${dayOfMonth.format(label)}`;
          return (
            <Pressable
              key={key}
              accessibilityLabel={agendaHeading.format(label)}
              accessibilityRole="button"
              accessibilityState={{ selected: chosen }}
              onPress={() => {
                selectDay(label);
              }}
              style={styles.dayCell}
            >
              <View
                style={[
                  styles.dayChip,
                  dayMode && chosen && { backgroundColor: colors.primary },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.dateLabel,
                    {
                      color: chosen ? selectedColor : colors.muted,
                      fontWeight: chosen ? "700" : "400",
                    },
                  ]}
                >
                  {dayMode ? weekday.format(label) : dateText}
                </Text>
                {dayMode && (
                  <Text
                    style={{
                      color: chosen ? colors.onPrimary : colors.text,
                      fontWeight: "600",
                    }}
                  >
                    {dayOfMonth.format(label)}
                  </Text>
                )}
              </View>
            </Pressable>
          );
        })}
      </View>
      <View style={[styles.allDay, { borderBottomColor: colors.border }]}>
        <Text style={[styles.gutterLabel, { color: colors.muted }]}>
          All{"\n"}day
        </Text>
        {days.map((day) => {
          const events = day.events.filter(
            ({ time }) => time.kind === "all-day"
          );
          return (
            <View key={day.key} style={styles.allDayColumn}>
              {events.slice(0, 2).map((event) => (
                <Pressable
                  key={eventKey(event)}
                  onPress={() => {
                    open([event]);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${event.title}, all day`}
                  style={[
                    styles.allDayEvent,
                    {
                      backgroundColor: event.color
                        ? `${event.color}45`
                        : colors.active,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.tileText, { color: colors.text }]}
                  >
                    {event.title}
                  </Text>
                </Pressable>
              ))}
              {events.length > 2 && (
                <Pressable
                  onPress={() => {
                    open(events);
                  }}
                  accessibilityRole="button"
                  style={styles.allDayEvent}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.tileText, { color: colors.text }]}
                  >
                    +{events.length - 2} more
                  </Text>
                </Pressable>
              )}
            </View>
          );
        })}
      </View>
      <ScrollView
        ref={timeline}
        style={styles.timeline}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: bottomInset }}
        onContentSizeChange={() => {
          if (!initiallyAligned.current) {
            initiallyAligned.current = true;
            timeline.current?.scrollTo({
              animated: false,
              y: initialHour * hourHeight,
            });
          }
        }}
      >
        <View style={styles.schedule}>
          <View style={styles.timeGutter} pointerEvents="none">
            {hours.map((hour) => (
              <Text
                key={hour}
                style={[
                  styles.hourLabel,
                  { color: colors.muted, top: hour * hourHeight },
                ]}
              >
                {hoursFormat.format(new Date(2000, 0, 1, hour))}
              </Text>
            ))}
          </View>
          {days.map((day, column) => (
            <View key={day.key} style={styles.dayColumn}>
              {hours.map((hour) =>
                create ? (
                  <Pressable
                    key={hour}
                    accessibilityRole="button"
                    accessibilityLabel={`Create event, ${agendaHeading.format(day.date)}, ${hoursFormat.format(new Date(2000, 0, 1, hour))}`}
                    onPress={(event) => {
                      const start = new Date(day.date);
                      start.setHours(
                        hour,
                        Math.min(
                          45,
                          Math.floor(
                            (event.nativeEvent.locationY * 4) / hourHeight
                          ) * 15
                        )
                      );
                      create(start);
                    }}
                    style={[styles.hourCell, { borderTopColor: colors.border }]}
                  />
                ) : (
                  <View
                    key={hour}
                    style={[styles.hourCell, { borderTopColor: colors.border }]}
                  />
                )
              )}
              {placeEvents(timedEvents(day), maxLanes).map(
                ({ events, start, end, lane, lanes }) => {
                  const event = events.at(0);
                  if (!event) {
                    return null;
                  }
                  const multiple = events.length > 1;
                  const tileColor =
                    multiple || !event.color
                      ? colors.active
                      : `${event.color}52`;
                  const unanswered =
                    !multiple &&
                    event.attendees.some(
                      (guest) => guest.self && guest.response === "needs-action"
                    );
                  const height = Math.max(
                    ((end - start) * hourHeight) / 60,
                    16
                  );
                  return (
                    <View
                      key={eventKey(event)}
                      style={[
                        styles.tilePosition,
                        {
                          height,
                          left: `${(lane * 100) / lanes}%`,
                          top: (start * hourHeight) / 60,
                          width: `${100 / lanes}%`,
                        },
                      ]}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={
                          multiple
                            ? `${events.length} events`
                            : `${event.title}, ${eventDayLabel(event, clock)}`
                        }
                        hitSlop={{
                          bottom: Math.max(0, (44 - height) / 2),
                          top: Math.max(0, (44 - height) / 2),
                        }}
                        onPress={() => {
                          open(events);
                        }}
                        style={[
                          styles.timelineTile,
                          {
                            backgroundColor: unanswered
                              ? colors.surface
                              : tileColor,
                            paddingHorizontal: view === "week" ? 3 : 7,
                            paddingVertical: height >= 32 ? 7 : 0,
                          },
                          unanswered && {
                            borderColor: event.color ?? colors.muted,
                            borderStyle: "dashed",
                            borderWidth: 1,
                          },
                        ]}
                      >
                        <Text
                          numberOfLines={height >= 36 ? 2 : 1}
                          style={[styles.tileText, { color: colors.text }]}
                        >
                          {multiple ? `${events.length} events` : event.title}
                        </Text>
                        {dayMode && !multiple && height >= 54 && (
                          <Text
                            numberOfLines={2}
                            style={[styles.tileDetail, { color: colors.muted }]}
                          >
                            {[eventTimeLabel(event, clock), event.location]
                              .filter(Boolean)
                              .join("\n")}
                          </Text>
                        )}
                      </Pressable>
                    </View>
                  );
                }
              )}
              {column === todayColumn && (
                <View
                  pointerEvents="none"
                  style={[
                    styles.currentTime,
                    {
                      backgroundColor: colors.danger,
                      top: (minuteOfDay(now) * hourHeight) / 60,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.currentDot,
                      { backgroundColor: colors.danger },
                    ]}
                  />
                </View>
              )}
            </View>
          ))}
        </View>
      </ScrollView>
    </>
  );
};

const styles = StyleSheet.create({
  agenda: { gap: 20, paddingHorizontal: 16, paddingTop: 16 },
  agendaCopy: { flex: 1, gap: 2 },
  agendaDay: { gap: 5 },
  agendaEvent: {
    alignItems: "center",
    borderRadius: 8,
    flexDirection: "row",
    gap: 12,
    minHeight: 44,
    paddingRight: 4,
    paddingVertical: 6,
  },
  agendaHeading: { fontSize: 14, fontWeight: "700", marginBottom: 4 },
  agendaTitle: { fontSize: 15, fontWeight: "600" },
  allDay: {
    alignItems: "flex-start",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    minHeight: 40,
    paddingBottom: 4,
  },
  allDayColumn: { flex: 1, gap: 3, paddingRight: 4 },
  allDayEvent: {
    borderRadius: 8,
    height: 32,
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  currentDot: {
    borderRadius: 5,
    height: 10,
    left: -5,
    position: "absolute",
    top: -4,
    width: 10,
  },
  currentTime: { height: 2, position: "absolute", width: "100%", zIndex: 2 },
  dateLabel: { fontSize: 14, lineHeight: 19, textAlign: "center" },
  dateRow: { alignItems: "center", flexDirection: "row", minHeight: 48 },
  dayCell: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    minHeight: 48,
  },
  dayChip: {
    alignItems: "center",
    borderRadius: 12,
    gap: 1,
    minWidth: 36,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  dayColumn: { flex: 1 },
  eventMarker: { alignSelf: "stretch", borderRadius: 2, width: 3 },
  gutterLabel: {
    fontSize: 11,
    paddingRight: 6,
    paddingTop: 4,
    textAlign: "right",
    width: gutter,
  },
  gutterStart: { paddingLeft: gutter },
  hourCell: { borderTopWidth: StyleSheet.hairlineWidth, height: hourHeight },
  hourLabel: {
    fontSize: 12,
    position: "absolute",
    right: 6,
    transform: [{ translateY: -7 }],
  },
  monthCell: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    minHeight: 48,
  },
  monthGrid: { paddingBottom: 10, paddingHorizontal: 10 },
  monthMark: {
    borderRadius: 2,
    bottom: 4,
    height: 3,
    position: "absolute",
    width: 14,
  },
  monthSelection: {
    alignItems: "center",
    borderRadius: 14,
    height: 44,
    justifyContent: "center",
    maxWidth: "100%",
    width: 44,
  },
  schedule: { flexDirection: "row", height: hours.length * hourHeight },
  tileDetail: { fontSize: 12, lineHeight: 15 },
  tilePosition: { paddingRight: 4, position: "absolute" },
  tileText: { fontSize: 13, fontWeight: "600", lineHeight: 16 },
  timeGutter: { width: gutter },
  timeline: { flex: 1 },
  timelineTile: {
    borderRadius: 9,
    flex: 1,
    justifyContent: "flex-start",
    overflow: "hidden",
  },
  weekday: { flex: 1, fontSize: 12, textAlign: "center" },
});
