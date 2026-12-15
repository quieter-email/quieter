"use client";

import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";

import { cn } from "../../lib/cn";
import { formatTimeMinute } from "../../lib/date-time";
import { Button } from "./button";
import { useDateTimePreferences } from "./date-time-preferences";
import { IconButtonTooltip } from "./icon-button-tooltip";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "./popover";
import { useScheduleEventDrag } from "./use-schedule-event-drag";

export type ScheduleItem = {
  allDay: boolean;
  color?: string;
  date: string;
  detail?: string;
  endMinute: number;
  id: string;
  occurrenceId?: string;
  preview?: true;
  readOnly?: boolean;
  startMinute: number;
  title: string;
  tone?:
    | "primary"
    | "success"
    | "warning"
    | "destructive"
    | "muted"
    | "blue"
    | "green"
    | "purple"
    | "orange"
    | "cyan";
};

type ClockTime = { minute: number; offset?: string };
type ScheduleDayTimeAxis = {
  clockTimeAt: (minute: number) => ClockTime;
  clockTimesAt: (
    startMinute: number,
    endMinute: number
  ) => {
    startTime: ClockTime;
    endTime: ClockTime;
  };
  hasClockChange: boolean;
  hourMarks: number[];
  length: number;
};

export type ScheduleProps = {
  axes?: ReadonlyMap<string, ScheduleDayTimeAxis>;
  currentMinute?: number;
  dates: string[];
  items: ScheduleItem[];
  onDateChange?: (date: string) => void;
  onEventClick: (id: string) => void;
  onEventMove?: (input: {
    allDay: boolean;
    date: string;
    id: string;
    minute: number;
    source: { date: string; minute: number };
  }) => void;
  onEventResize?: (input: {
    date: string;
    endMinute: number;
    id: string;
  }) => void;
  onSlotCreate: (input: {
    allDay: boolean;
    date: string;
    endMinute?: number;
    minute: number;
  }) => void;
  selectedDate?: string;
  selectedDayHeaderRef?: (header: HTMLElement | null) => void;
  selectedId?: string;
  timeZoneLabel?: string;
  today: string;
  view: "day" | "week" | "month" | "agenda";
};

const dayWidthRem = 6.5;

export const getScheduleTimeGrid = ({
  axes,
  dates,
  timeFormat,
  view,
}: Pick<ScheduleProps, "axes" | "dates" | "view"> & {
  timeFormat: "12h" | "24h";
}) => {
  const rulerRem = timeFormat === "12h" ? 4.5 : 4;
  const timeGridDays = dates.map((date) => {
    const axis = axes?.get(date);
    return {
      axis,
      date,
      length: axis?.length ?? 1440,
      showDayRuler: view === "week" && axis?.hasClockChange === true,
    };
  });
  const transitionDays = timeGridDays.filter(
    ({ showDayRuler }) => showDayRuler
  );
  return {
    minWidthRem:
      (1 + transitionDays.length) * rulerRem + dates.length * dayWidthRem,
    rulerRem,
    timeGridDays,
    transitionDays,
  };
};

const hourHeight = 56;
const scheduleFrameClassName =
  "relative mx-2 mb-2 min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain";
type ScheduleStyle = CSSProperties & {
  "--schedule-columns"?: string;
  "--schedule-event-color"?: string;
  "--schedule-height"?: string;
  "--schedule-left"?: string;
  "--schedule-min-width"?: string;
  "--schedule-ruler-width"?: string;
  "--schedule-top"?: string;
  "--schedule-width"?: string;
};
const hourMarks = Array.from({ length: 23 }, (_, hour) => (hour + 1) * 60);
const dateFormatter = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
  weekday: "long",
});
const weekdayFormatter = new Intl.DateTimeFormat("en", {
  timeZone: "UTC",
  weekday: "short",
});
const monthFormatter = new Intl.DateTimeFormat("en", {
  month: "short",
  timeZone: "UTC",
});
const toneClasses = {
  blue: "[--schedule-event-color:var(--q-blue)]",
  cyan: "[--schedule-event-color:var(--q-cyan)]",
  destructive: "[--schedule-event-color:var(--destructive)]",
  green: "[--schedule-event-color:var(--q-green)]",
  muted: "[--schedule-event-color:var(--muted-fg)]",
  orange: "[--schedule-event-color:var(--q-orange)]",
  primary: "[--schedule-event-color:var(--primary)]",
  purple: "[--schedule-event-color:var(--q-purple)]",
  success: "[--schedule-event-color:var(--success)]",
  warning: "[--schedule-event-color:var(--warning)]",
} satisfies Record<NonNullable<ScheduleItem["tone"]>, string>;

const ScheduleTimeRuler = ({
  axis,
  className,
  currentMinute,
  timeFormat,
}: {
  axis?: ScheduleDayTimeAxis;
  className?: string;
  currentMinute?: number;
  timeFormat: "12h" | "24h";
}) => {
  const marks = axis?.hasClockChange === true ? axis.hourMarks : hourMarks;
  return (
    <div aria-hidden className={cn("relative", className)}>
      {[
        ...marks.filter(
          (minute) =>
            currentMinute === undefined ||
            Math.abs(minute - currentMinute) >= 15
        ),
        ...(currentMinute === undefined ? [] : [currentMinute]),
      ].map((minute) => {
        const clock = axis?.clockTimeAt(minute);
        const tickStyle: ScheduleStyle = {
          "--schedule-top": `${(minute * hourHeight) / 60}px`,
        };
        return (
          <span
            className={cn(
              "absolute top-[var(--schedule-top)] right-2 -translate-y-1/2 text-right text-micro whitespace-nowrap text-muted-fg tabular-nums",
              { "z-20 font-medium text-destructive": minute === currentMinute }
            )}
            key={minute}
            style={tickStyle}
          >
            {formatTimeMinute(clock?.minute ?? minute, timeFormat)}
            {clock?.offset ? (
              <span className="block">UTC{clock.offset}</span>
            ) : null}
          </span>
        );
      })}
    </div>
  );
};

