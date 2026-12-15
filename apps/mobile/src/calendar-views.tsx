import { Text, Icon, useColors } from "@quieter/ui-native";
import type { ComponentRef } from "react";
import { useContext, useEffect, useRef } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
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
  fullDay,
  startOfEvent,
  weekday,
  weekStart,
} from "./calendar-data";
import type { CalendarDay, CalendarEvent, CalendarView } from "./calendar-data";

const hourHeight = 56;
const gutter = 50;
const minutesPerDay = 24 * 60;
const hours = Array.from({ length: 24 }, (_, hour) => hour);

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
  focusDate,
  selectedEvent,
  today,
  open,
  openDay,
  bottomInset = 0,
  empty = "No events scheduled",
}: {
  days: CalendarDay[];
  focusDate?: Date;
  selectedEvent?: string;
  today: string;
  open: OpenEvents;
  openDay?: (day: Date) => void;
  bottomInset?: number;
  empty?: string;
}) => {
  const colors = useColors();
  const { clock } = useContext(CalendarFormat);
  const agenda = useRef<ComponentRef<typeof ScrollView>>(null);
  const anchor = useRef<{ key: string; y: number }>(null);
  const focusKey = focusDate ? calendarDateKey(focusDate) : undefined;
  const eventDays = days.filter(
    (day) => day.events.length > 0 || day.key === focusKey
  );
  useEffect(() => {
    if (anchor.current && anchor.current.key === focusKey) {
      agenda.current?.scrollTo({ animated: false, y: anchor.current.y });
    }
  }, [focusDate, focusKey]);
  return (
    <ScrollView
      ref={agenda}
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
        <View
          key={day.key === focusKey ? `focus:${day.key}` : day.key}
          style={styles.agendaDay}
          onLayout={
            day.key === focusKey
              ? ({ nativeEvent }) => {
                  const { y } = nativeEvent.layout;
                  anchor.current = { key: day.key, y };
                  agenda.current?.scrollTo({ animated: false, y });
                }
              : undefined
          }
        >
          <Pressable
            disabled={!openDay}
            style={styles.dayHeading}
            onPress={() => openDay?.(day.date)}
            accessibilityRole="button"
          >
            <Text style={[styles.agendaHeading, { color: colors.text }]}>
              {day.key === today ? "Today, " : ""}
              {fullDay.format(day.date)}
            </Text>
          </Pressable>
          {day.events.length === 0 && (
            <Text style={{ color: colors.muted }}>{empty}</Text>
          )}
          {day.events.map((event) => {
            const selected = eventKey(event) === selectedEvent;
            const accent = event.color ?? colors.accent;
            return (
              <Pressable
                key={eventKey(event)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={`${event.title}, ${eventDayLabel(event, clock)}`}
                onPress={() => {
                  open([event]);
                }}
                style={({ pressed }) => [
                  styles.agendaEvent,
                  selected && { backgroundColor: `${accent}3D` },
                  pressed && { backgroundColor: colors.control },
                ]}
              >
                <EventMarker selected={selected} color={accent} />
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
            );
          })}
        </View>
      ))}
    </ScrollView>
  );
};