type PositionedItem = {
  column: number;
  columns: number;
  item: ScheduleItem;
};

type SlotSelection = {
  anchorMinute: number;
  date: string;
  minute: number;
  originY: number;
  phase: "pending" | "selecting";
  pointerId: number;
};

const positionTimedItems = (items: ScheduleItem[]): PositionedItem[] => {
  const sorted = items
    .filter((item) => !item.allDay)
    .toSorted(
      (left, right) =>
        left.startMinute - right.startMinute || right.endMinute - left.endMinute
    );
  const result: PositionedItem[] = [];
  let cluster: PositionedItem[] = [];
  let columnEnds: number[] = [];
  let clusterEnd = 0;

  for (const item of sorted) {
    if (cluster.length > 0 && item.startMinute >= clusterEnd) {
      for (const entry of cluster) {
        entry.columns = columnEnds.length;
      }
      result.push(...cluster);
      cluster = [];
      columnEnds = [];
    }

    const occupiedEndMinute = Math.max(
      item.endMinute,
      item.startMinute + (24 * 60) / hourHeight
    );
    const freeColumn = columnEnds.findIndex((end) => end <= item.startMinute);
    const column = freeColumn === -1 ? columnEnds.length : freeColumn;
    columnEnds[column] = occupiedEndMinute;
    cluster.push({ column, columns: 1, item });
    clusterEnd = Math.max(clusterEnd, occupiedEndMinute);
  }

  for (const entry of cluster) {
    entry.columns = columnEnds.length;
  }
  result.push(...cluster);
  return result;
};