export const CalendarMonth = ({
  days,
  selected,
  selectedEvent,
  today,
  open,
  selectDate,
  bottomInset,
}: {
  days: CalendarDay[];
  selected: Date;
  selectedEvent?: string;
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
        <View style={styles.monthWeekdays}>
          {days.slice(0, 7).map(({ date, key }) => (
            <Text key={key} style={[styles.weekday, { color: colors.muted }]}>
              {weekday.format(date)}
            </Text>
          ))}
        </View>
        {Array.from({ length: 6 }, (_, index) => (
          <View key={index} style={styles.monthWeek}>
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
                    accessibilityLabel={`${fullDay.format(date)}, ${events.length} events`}
                    accessibilityState={{ selected: chosen }}
                  >
                    <View
                      style={[
                        styles.monthSelection,
                        chosen && { backgroundColor: colors.primary },
                      ]}
                    >
                      <Text
                        maxFontSizeMultiplier={1.6}
                        style={{
                          color: chosen ? colors.onPrimary : baseColor,
                          fontSize: 14,
                          fontWeight: key === today || chosen ? "500" : "400",
                          opacity: activeMonth || chosen ? 1 : 0.62,
                        }}
                      >
                        {dayOfMonth.format(date)}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.monthMark,
                        events.length > 0 && {
                          backgroundColor: events[0]?.color ?? colors.primary,
                        },
                      ]}
                    />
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
        selectedEvent={selectedEvent}
        open={open}
        empty={`No events on ${fullDay.format(selected)}`}
      />
    </>
  );
};

export const CalendarTimeline = ({
  days,
  date,
  now,
  view,
  selectedEvent,
  bottomInset,
  open,
  selectDay,
  create,
}: {
  days: CalendarDay[];
  date: Date;
  now: Date;
  view: CalendarView;
  selectedEvent?: string;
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
  const previousDate = useRef(date);
  const { width } = useWindowDimensions();
  const today = calendarDateKey(now);
  const selectedKey = calendarDateKey(date);
  const dayMode = view === "day";
  const columnWidth = (width - gutter) / Math.max(1, days.length);
  const maxLanes = columnWidth >= 94 ? 2 : 1;
  const initialHour = Math.max(0, Math.min(20, now.getHours() - 3));
  const initialOffset = Math.max(0, initialHour * hourHeight - hourHeight / 2);
  const hasAllDay = days.some((day) =>
    day.events.some((event) => event.time.kind === "all-day")
  );
  const todayColumn = days.findIndex(({ key }) => key === today);
  const dateLabels = dayMode
    ? Array.from({ length: 7 }, (_, index) =>
        addDays(weekStart(date, weekStartsOn), index)
      )
    : days.map((day) => day.date);

  useEffect(() => {
    if (previousDate.current !== date && selectedKey === today) {
      timeline.current?.scrollTo({ animated: false, y: initialOffset });
    }
    previousDate.current = date;
  }, [date, initialOffset, selectedKey, today]);

  return (
    <>
      <View style={[styles.dateRow, !dayMode && styles.gutterStart]}>
        {dateLabels.map((label) => {
          const key = calendarDateKey(label);
          const chosen = key === (dayMode ? selectedKey : today);
          return (
            <Pressable
              key={key}
              accessibilityLabel={fullDay.format(label)}
              accessibilityRole="button"
              accessibilityState={{ selected: chosen }}
              onPress={() => {
                selectDay(label);
              }}
              style={styles.dayCell}
            >
              <View
                style={[styles.dayChip, view === "three" && styles.wideDay]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.dateLabel, { color: colors.muted }]}
                >
                  {weekday.format(label)}
                </Text>
                <View
                  style={[
                    styles.dayNumber,
                    chosen && { backgroundColor: colors.primary },
                  ]}
                >
                  <Text
                    style={[
                      styles.dayText,
                      { color: chosen ? colors.onPrimary : colors.text },
                    ]}
                  >
                    {dayOfMonth.format(label)}
                  </Text>
                </View>
              </View>
            </Pressable>
          );
        })}
      </View>
      {hasAllDay && (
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
                {events.slice(0, 2).map((event) => {
                  const selected = eventKey(event) === selectedEvent;
                  const accent = event.color ?? colors.accent;
                  return (
                    <Pressable
                      key={eventKey(event)}
                      onPress={() => {
                        open([event]);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`${event.title}, all day`}
                      style={[
                        styles.allDayEvent,
                        {
                          backgroundColor: `${accent}${selected ? "3D" : "22"}`,
                        },
                      ]}
                    >
                      <EventMarker color={accent} selected={selected} />
                      <Text
                        numberOfLines={1}
                        style={[styles.tileText, { color: colors.text }]}
                      >
                        {event.title}
                      </Text>
                    </Pressable>
                  );
                })}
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
      )}
      <ScrollView
        ref={timeline}
        style={styles.timeline}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: bottomInset }}
        onContentSizeChange={() => {
          if (!initiallyAligned.current) {
            initiallyAligned.current = true;
            timeline.current?.scrollTo({ animated: false, y: initialOffset });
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
            <View
              key={day.key}
              style={[styles.dayColumn, { borderLeftColor: colors.border }]}
            >
              {hours.map((hour) =>
                create ? (
                  <Pressable
                    key={hour}
                    accessibilityRole="button"
                    accessibilityLabel={`Create event, ${fullDay.format(day.date)}, ${hoursFormat.format(new Date(2000, 0, 1, hour))}`}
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
                ({ events, start, end, lane, lanes }, index, blocks) => {
                  const event = events.at(0);
                  if (!event) {
                    return null;
                  }
                  const multiple = events.length > 1;
                  const selected = events.some(
                    (item) => eventKey(item) === selectedEvent
                  );
                  const accent = multiple
                    ? colors.muted
                    : (event.color ?? colors.accent);
                  const starts = startOfEvent(event.time);
                  const compact = columnWidth / lanes < 82;
                  const unanswered =
                    !multiple &&
                    event.attendees.some(
                      (guest) => guest.self && guest.response === "needs-action"
                    );
                  const height = Math.max(
                    ((end - start) * hourHeight) / 60,
                    14
                  );
                  // Enlarge short events only into empty time, never across adjacent appointments.
                  const extra = Math.max(0, (44 - height) / 2);
                  const before = start - (blocks[index - 1]?.end ?? 0);
                  const after =
                    (blocks[index + 1]?.start ?? minutesPerDay) - end;
                  return (
                    <Pressable
                      key={eventKey(event)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={
                        multiple
                          ? `${events.length} events`
                          : `${event.title}, ${eventDayLabel(event, clock)}`
                      }
                      hitSlop={{
                        bottom: Math.min(
                          extra,
                          Math.max(0, (after * hourHeight) / 120)
                        ),
                        top: Math.min(
                          extra,
                          Math.max(0, (before * hourHeight) / 120)
                        ),
                      }}
                      onPress={() => {
                        open(events);
                      }}
                      style={[
                        styles.tilePosition,
                        {
                          height,
                          left: `${(lane * 100) / lanes}%`,
                          paddingVertical: height >= 20 ? 1 : 0,
                          top: (start * hourHeight) / 60,
                          width: `${100 / lanes}%`,
                        },
                      ]}
                    >
                      <View
                        pointerEvents="none"
                        style={[
                          styles.timelineTile,
                          {
                            backgroundColor:
                              unanswered && !selected
                                ? colors.section
                                : `${accent}${selected ? "3D" : "22"}`,
                            paddingHorizontal: compact ? 5 : 7,
                            paddingTop: height >= 32 ? 5 : 0,
                          },
                        ]}
                      >
                        <EventMarker color={accent} selected={selected} />
                        <Text
                          numberOfLines={
                            height >= 56 || (compact && height >= 40) ? 2 : 1
                          }
                          style={[
                            styles.tileText,
                            { color: colors.text },
                            height < 20 && styles.shortEvent,
                          ]}
                        >
                          {multiple ? `${events.length} events` : event.title}
                        </Text>
                        {!compact && !multiple && height >= 42 && (
                          <Text
                            numberOfLines={dayMode && height >= 72 ? 2 : 1}
                            style={[styles.tileDetail, { color: colors.text }]}
                          >
                            {dayMode
                              ? [eventTimeLabel(event, clock), event.location]
                                  .filter(Boolean)
                                  .join("\n")
                              : (starts.getMinutes() === 0
                                  ? hoursFormat
                                  : clock
                                ).format(starts)}
                          </Text>
                        )}
                      </View>
                    </Pressable>
                  );
                }
              )}
              {column === todayColumn && (
                <View
                  pointerEvents="none"
                  style={[
                    styles.currentTime,
                    {
                      backgroundColor: colors.primary,
                      top: (minuteOfDay(now) * hourHeight) / 60,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.currentDot,
                      { backgroundColor: colors.primary },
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

const EventMarker = ({
  color,
  selected,
}: {
  color: string;
  selected: boolean;
}) => (
  <View
    pointerEvents="none"
    style={
      selected
        ? [styles.outline, { borderColor: color }]
        : [styles.eventMarker, { backgroundColor: color }]
    }
  />
);

const styles = StyleSheet.create({
  agenda: { gap: 20, paddingHorizontal: 20, paddingTop: 8 },
  agendaCopy: { flex: 1, gap: 2 },
  agendaDay: { gap: 5 },
  agendaEvent: {
    alignItems: "center",
    borderRadius: 8,
    flexDirection: "row",
    gap: 12,
    minHeight: 44,
    overflow: "hidden",
    paddingLeft: 12,
    paddingRight: 4,
    paddingVertical: 6,
  },
  agendaHeading: { fontSize: 15, fontWeight: "500" },
  agendaTitle: { fontSize: 15, fontWeight: "400" },
  allDay: {
    alignItems: "flex-start",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    minHeight: 40,
    paddingBottom: 4,
  },
  allDayColumn: { flex: 1, gap: 3, paddingHorizontal: 2 },
  allDayEvent: {
    borderRadius: 8,
    justifyContent: "center",
    minHeight: 40,
    overflow: "hidden",
    paddingHorizontal: 6,
  },
  currentDot: {
    borderRadius: 3,
    height: 6,
    left: -3,
    position: "absolute",
    top: -2.5,
    width: 6,
  },
  currentTime: { height: 1, position: "absolute", width: "100%", zIndex: 2 },
  dateLabel: {
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
  },
  dateRow: { alignItems: "center", flexDirection: "row", minHeight: 56 },
  dayCell: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    minHeight: 56,
  },
  dayChip: { alignItems: "center", gap: 2, maxWidth: "100%" },
  dayColumn: { borderLeftWidth: StyleSheet.hairlineWidth, flex: 1 },
  dayHeading: { justifyContent: "center", minHeight: 44 },
  dayNumber: {
    alignItems: "center",
    borderRadius: 18,
    justifyContent: "center",
    minHeight: 28,
    minWidth: 28,
  },
  dayText: { fontSize: 14, fontWeight: "500", lineHeight: 20 },
  eventMarker: { bottom: 0, left: 0, position: "absolute", top: 0, width: 2 },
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
    fontSize: 11,
    lineHeight: 14,
    position: "absolute",
    right: 8,
    transform: [{ translateY: -7 }],
  },
  monthCell: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    minHeight: 48,
  },
  monthGrid: { paddingBottom: 10, paddingHorizontal: 10 },
  monthMark: { borderRadius: 2, height: 3, marginTop: 2, width: 14 },
  monthSelection: {
    alignItems: "center",
    borderRadius: 18,
    height: 36,
    justifyContent: "center",
    maxWidth: "100%",
    width: 36,
  },
  monthWeek: { flexDirection: "row" },
  monthWeekdays: { alignItems: "center", flexDirection: "row", minHeight: 32 },
  outline: { ...StyleSheet.absoluteFill, borderRadius: 7, borderWidth: 2 },
  schedule: { flexDirection: "row", height: hours.length * hourHeight },
  shortEvent: { lineHeight: 14 },
  tileDetail: { fontSize: 11, lineHeight: 14, marginTop: 2 },
  tilePosition: {
    paddingHorizontal: 2,
    position: "absolute",
  },
  tileText: { fontSize: 12, fontWeight: "500", lineHeight: 16 },
  timeGutter: { width: gutter },
  timeline: { flex: 1 },
  timelineTile: {
    borderRadius: 7,
    flex: 1,
    justifyContent: "flex-start",
    overflow: "hidden",
  },
  weekday: { flex: 1, fontSize: 13, textAlign: "center" },
  wideDay: { flexDirection: "row", gap: 6 },
});