export const Schedule = ({
  axes,
  currentMinute,
  dates,
  items,
  onDateChange,
  onEventClick,
  onEventMove,
  onEventResize,
  onSlotCreate,
  selectedDate,
  selectedDayHeaderRef,
  selectedId,
  timeZoneLabel,
  today,
  view,
}: ScheduleProps) => {
  const { timeFormat } = useDateTimePreferences();
  const scrollRef = useRef<HTMLDivElement>(null);
  const monthAnchorRef = useRef<{ date: string; offset: number } | null>(null);
  const monthViewportRef = useRef<string | null>(null);
  const reportedDateRef = useRef<string | null>(null);
  const positionedScrollRef = useRef<number | null>(null);
  const wheelGestureRef = useRef({
    distance: 0,
    lastEvent: 0,
    navigated: false,
  });
  const eventDrag = useScheduleEventDrag({
    axes,
    hourHeight,
    items,
    onEventMove,
    rangeKey: `${view}:${dates.join(",")}`,
    scrollRef,
    timeFormat,
  });
  const slotHelpId = useId();
  const selectionRef = useRef<SlotSelection | null>(null);
  const suppressSlotClickRef = useRef(false);
  const [selection, setSelection] = useState<SlotSelection | null>(null);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [resize, setResize] = useState<{
    date: string;
    endMinute: number;
    id: string;
    originMinute: number;
    originY: number;
    startMinute: number;
  } | null>(null);
  const monthWeeks = useMemo(
    () =>
      view === "month"
        ? Array.from({ length: Math.ceil(dates.length / 7) }, (_, index) =>
            dates.slice(index * 7, index * 7 + 7)
          )
        : [],
    [dates, view]
  );

  const recordMonthScroll = useEffectEvent((navigate: boolean) => {
    const element = scrollRef.current;
    if (view !== "month" || !element || !onDateChange) {
      return;
    }
    const bounds = element.getBoundingClientRect();
    const headerHeight =
      element.querySelector<HTMLElement>("[data-schedule-weekdays]")
        ?.offsetHeight ?? 0;
    const rows = [
      ...element.querySelectorAll<HTMLElement>("[data-schedule-week]"),
    ];
    const anchor = rows.find(
      (row) => row.getBoundingClientRect().bottom > bounds.top + headerHeight
    );
    if (anchor?.dataset.scheduleWeek) {
      monthAnchorRef.current = {
        date: anchor.dataset.scheduleWeek,
        offset: anchor.getBoundingClientRect().top - bounds.top,
      };
    }
    if (!navigate) {
      return;
    }
    if (
      positionedScrollRef.current !== null &&
      Math.abs(element.scrollTop - positionedScrollRef.current) < 1
    ) {
      positionedScrollRef.current = null;
      return;
    }
    positionedScrollRef.current = null;
    if (eventDrag.activeRef.current) {
      return;
    }
    const midpoint =
      bounds.top + headerHeight + (element.clientHeight - headerHeight) / 2;
    const visible = rows.find((row) => {
      const rowBounds = row.getBoundingClientRect();
      return rowBounds.top <= midpoint && rowBounds.bottom > midpoint;
    });
    const nextDate = visible?.dataset.scheduleFocusDate;
    if (
      nextDate &&
      nextDate !== selectedDate &&
      nextDate !== reportedDateRef.current
    ) {
      reportedDateRef.current = nextDate;
      onDateChange(nextDate);
    }
  });

  useLayoutEffect(() => {
    const element = scrollRef.current;
    const [firstDate] = dates;
    if (
      view !== "month" ||
      !element ||
      !firstDate ||
      !selectedDate ||
      !onDateChange
    ) {
      monthViewportRef.current = null;
      return;
    }
    const previous = monthViewportRef.current;
    const externalNavigation =
      !previous ||
      (selectedDate !== previous && selectedDate !== reportedDateRef.current);
    const headerHeight =
      element.querySelector<HTMLElement>("[data-schedule-weekdays]")
        ?.offsetHeight ?? 0;
    if (externalNavigation) {
      const row = [
        ...element.querySelectorAll<HTMLElement>("[data-schedule-week]"),
      ].find((candidate) => {
        const start = candidate.dataset.scheduleWeek;
        const end = candidate.dataset.scheduleWeekEnd;
        return (
          start !== undefined &&
          end !== undefined &&
          selectedDate >= start &&
          selectedDate <= end
        );
      });
      if (row) {
        element.scrollTop +=
          row.getBoundingClientRect().top -
          element.getBoundingClientRect().top -
          headerHeight;
        positionedScrollRef.current = element.scrollTop;
      }
      reportedDateRef.current = null;
    } else if (monthAnchorRef.current) {
      const anchor = monthAnchorRef.current;
      const row = element.querySelector<HTMLElement>(
        `[data-schedule-week="${anchor.date}"]`
      );
      if (row) {
        element.scrollTop +=
          row.getBoundingClientRect().top -
          element.getBoundingClientRect().top -
          anchor.offset;
        positionedScrollRef.current = element.scrollTop;
      }
    }
    monthViewportRef.current = selectedDate;
    recordMonthScroll(false);
  }, [dates, items, onDateChange, selectedDate, view]);

  const navigateWithWheel = useEffectEvent((event: WheelEvent) => {
    const element = scrollRef.current;
    if (
      !element ||
      !onDateChange ||
      !selectedDate ||
      event.ctrlKey ||
      eventDrag.activeRef.current ||
      selectionRef.current ||
      resize
    ) {
      return;
    }
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
    if (!horizontal && !event.shiftKey) {
      return;
    }
    const delta = horizontal ? event.deltaX : event.deltaY;
    const canScroll =
      delta > 0
        ? element.scrollLeft + element.clientWidth < element.scrollWidth - 1
        : element.scrollLeft > 1;
    if (canScroll) {
      return;
    }
    event.preventDefault();
    const gesture = wheelGestureRef.current;
    const now = performance.now();
    if (now - gesture.lastEvent > 180) {
      gesture.distance = 0;
      gesture.navigated = false;
    }
    gesture.lastEvent = now;
    gesture.distance += delta * (event.deltaMode === 1 ? 16 : 1);
    if (gesture.navigated || Math.abs(gesture.distance) < 80) {
      return;
    }
    gesture.navigated = true;
    const next = new Date(`${selectedDate}T12:00:00Z`);
    next.setUTCDate(
      next.getUTCDate() +
        Math.sign(gesture.distance) * (view === "week" ? 7 : 1)
    );
    onDateChange(next.toISOString().slice(0, 10));
  });
  useEffect((): (() => void) | undefined => {
    const element = scrollRef.current;
    if (!element) {
      return undefined;
    }
    if (view === "month") {
      const onScroll = () => {
        recordMonthScroll(true);
      };
      element.addEventListener("scroll", onScroll);
      return () => {
        element.removeEventListener("scroll", onScroll);
      };
    }
    if (view !== "day" && view !== "week") {
      return undefined;
    }
    const onWheel = (event: WheelEvent) => {
      navigateWithWheel(event);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", onWheel);
    };
  }, [view]);

  const slotsByDate = useMemo(() => {
    if (view !== "day" && view !== "week") {
      return new Map<string, ReactNode>();
    }
    const firstSlot = dates.find((day) => axes?.get(day)?.length !== 0);
    return new Map(
      dates.map((date) => {
        const axis = axes?.get(date);
        const length = axis?.length ?? 1440;
        const dateLabel = dateFormatter.format(new Date(`${date}T12:00:00Z`));
        const focusMinute = Math.max(
          0,
          Math.min(540, Math.ceil(length / 15) * 15 - 15)
        );
        return [
          date,
          Array.from({ length: Math.ceil(length / 15) }, (_, index) => {
            const minute = index * 15;
            const clock = axis?.clockTimeAt(minute);
            const label = formatTimeMinute(
              clock?.minute ?? minute,
              timeFormat,
              clock?.offset
            );
            const slotStyle: ScheduleStyle = {
              "--schedule-height": `${(Math.min(15, length - minute) * hourHeight) / 60}px`,
              "--schedule-top": `${(minute * hourHeight) / 60}px`,
            };
            return (
              <button
                aria-describedby={slotHelpId}
                aria-label={`Create event on ${dateLabel} at ${label}`}
                className={cn(
                  "focus-inset absolute inset-x-0 top-[var(--schedule-top)] h-[var(--schedule-height)] cursor-crosshair text-left outline-none hover:bg-control-hover focus-visible:z-10 focus-visible:bg-control-hover focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset",
                  {
                    "before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:border-t before:border-border/60":
                      axis?.hasClockChange !== true && minute % 60 === 0,
                  }
                )}
                data-slot-date={date}
                data-slot-minute={minute}
                key={minute}
                style={slotStyle}
                tabIndex={date === firstSlot && minute === focusMinute ? 0 : -1}
                type="button"
              />
            );
          }),
        ] as const;
      })
    );
  }, [axes, dates, slotHelpId, timeFormat, view]);

  const days = useMemo(() => {
    const grouped = new Map<string, ScheduleItem[]>(
      dates.map((date) => [date, []])
    );
    for (const item of items) {
      grouped.get(item.date)?.push(item);
    }
    for (const dayItems of grouped.values()) {
      dayItems.sort(
        (left, right) =>
          Number(right.allDay) - Number(left.allDay) ||
          left.startMinute - right.startMinute
      );
    }
    return grouped;
  }, [dates, items]);

  const positionedDays = useMemo(
    () =>
      new Map(
        dates.map((date) => [date, positionTimedItems(days.get(date) ?? [])])
      ),
    [dates, days]
  );

  useEffect(() => {
    if ((view === "day" || view === "week") && scrollRef.current) {
      scrollRef.current.scrollTop = 7.75 * hourHeight;
    }
  }, [view]);

  const moveSlotFocus = (
    event: KeyboardEvent<HTMLDivElement>,
    date: string,
    minute: number
  ) => {
    let targetMinute = minute;
    let targetDate = date;
    switch (event.key) {
      case "ArrowUp": {
        targetMinute -= 15;
        break;
      }
      case "ArrowDown": {
        targetMinute += 15;
        break;
      }
      case "ArrowLeft": {
        targetDate = dates[dates.indexOf(date) - 1] ?? date;
        break;
      }
      case "ArrowRight": {
        targetDate = dates[dates.indexOf(date) + 1] ?? date;
        break;
      }
      case "Home": {
        targetMinute = 0;
        break;
      }
      case "End": {
        targetMinute = (axes?.get(date)?.length ?? 1440) - 1;
        break;
      }
      case "PageUp": {
        targetMinute -= 120;
        break;
      }
      case "PageDown": {
        targetMinute += 120;
        break;
      }
      default: {
        return;
      }
    }
    event.preventDefault();
    const targetLength = axes?.get(targetDate)?.length ?? 1440;
    const targetSlot =
      Math.max(
        0,
        Math.min(
          Math.ceil(targetLength / 15) - 1,
          Math.floor(targetMinute / 15)
        )
      ) * 15;
    scrollRef.current
      ?.querySelector<HTMLButtonElement>(
        `[data-slot-date="${targetDate}"][data-slot-minute="${targetSlot}"]`
      )
      ?.focus();
  };

  const renderEvent = (
    item: ScheduleItem,
    presentation: "timed" | "compact" | "agenda" = "timed"
  ) => {
    const compact = presentation !== "timed";
    const selected = selectedId === item.id;
    const duration = item.endMinute - item.startMinute;
    const clocks = item.allDay
      ? undefined
      : axes?.get(item.date)?.clockTimesAt(item.startMinute, item.endMinute);
    const startLabel = formatTimeMinute(
      clocks?.startTime.minute ?? item.startMinute,
      timeFormat,
      clocks?.startTime.offset
    );
    const endLabel = formatTimeMinute(
      clocks?.endTime.minute ?? item.endMinute,
      timeFormat,
      clocks?.endTime.offset
    );
    const hasOffset = Boolean(
      clocks?.startTime.offset || clocks?.endTime.offset
    );
    const timeLabel = item.allDay ? "all day" : `${startLabel} to ${endLabel}`;
    let actionLabel =
      item.readOnly === true ? "Open event details." : "Open event to edit.";
    if (item.preview) {
      actionLabel = "Unsaved event preview.";
    }
    // Calendar colors come from external calendars and cannot use fixed theme tokens.
    const externalColor =
      item.color && /^#(?:[\da-f]{3}|[\da-f]{6})$/iu.test(item.color)
        ? item.color
        : undefined;
    const eventColorStyle: ScheduleStyle | undefined = externalColor
      ? { "--schedule-event-color": externalColor }
      : undefined;
    return (
      // Schedule targets need data-sized geometry, drag anchors and dense event typography.
      // Shared Button sizes cannot express this timed positioning or month-row interaction.
      <button
        aria-label={`${item.title}, ${timeLabel}. ${actionLabel}`}
        aria-pressed={item.preview ? undefined : selected}
        className={cn(
          // Keep calendar colors in the marker and wash. Arbitrary provider colors cannot guarantee readable text.
          "group/event focus-inset @container/event-card relative z-10 flex w-full min-w-0 flex-col overflow-hidden rounded-sm px-2 py-1 text-left text-body-sm leading-4 text-fg transition-colors duration-150 ease-out before:absolute before:inset-y-0 before:start-0 before:w-0.5 before:bg-(--schedule-event-color) focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset data-dragging:opacity-35 motion-reduce:transition-none",
          !externalColor && toneClasses[item.tone ?? "primary"],
          {
            "bg-[color-mix(in_oklab,var(--schedule-event-color)_13%,var(--panel))] enabled:hover:bg-[color-mix(in_oklab,var(--schedule-event-color)_19%,var(--panel))]":
              !selected && !item.preview && presentation !== "agenda",
            "bg-[color-mix(in_oklab,var(--schedule-event-color)_24%,var(--panel))] shadow-surface":
              selected && !item.preview,
            "enabled:hover:bg-control-hover":
              !selected && presentation === "agenda",
            "h-full": !compact,
            "min-h-7 justify-center ps-3": presentation === "agenda",
            "outline-2 -outline-offset-2 outline-[color-mix(in_oklab,var(--schedule-event-color)_65%,var(--fg))] before:hidden":
              selected || item.preview,
            "outline-dotted": item.preview,
            "py-0.5": !compact && !item.allDay && duration < 60,
            "py-1 text-caption": presentation === "compact",
            "transition-[opacity,scale] duration-(--app-motion-duration-enter) ease-(--app-motion-ease-out) motion-reduce:transition-opacity starting:scale-[0.98] starting:opacity-0 motion-reduce:starting:scale-100":
              item.preview,
          }
        )}
        data-selected={selected || undefined}
        data-schedule-event=""
        data-schedule-event-date={item.date}
        data-schedule-event-id={item.id}
        data-schedule-event-occurrence={item.occurrenceId}
        disabled={item.preview}
        draggable={false}
        key={`${item.occurrenceId ?? item.id}:${item.date}`}
        onClick={(event) => {
          if (
            item.preview ||
            (event.detail !== 0 && eventDrag.consumeClick())
          ) {
            return;
          }
          setExpandedDate(null);
          onEventClick(item.id);
        }}
        onKeyDown={eventDrag.handleKeyDown}
        onLostPointerCapture={eventDrag.handleCancel}
        onPointerCancel={eventDrag.handleCancel}
        onPointerDown={(event) => {
          if (presentation !== "agenda" && item.readOnly !== true) {
            eventDrag.handlePointerDown(event, item, !compact && !item.allDay);
          }
        }}
        onPointerMove={eventDrag.handlePointerMove}
        onPointerUp={eventDrag.handlePointerUp}
        style={eventColorStyle}
        title={`${item.title}${item.allDay ? "" : `, ${timeLabel}`}${item.detail ? `, ${item.detail}` : ""}`}
        type="button"
      >
        <span
          className={cn("w-full shrink-0 font-medium", {
            "line-clamp-2": !compact && duration >= 75,
            truncate: compact || duration < 75,
          })}
        >
          {presentation === "compact" && !item.allDay ? (
            <span className="mr-1 font-normal">{startLabel}</span>
          ) : null}
          {item.title}
        </span>
        {((!compact && duration >= 45) || hasOffset) && !item.allDay ? (
          <span
            className={cn(
              "mt-0.5 w-full shrink-0 truncate text-caption text-fg/80 tabular-nums",
              {
                "hidden @min-[4rem]/event-card:block": !hasOffset,
              }
            )}
          >
            {startLabel}
            <span
              className={cn({
                "hidden @min-[6rem]/event-card:inline":
                  timeFormat !== "12h" && !hasOffset,
                "hidden @min-[8rem]/event-card:inline":
                  timeFormat === "12h" && !hasOffset,
              })}
            >{` to ${endLabel}`}</span>
          </span>
        ) : null}
        {!compact && duration >= 90 && item.detail ? (
          <span className="hidden w-full shrink-0 truncate text-micro text-fg/80 @min-[8rem]/event-card:block">
            {item.detail}
          </span>
        ) : null}
      </button>
    );
  };

  const renderAgendaDay = (date: string, dayItems: ScheduleItem[]) => (
    <section
      className="space-y-4"
      data-selected-date={date === selectedDate || undefined}
      key={date}
    >
      {view === "agenda" ? (
        <h3
          ref={date === selectedDate ? selectedDayHeaderRef : undefined}
          className={cn("text-body-sm font-medium", {
            "text-primary": date === today,
          })}
        >
          {dateFormatter.format(new Date(`${date}T12:00:00Z`))}
          {date === today ? (
            <span className="ml-2 text-caption font-normal">Today</span>
          ) : null}
          {date === selectedDate ? (
            <span className="sr-only">, selected date</span>
          ) : null}
        </h3>
      ) : null}
      <div className="space-y-2">
        {dayItems.length === 0 ? (
          <p className="text-caption text-muted-fg">No events on this day.</p>
        ) : null}
        {dayItems.map((item) => {
          const clock = item.allDay
            ? undefined
            : axes?.get(item.date)?.clockTimeAt(item.startMinute);
          return (
            <div
              className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3"
              key={`${item.occurrenceId ?? item.id}:${date}`}
            >
              <p className="text-caption text-muted-fg tabular-nums">
                {item.allDay
                  ? "All day"
                  : formatTimeMinute(
                      clock?.minute ?? item.startMinute,
                      timeFormat,
                      clock?.offset
                    )}
              </p>
              {renderEvent(item, "agenda")}
            </div>
          );
        })}
      </div>
    </section>
  );

  if (view === "agenda") {
    const occupied = [...days].filter(
      ([date, dayItems]) => dayItems.length > 0 || date === selectedDate
    );
    return (
      <div
        aria-label="Calendar agenda"
        className={cn(scheduleFrameClassName, "space-y-6 px-2 py-3")}
      >
        {occupied.length === 0 ? (
          <div className="flex min-h-64 flex-col items-center justify-center gap-3 text-center">
            <p className="text-body-sm text-muted-fg">
              No events in this date range.
            </p>
            {dates[0] ? (
              <Button
                onClick={() => {
                  onSlotCreate({
                    allDay: false,
                    date: dates[0] ?? today,
                    minute: 540,
                  });
                }}
              >
                Create event
              </Button>
            ) : null}
          </div>
        ) : (
          occupied.map(([date, dayItems]) => renderAgendaDay(date, dayItems))
        )}
      </div>
    );
  }

  if (view === "month") {
    const month = selectedDate?.slice(0, 7) ?? dates[20]?.slice(0, 7);
    return (
      <div
        aria-label="Month calendar, scroll to browse months"
        className={cn(
          scheduleFrameClassName,
          "flex flex-col px-2 [overflow-anchor:none]"
        )}
        ref={scrollRef}
      >
        <div
          className="sticky top-0 z-30 grid min-w-xl shrink-0 grid-cols-7 bg-panel"
          data-schedule-weekdays=""
        >
          {dates.slice(0, 7).map((date) => (
            <div
              className="px-3 py-3 text-center text-caption text-muted-fg"
              key={date}
            >
              {weekdayFormatter.format(new Date(`${date}T12:00:00Z`))}
            </div>
          ))}
        </div>
        <div className="min-w-xl pb-2">
          {monthWeeks.map((week) => (
            <div
              className="grid grid-cols-7"
              data-schedule-focus-date={week[3] ?? week[0]}
              data-schedule-week={week[0]}
              data-schedule-week-end={week.at(-1)}
              key={week[0]}
            >
              {week.map((date) => {
                const dayItems = (days.get(date) ?? []).toSorted(
                  (left, right) =>
                    Number(Boolean(right.preview)) -
                    Number(Boolean(left.preview))
                );
                const dateVariant =
                  date === selectedDate ? "secondary" : "ghost";
                return (
                  <div
                    className="min-h-28 min-w-0 border-t border-r border-border/60 px-2 py-3 data-schedule-drop-active:bg-primary/5 nth-[7n]:border-r-0"
                    data-schedule-drop-date={date}
                    data-schedule-drop-kind="date"
                    data-selected-date={date === selectedDate || undefined}
                    key={date}
                    role="presentation"
                    onClick={(event) => {
                      if (
                        event.detail <= 1 &&
                        event.target instanceof Element &&
                        event.currentTarget.contains(event.target) &&
                        !event.target.closest("button")
                      ) {
                        onSlotCreate({ allDay: true, date, minute: 0 });
                      }
                    }}
                  >
                    <div className="mb-2 flex items-center justify-between">
                      <Button
                        aria-label={`Create event on ${dateFormatter.format(new Date(`${date}T12:00:00Z`))}`}
                        onClick={(event) => {
                          if (event.detail <= 1) {
                            onSlotCreate({ allDay: true, date, minute: 0 });
                          }
                        }}
                        size="sm"
                        variant={date === today ? "default" : dateVariant}
                      >
                        <span
                          className={cn("tabular-nums", {
                            "text-fg":
                              date !== today && date.slice(0, 7) === month,
                          })}
                        >
                          {date.endsWith("-01")
                            ? `${monthFormatter.format(new Date(`${date}T12:00:00Z`))} 1`
                            : Number(date.slice(8))}
                          {date === selectedDate ? (
                            <span className="sr-only">, selected date</span>
                          ) : null}
                        </span>
                      </Button>
                    </div>
                    <div className="space-y-1">
                      {dayItems
                        .slice(0, 3)
                        .map((item) => renderEvent(item, "compact"))}
                      {dayItems.length > 3 ? (
                        <Popover
                          open={expandedDate === date}
                          onOpenChange={(open) => {
                            setExpandedDate(open ? date : null);
                          }}
                        >
                          <PopoverTrigger
                            render={<Button size="xs" variant="ghost" />}
                          >
                            +{dayItems.length - 3} more
                          </PopoverTrigger>
                          <PopoverContent align="start" scrollable size="sm">
                            <PopoverTitle className="mb-3">
                              {dateFormatter.format(
                                new Date(`${date}T12:00:00Z`)
                              )}
                            </PopoverTitle>
                            {renderAgendaDay(date, dayItems)}
                          </PopoverContent>
                        </Popover>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  }

  const sharedAxis =
    view === "day" && dates[0] ? axes?.get(dates[0]) : undefined;
  const { minWidthRem, rulerRem, timeGridDays, transitionDays } =
    getScheduleTimeGrid({ axes, dates, timeFormat, view });
  const rulerWidth = `${rulerRem}rem`;
  const columnStyle: ScheduleStyle = {
    "--schedule-columns": `${rulerWidth} ${timeGridDays
      .map(({ showDayRuler }) =>
        showDayRuler
          ? `minmax(${dayWidthRem + rulerRem}rem, 1fr)`
          : `minmax(${dayWidthRem}rem, 1fr)`
      )
      .join(" ")}`,
    "--schedule-min-width": `${minWidthRem}rem`,
    "--schedule-ruler-width": rulerWidth,
  };
  const todayAxis = axes?.get(today);
  const showCurrentTime = currentMinute !== undefined && dates.includes(today);
  const currentTimeStyle: ScheduleStyle = {
    "--schedule-top": `${((currentMinute ?? 0) * hourHeight) / 60}px`,
  };
  const selectionLength =
    (selection && axes?.get(selection.date)?.length) ?? 1440;
  const selectionStart = selection
    ? Math.min(selectionLength, selection.anchorMinute, selection.minute)
    : 0;
  const selectionEnd = selection
    ? Math.min(
        selectionLength,
        Math.max(selectionStart + 15, selection.anchorMinute, selection.minute)
      )
    : 0;
  const selectionClocks = selection
    ? axes?.get(selection.date)?.clockTimesAt(selectionStart, selectionEnd)
    : undefined;
  const selectionStyle: ScheduleStyle = {
    "--schedule-height": `${((selectionEnd - selectionStart) * hourHeight) / 60}px`,
    "--schedule-top": `${(selectionStart * hourHeight) / 60}px`,
  };
  return (
    <div
      aria-label={`${view === "day" ? "Day" : "Week"} calendar`}
      className={scheduleFrameClassName}
      ref={scrollRef}
    >
      <p className="sr-only" id={slotHelpId}>
        Drag to choose a time range, or double-click to create an event. Use
        arrow keys to choose a time in 15-minute steps and Enter to create an
        event. Press Escape to cancel a selection. Open any event to edit its
        date and time.
      </p>
      <div
        className="sticky top-0 z-30 w-full min-w-[var(--schedule-min-width)] bg-panel"
        style={columnStyle}
      >
        <div className="grid grid-cols-[var(--schedule-columns)] border-b border-border/60">
          <div className="sticky left-0 z-20 flex items-center justify-end truncate bg-panel pr-2 text-micro text-muted-fg">
            {sharedAxis?.hasClockChange === true || transitionDays.length > 0
              ? "Time"
              : timeZoneLabel}
          </div>
          {dates.map((date) => (
            <div
              aria-current={date === today ? "date" : undefined}
              className={cn(
                "flex h-10 min-w-0 scroll-ml-[var(--schedule-ruler-width)] items-center justify-center gap-1.5 px-2 text-body-sm",
                {
                  "font-medium text-fg": date === today,
                  "text-muted-fg": date !== today,
                }
              )}
              data-selected-date={date === selectedDate || undefined}
              key={date}
              ref={date === selectedDate ? selectedDayHeaderRef : undefined}
            >
              <span className="truncate">
                {weekdayFormatter.format(new Date(`${date}T12:00:00Z`))}
              </span>
              <span
                className={cn("tabular-nums", {
                  "inline-flex size-6 items-center justify-center rounded-full bg-primary text-primary-fg shadow-surface":
                    date === today,
                })}
              >
                {Number(date.slice(8))}
                {date === selectedDate ? (
                  <span className="sr-only">, selected date</span>
                ) : null}
              </span>
            </div>
          ))}
          <div className="sticky left-0 z-20 flex items-center justify-end border-t border-border/60 bg-panel pr-2 text-micro whitespace-nowrap text-muted-fg">
            All day
          </div>
          {dates.map((date) => (
            <div
              className="relative min-h-9 space-y-1 border-t border-l border-border/60 px-0.5 py-1 data-schedule-drop-active:bg-primary/5"
              data-schedule-drop-date={date}
              data-schedule-drop-kind="all-day"
              data-selected-date={date === selectedDate || undefined}
              key={date}
            >
              {/* Native hit areas fill each all-day cell without adding a separate control row. */}
              <button
                aria-label={`Create all-day event on ${date}`}
                className="focus-inset absolute inset-0 outline-none hover:bg-control-hover focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset"
                onClick={(event) => {
                  if (event.detail <= 1) {
                    onSlotCreate({ allDay: true, date, minute: 0 });
                  }
                }}
                type="button"
              />
              {(days.get(date) ?? [])
                .filter((item) => item.allDay)
                .map((item) => renderEvent(item, "compact"))}
            </div>
          ))}
        </div>
      </div>
      <div
        className="grid w-full min-w-[var(--schedule-min-width)] grid-cols-[var(--schedule-columns)]"
        style={columnStyle}
      >
        <ScheduleTimeRuler
          axis={sharedAxis}
          className="sticky left-0 z-20 bg-panel"
          currentMinute={
            showCurrentTime &&
            (view === "day" || todayAxis?.hasClockChange !== true)
              ? currentMinute
              : undefined
          }
          timeFormat={timeFormat}
        />
        {timeGridDays.map(({ axis, date, length, showDayRuler }) => {
          const dayHeightStyle: ScheduleStyle = {
            "--schedule-height": `${(length * hourHeight) / 60}px`,
          };
          return (
            <div
              className={cn(
                "relative h-[var(--schedule-height)] self-start border-l border-border/60 data-schedule-drop-active:bg-primary/5",
                { "ml-[var(--schedule-ruler-width)]": showDayRuler }
              )}
              data-schedule-drop-date={date}
              data-schedule-drop-kind="time"
              data-selected-date={date === selectedDate || undefined}
              key={date}
              onClick={(event) => {
                const button = event.target;
                if (
                  !(button instanceof HTMLButtonElement) ||
                  !Object.hasOwn(button.dataset, "slotMinute")
                ) {
                  return;
                }
                const minute = Number(button.dataset.slotMinute);
                if (
                  event.detail <= 1 &&
                  (event.detail === 0 || !suppressSlotClickRef.current)
                ) {
                  onSlotCreate({ allDay: false, date, minute });
                }
              }}
              onKeyDown={(event) => {
                const button = event.target;
                if (
                  !(button instanceof HTMLButtonElement) ||
                  !Object.hasOwn(button.dataset, "slotMinute")
                ) {
                  return;
                }
                const minute = Number(button.dataset.slotMinute);
                if (event.key === "Escape" && selectionRef.current) {
                  const { pointerId } = selectionRef.current;
                  selectionRef.current = null;
                  suppressSlotClickRef.current = true;
                  setSelection(null);
                  if (button.hasPointerCapture(pointerId)) {
                    button.releasePointerCapture(pointerId);
                  }
                  event.preventDefault();
                  return;
                }
                moveSlotFocus(event, date, minute);
              }}
              onLostPointerCapture={() => {
                if (selectionRef.current) {
                  selectionRef.current = null;
                  suppressSlotClickRef.current = true;
                  setSelection(null);
                }
              }}
              onPointerCancel={() => {
                selectionRef.current = null;
                suppressSlotClickRef.current = true;
                setSelection(null);
              }}
              onPointerDown={(event) => {
                const button = event.target;
                if (
                  !(button instanceof HTMLButtonElement) ||
                  !Object.hasOwn(button.dataset, "slotMinute")
                ) {
                  return;
                }
                suppressSlotClickRef.current = false;
                // Touch keeps native vertical scrolling.
                if (
                  event.button !== 0 ||
                  !event.isPrimary ||
                  event.pointerType === "touch" ||
                  eventDrag.activeRef.current ||
                  resize
                ) {
                  return;
                }
                const anchorMinute = Number(button.dataset.slotMinute);
                event.preventDefault();
                button.focus({ preventScroll: true });
                button.setPointerCapture(event.pointerId);
                selectionRef.current = {
                  anchorMinute,
                  date,
                  minute: anchorMinute,
                  originY: event.clientY,
                  phase: "pending",
                  pointerId: event.pointerId,
                };
              }}
              onPointerMove={(event) => {
                const button = event.target;
                if (
                  !(button instanceof HTMLButtonElement) ||
                  !Object.hasOwn(button.dataset, "slotMinute")
                ) {
                  return;
                }
                const activeSelection = selectionRef.current;
                if (
                  !activeSelection ||
                  activeSelection.pointerId !== event.pointerId ||
                  (activeSelection.phase === "pending" &&
                    Math.abs(event.clientY - activeSelection.originY) < 4)
                ) {
                  return;
                }
                const bounds = event.currentTarget.getBoundingClientRect();
                const position =
                  ((event.clientY - bounds.top) * 60) / hourHeight;
                const nextMinute = Math.max(
                  0,
                  Math.min(length, Math.round(position / 15) * 15)
                );
                if (
                  activeSelection.phase === "selecting" &&
                  activeSelection.minute === nextMinute
                ) {
                  return;
                }
                const nextSelection: SlotSelection = {
                  ...activeSelection,
                  minute: nextMinute,
                  phase: "selecting",
                };
                selectionRef.current = nextSelection;
                setSelection(nextSelection);
              }}
              onPointerUp={(event) => {
                const button = event.target;
                if (
                  !(button instanceof HTMLButtonElement) ||
                  !Object.hasOwn(button.dataset, "slotMinute")
                ) {
                  return;
                }
                const activeSelection = selectionRef.current;
                if (activeSelection?.pointerId !== event.pointerId) {
                  return;
                }
                selectionRef.current = null;
                setSelection(null);
                if (button.hasPointerCapture(event.pointerId)) {
                  button.releasePointerCapture(event.pointerId);
                }
                if (activeSelection.phase !== "selecting") {
                  return;
                }
                suppressSlotClickRef.current = true;
                const startMinute = Math.min(
                  activeSelection.anchorMinute,
                  activeSelection.minute
                );
                onSlotCreate({
                  allDay: false,
                  date: activeSelection.date,
                  endMinute: Math.min(
                    length,
                    Math.max(
                      startMinute + 15,
                      activeSelection.anchorMinute,
                      activeSelection.minute
                    )
                  ),
                  minute: startMinute,
                });
              }}
              role="presentation"
              style={dayHeightStyle}
            >
              {showDayRuler ? (
                <ScheduleTimeRuler
                  axis={axis}
                  className="pointer-events-none absolute inset-y-0 right-full w-[var(--schedule-ruler-width)] border-l border-border/60"
                  currentMinute={
                    showCurrentTime && date === today
                      ? currentMinute
                      : undefined
                  }
                  timeFormat={timeFormat}
                />
              ) : null}
              {axis?.hasClockChange === true
                ? [0, ...axis.hourMarks].map((minute) => {
                    const tickStyle: ScheduleStyle = {
                      "--schedule-top": `${(minute * hourHeight) / 60}px`,
                    };
                    return (
                      <div
                        aria-hidden
                        className="pointer-events-none absolute inset-x-0 top-[var(--schedule-top)] z-1 border-t border-border/60"
                        key={minute}
                        style={tickStyle}
                      />
                    );
                  })
                : null}
              {slotsByDate.get(date)}
              {(positionedDays.get(date) ?? []).map(
                ({ column, columns: count, item }) => {
                  const endMinute =
                    resize?.id === item.id && resize.date === date
                      ? Math.min(length, resize.endMinute)
                      : item.endMinute;
                  const eventStyle: ScheduleStyle = {
                    "--schedule-height": `${Math.max(24, ((endMinute - item.startMinute) * hourHeight) / 60)}px`,
                    "--schedule-left": `${(column * 100) / count}%`,
                    "--schedule-top": `${(item.startMinute * hourHeight) / 60}px`,
                    "--schedule-width": `${100 / count}%`,
                  };
                  return (
                    <div
                      className="group/event-slot absolute top-[var(--schedule-top)] left-[var(--schedule-left)] z-10 h-[var(--schedule-height)] w-[var(--schedule-width)] min-w-0 p-0.5"
                      data-schedule-event-slot=""
                      key={`${item.occurrenceId ?? item.id}:${date}`}
                      style={eventStyle}
                    >
                      {renderEvent({ ...item, endMinute })}
                      {onEventResize &&
                      !item.preview &&
                      item.readOnly !== true ? (
                        <IconButtonTooltip label="Resize event, or use arrow keys">
                          <button
                            aria-label={`Resize ${item.title}. Use up or down arrows to adjust by 15 minutes.`}
                            className="absolute inset-x-1 bottom-0.5 z-20 h-2 cursor-ns-resize touch-none rounded-b-sm opacity-0 outline-none group-hover/event-slot:opacity-100 after:mx-auto after:mt-1 after:block after:h-0.5 after:w-6 after:rounded-full after:bg-muted-fg focus-visible:bg-primary focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
                            onClick={(event) => {
                              event.stopPropagation();
                            }}
                            onKeyDown={(event) => {
                              if (
                                event.key !== "ArrowUp" &&
                                event.key !== "ArrowDown"
                              ) {
                                return;
                              }
                              event.preventDefault();
                              const nextEndMinute = Math.min(
                                length,
                                Math.max(
                                  item.startMinute + 15,
                                  item.endMinute +
                                    (event.key === "ArrowDown" ? 15 : -15)
                                )
                              );
                              if (nextEndMinute !== item.endMinute) {
                                onEventResize({
                                  date,
                                  endMinute: nextEndMinute,
                                  id: item.id,
                                });
                              }
                            }}
                            onPointerCancel={() => {
                              setResize(null);
                            }}
                            onPointerDown={(event) => {
                              if (event.button !== 0) {
                                return;
                              }
                              event.preventDefault();
                              event.currentTarget.setPointerCapture(
                                event.pointerId
                              );
                              setResize({
                                date,
                                endMinute: item.endMinute,
                                id: item.id,
                                originMinute: item.endMinute,
                                originY: event.clientY,
                                startMinute: item.startMinute,
                              });
                            }}
                            onPointerMove={(event) => {
                              if (
                                !resize ||
                                resize.id !== item.id ||
                                resize.date !== date
                              ) {
                                return;
                              }
                              const target =
                                Math.round(
                                  (resize.originMinute +
                                    ((event.clientY - resize.originY) * 60) /
                                      hourHeight) /
                                    15
                                ) * 15;
                              const nextEndMinute = Math.min(
                                length,
                                Math.max(resize.startMinute + 15, target)
                              );
                              if (nextEndMinute === resize.endMinute) {
                                return;
                              }
                              setResize({
                                ...resize,
                                endMinute: nextEndMinute,
                              });
                            }}
                            onPointerUp={() => {
                              if (
                                !resize ||
                                resize.id !== item.id ||
                                resize.date !== date
                              ) {
                                return;
                              }
                              if (resize.endMinute !== resize.originMinute) {
                                onEventResize({
                                  date,
                                  endMinute: resize.endMinute,
                                  id: item.id,
                                });
                              }
                              setResize(null);
                            }}
                            type="button"
                          />
                        </IconButtonTooltip>
                      ) : null}
                    </div>
                  );
                }
              )}
              {selection?.date === date ? (
                <div
                  aria-live="polite"
                  className={cn(
                    "pointer-events-none absolute inset-x-0.5 top-[var(--schedule-top)] z-20 h-[var(--schedule-height)] overflow-hidden rounded-sm bg-[color-mix(in_srgb,var(--primary)_30%,var(--card))] px-2 py-1 text-caption font-medium text-fg ring-2 ring-primary",
                    {
                      "flex items-center px-1.5 py-0 text-micro leading-none":
                        selectionEnd - selectionStart < 30,
                    }
                  )}
                  style={selectionStyle}
                >
                  {formatTimeMinute(
                    selectionClocks?.startTime.minute ?? selectionStart,
                    timeFormat,
                    selectionClocks?.startTime.offset
                  )}{" "}
                  to{" "}
                  {formatTimeMinute(
                    selectionClocks?.endTime.minute ?? selectionEnd,
                    timeFormat,
                    selectionClocks?.endTime.offset
                  )}
                </div>
              ) : null}
              {showCurrentTime &&
              date !== today &&
              axis?.hasClockChange !== true &&
              todayAxis?.hasClockChange !== true ? (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 top-[var(--schedule-top)] z-20 border-t border-destructive/35"
                  style={currentTimeStyle}
                />
              ) : null}
              {showCurrentTime &&
              date === today &&
              currentMinute !== undefined ? (
                <div
                  aria-label={`Current time ${formatTimeMinute(axis?.clockTimeAt(currentMinute).minute ?? currentMinute, timeFormat, axis?.clockTimeAt(currentMinute).offset)}`}
                  className="pointer-events-none absolute inset-x-0 top-[var(--schedule-top)] z-20 -mt-px h-0.5 bg-destructive before:absolute before:-top-1.25 before:-left-0.75 before:h-3 before:w-1.5 before:rounded-full before:bg-destructive"
                  style={currentTimeStyle}
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
};
