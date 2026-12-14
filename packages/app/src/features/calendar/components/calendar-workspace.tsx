"use client";

import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  Loading03Icon,
  RefreshIcon,
  Search01Icon,
  SidebarLeftIcon,
} from "@hugeicons/core-free-icons";
import { EmptyMessageState } from "@quieter/app/components/empty-message-state";
import { MobileHeader } from "@quieter/app/components/mobile-header";
import { AssistantSidebarTrigger } from "@quieter/app/features/chat/components/assistant-sidebar-context";
import { useAgentWorkspace } from "@quieter/app/features/chat/domain/workspace-context";
import {
  useMailboxNavigationBlocker,
  useMailboxRouteSearch,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { getAppPresenceMotion } from "@quieter/app/features/motion/app-motion";
import { scheduleBackgroundPrefetch } from "@quieter/app/lib/background-prefetch";
import { calendarEventQueryOptions } from "@quieter/app/lib/calendar-query";
import { openConnectorLink } from "@quieter/app/lib/connectors-query";
import { toastError } from "@quieter/app/lib/error-toast";
import { openGoogleAccountLink } from "@quieter/app/lib/google-account-link";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import type {
  CalendarEvent,
  CalendarEventRef,
  CalendarEventTime,
  CalendarMutationResult,
  CalendarRef,
  CalendarSummary,
  CalendarView,
  CalendarWorkspace as CalendarWorkspaceState,
} from "@quieter/calendar";
import {
  calendarWallTimeToInstant,
  createCalendarDayTimeAxis,
  getZonedDateTimeFields,
  moveCalendarEventTime,
} from "@quieter/calendar/time";
import type { CalendarDayTimeAxis } from "@quieter/calendar/time";
import { ActionFooter } from "@quieter/ui/action-footer";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { entranceMotionVariants } from "@quieter/ui/motion";
import { Pill } from "@quieter/ui/pill";
import { Popover, PopoverContent, PopoverTrigger } from "@quieter/ui/popover";
import { getScheduleTimeGrid, Schedule } from "@quieter/ui/schedule";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import {
  WorkspaceHeader,
  WorkspaceSection,
  workspaceGutterClassName,
} from "@quieter/ui/workspace-section";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCreateStore, useSelector } from "@tanstack/react-store";
import { LazyMotion, domAnimation, m, useReducedMotion } from "motion/react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";

import {
  createCalendarEventEditorStore,
  isCalendarEditorDirty,
} from "../domain/calendar-event-editor";
import {
  addCalendarDays,
  createCalendarEventChanges,
  getCalendarEventKey,
  getCalendarRefKey,
} from "../domain/calendar-event-form";
import type { CalendarEditor } from "../domain/calendar-event-form";
import {
  getVisibleCalendarEventRef,
  toggleCalendarGroupVisibility,
} from "../domain/calendar-groups";
import { isCalendarVersionConflict } from "../domain/calendar-mutation";
import {
  getCalendarPreferencesKey,
  readCalendarPreferences,
} from "../domain/calendar-preferences";
import type { CalendarPreferences } from "../domain/calendar-preferences";
import { prefetchAdjacentCalendarEvents } from "../domain/calendar-prefetch";
import {
  getCalendarSchedule,
  matchesCalendarEvent,
} from "../domain/calendar-schedule";
import { getCalendarWorkspaceRange } from "../domain/calendar-workspace-range";
import { CalendarEventDetails } from "./calendar-event-details";
import { CalendarEventEditor } from "./calendar-event-editor";
import { CalendarSidebar } from "./calendar-sidebar";
import type { CalendarConnectionTarget } from "./calendar-sidebar";
import { CalendarTimeZonePicker } from "./calendar-time-zone-picker";
import { MeetingProposalReview } from "./meeting-proposal-review";
import { useCalendarData } from "./use-calendar-data";

type CalendarConfirmation =
  | { kind: "delete"; event: CalendarEvent }
  | { kind: "move"; event: CalendarEvent; time: CalendarEventTime };

type CalendarUiState = CalendarPreferences & {
  confirmation: CalendarConfirmation | null;
  editor: CalendarEditor | null;
  loadingSeries: boolean;
  pendingConnection: CalendarConnectionTarget | null;
  recurringAction: CalendarEvent | null;
  search: string;
};

type CalendarWorkspaceProps = {
  userId: string;
  isMobileSidebarOpen: boolean;
  onMobileSidebarOpenChange: (open: boolean) => void;
};

const viewOptions = [
  { label: "Day", value: "day" },
  { label: "Week", value: "week" },
  { label: "Month", value: "month" },
  { label: "Agenda", value: "agenda" },
] satisfies { label: string; value: CalendarView }[];

// oxlint-disable-next-line promise/prefer-await-to-callbacks -- Browser subscriptions are the synchronous useSyncExternalStore contract.
const subscribeToOnline = (callback: () => void) => {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
};
const getOnlineSnapshot = () => navigator.onLine;
const getServerOnlineSnapshot = () => true;
const CalendarWorkspaceContent = ({
  isMobileSidebarOpen,
  onMobileSidebarOpenChange,
  userId,
  preview,
}: CalendarWorkspaceProps & { preview: string | null }) => {
  const { timeFormat, weekStartsOn } = useDateTimePreferences();
  const route = useMailboxRouteSearch();
  const { setMailboxSearch } = route;
  const queryClient = useQueryClient();
  const agentWorkspace = useAgentWorkspace();
  const online = useSyncExternalStore(
    subscribeToOnline,
    getOnlineSnapshot,
    getServerOnlineSnapshot
  );
  const reducedMotion = useReducedMotion();
  const view = route.calendarView ?? "week";
  const timeZone =
    route.calendarTimeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [currentInstant, setCurrentInstant] = useState(() =>
    new Date().toISOString()
  );
  useEffect(() => {
    const interval = window.setInterval(() => {
      setCurrentInstant(new Date().toISOString());
    }, 60_000);
    return () => {
      window.clearInterval(interval);
    };
  }, []);
  const now = getZonedDateTimeFields({
    instant: currentInstant,
    timeZone,
  });
  const date = route.calendarDate ?? now.date;
  const range = useMemo(
    () => getCalendarWorkspaceRange({ date, timeZone, view, weekStartsOn }),
    [date, timeZone, view, weekStartsOn]
  );
  const timeAxes = useMemo(
    () =>
      new Map(
        range.dates.map((day) => [
          day,
          createCalendarDayTimeAxis(day, timeZone),
        ])
      ),
    [range.dates, timeZone]
  );
  // Reserve 22rem for the inspector, 1rem for the frame and 1rem for
  // non-overlay scrollbars. Month has a 36rem grid plus 1rem of padding.
  let breakpointRem = 45;
  if (view === "week") {
    const grid = getScheduleTimeGrid({
      axes: timeAxes,
      dates: range.dates,
      timeFormat,
      view,
    });
    breakpointRem = 24 + grid.minWidthRem;
  } else if (view === "month") {
    breakpointRem = 24 + 37;
  }
  const workspaceRef = useRef<HTMLDivElement>(null);
  const selectedDayHeader = useRef<HTMLElement>(null);
  const showSelectedDay = useCallback(
    (header: HTMLElement | null) => {
      selectedDayHeader.current = header;
      header?.scrollIntoView({
        behavior: reducedMotion === true ? "instant" : "smooth",
        block: view === "agenda" ? "start" : "nearest",
        inline: "nearest",
      });
    },
    [reducedMotion, view]
  );
  const navigateToDate = (nextDate: string) => {
    if (date === nextDate) {
      showSelectedDay(selectedDayHeader.current);
    }
    void setMailboxSearch({ calendarDate: nextDate });
  };
  const [wide, setWide] = useState(false);
  useLayoutEffect((): (() => void) | undefined => {
    const element = workspaceRef.current;
    if (!element) {
      return undefined;
    }
    const breakpoint =
      breakpointRem *
      Number(
        getComputedStyle(document.documentElement).fontSize.replace("px", "")
      );
    // Measure before paint so the inspector and grid start at their final widths.
    let { width } = element.getBoundingClientRect();
    // oxlint-disable-next-line react/set-state-in-effect -- The available width comes from the mounted workspace.
    setWide(width >= breakpoint);
    const observer = new ResizeObserver(([entry]) => {
      const { width: nextWidth } = entry.contentRect;
      if (nextWidth !== width) {
        width = nextWidth;
        setWide(width >= breakpoint);
        if (view === "week") {
          showSelectedDay(selectedDayHeader.current);
        }
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [breakpointRem, showSelectedDay, view]);
  const nowAxis = timeAxes.get(now.date);
  const currentMinute = nowAxis
    ? Math.floor(nowAxis.minuteAt(currentInstant))
    : undefined;
  const timedView = view === "day" || view === "week";
  const preferencesKey = getCalendarPreferencesKey(userId, preview);
  const initialPreferences = useMemo(
    () => readCalendarPreferences(preferencesKey),
    [preferencesKey]
  );
  const store = useCreateStore<CalendarUiState>({
    ...initialPreferences,
    confirmation: null,
    editor: null,
    loadingSeries: false,
    pendingConnection: null,
    recurringAction: null,
    search: "",
  });
  const ui = useSelector(store, (current) => current);
  const updatePreferences = (changes: Partial<CalendarPreferences>) => {
    store.setState((current) => ({ ...current, ...changes }));
    const { defaultCalendarKey, hiddenCalendarKeys, sidebarCollapsed } =
      store.get();
    try {
      window.localStorage.setItem(
        preferencesKey,
        JSON.stringify({
          defaultCalendarKey,
          hiddenCalendarKeys,
          sidebarCollapsed,
        } satisfies CalendarPreferences)
      );
    } catch {
      // Persistence is optional.
    }
  };
  const [editorSession, setEditorSession] = useState<{
    key: string;
    store: ReturnType<typeof createCalendarEventEditorStore>;
  } | null>(null);
  const discardRequest = useRef<((discard: boolean) => void) | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const settleDiscard = (discard: boolean) => {
    const resolve = discardRequest.current;
    discardRequest.current = null;
    setConfirmDiscard(false);
    resolve?.(discard);
  };
  useEffect(
    () => () => {
      discardRequest.current?.(false);
      discardRequest.current = null;
    },
    []
  );
  const hasDirtyEditor = () =>
    editorSession !== null && isCalendarEditorDirty(editorSession.store.get());
  const askToDiscard = async () => {
    if (discardRequest.current) {
      return false;
    }
    const { promise, resolve } = Promise.withResolvers<boolean>();
    discardRequest.current = resolve;
    setConfirmDiscard(true);
    return await promise;
  };
  const clearEditor = () => {
    editorSession?.store.setState((current) => ({
      ...current,
      values: current.initialValues,
    }));
    store.setState((current) => ({ ...current, editor: null }));
  };
  useMailboxNavigationBlocker({
    enableBeforeUnload: hasDirtyEditor,
    shouldBlockFn: async ({ current, next }) => {
      if (
        current.search.workspace !== "calendar" ||
        !hasDirtyEditor() ||
        (next.pathname === current.pathname &&
          next.search.workspace === "calendar" &&
          next.search.calendarEventId === current.search.calendarEventId &&
          (typeof next.search.calendarEventId !== "string" ||
            (next.search.calendarConnectionId ===
              current.search.calendarConnectionId &&
              next.search.calendarId === current.search.calendarId)))
      ) {
        return false;
      }
      if (!(await askToDiscard())) {
        return true;
      }
      clearEditor();
      return false;
    },
  });
  const replaceEditor = async (action: () => void) => {
    if (hasDirtyEditor()) {
      if (!(await askToDiscard())) {
        return;
      }
      clearEditor();
    }
    action();
  };
  const revealCalendar = useEffectEvent((ref: CalendarRef) => {
    const target = getCalendarRefKey(ref);
    store.setState((current) =>
      current.hiddenCalendarKeys.includes(target)
        ? {
            ...current,
            hiddenCalendarKeys: current.hiddenCalendarKeys.filter(
              (key) => key !== target
            ),
          }
        : current
    );
  });
  useLayoutEffect(() => {
    if (
      route.workspace === "calendar" &&
      route.calendarConnectionId &&
      route.calendarId &&
      route.calendarEventId
    ) {
      revealCalendar({
        calendarId: route.calendarId,
        connectionId: route.calendarConnectionId,
      });
    }
  }, [
    route.calendarConnectionId,
    route.calendarEventId,
    route.calendarId,
    route.workspace,
  ]);
  const data = useCalendarData({
    date,
    dates: range.dates,
    hiddenCalendarKeys: ui.hiddenCalendarKeys,
    preview,
    range: { end: range.end, start: range.start, timeZone },
    userId,
  });
  const requestedEventRef =
    route.calendarConnectionId && route.calendarId && route.calendarEventId
      ? {
          calendarId: route.calendarId,
          connectionId: route.calendarConnectionId,
          eventId: route.calendarEventId,
        }
      : undefined;
  const selectedRef = requestedEventRef
    ? getVisibleCalendarEventRef({
        groups: data.calendarGroups,
        hiddenCalendarKeys: ui.hiddenCalendarKeys,
        ref: requestedEventRef,
      })
    : undefined;
  const selectedOptions = calendarEventQueryOptions(
    userId,
    selectedRef ?? {
      calendarId: "none",
      connectionId: "none",
      eventId: "none",
    }
  );
  const selectedQuery = useQuery({
    ...selectedOptions,
    enabled:
      preview === null &&
      selectedRef !== undefined &&
      data.accounts.some(
        (account) =>
          account.id === selectedRef.connectionId &&
          account.status === "connected"
      ),
    initialData: () =>
      selectedRef
        ? data.confirmedEvents.find(
            (event) =>
              getCalendarEventKey(event) === getCalendarEventKey(selectedRef)
          )
        : undefined,
    persister: preview ? undefined : selectedOptions.persister,
    queryKey: preview
      ? ["calendar-preview", userId, preview, "event", selectedRef]
      : selectedOptions.queryKey,
  });
  const editingEvent = ui.editor?.kind === "edit" ? ui.editor.event : null;
  const editingOptions = calendarEventQueryOptions(
    userId,
    editingEvent ?? {
      calendarId: "none",
      connectionId: "none",
      eventId: "none",
    }
  );
  const editingQuery = useQuery({
    ...editingOptions,
    enabled:
      preview === null &&
      selectedRef !== undefined &&
      editingEvent !== null &&
      data.accounts.some(
        (account) =>
          account.id === editingEvent.connectionId &&
          account.status === "connected"
      ),
    initialData: editingEvent ?? undefined,
    persister: preview ? undefined : editingOptions.persister,
    queryKey: preview
      ? ["calendar-preview", userId, preview, "editing-event", editingEvent]
      : editingOptions.queryKey,
  });
  const findPreviewEvent = (ref: CalendarEventRef) => {
    const key = getCalendarEventKey(ref);
    return (
      data.events.find((event) => getCalendarEventKey(event) === key) ??
      data.confirmedEvents.find(
        (event) =>
          event.recurrence.length > 0 && getCalendarEventKey(event) === key
      )
    );
  };
  let selectedEvent: CalendarEvent | undefined;
  if (selectedRef) {
    selectedEvent = preview
      ? findPreviewEvent(selectedRef)
      : selectedQuery.data;
  }
  if (selectedEvent) {
    selectedEvent = data.displayEvent(selectedEvent);
  }
  const visibleRefs = data.visibleCalendars.map((calendar) => ({
    calendarId: calendar.calendarId,
    connectionId: calendar.connectionId,
  }));
  const bridgeState = useRef<CalendarWorkspaceState>({
    date,
    timeZone,
    view,
    visibleCalendars: visibleRefs,
  });
  const renderedWorkspace = {
    date,
    selectedEvent: selectedEvent
      ? {
          calendarId: selectedEvent.calendarId,
          connectionId: selectedEvent.connectionId,
          eventId: selectedEvent.eventId,
        }
      : undefined,
    timeZone,
    view,
    visibleCalendars: visibleRefs,
  } satisfies CalendarWorkspaceState;
  useLayoutEffect(() => {
    bridgeState.current = renderedWorkspace;
  });
  const setRoute = useEffectEvent(setMailboxSearch);
  useLayoutEffect(
    () =>
      agentWorkspace?.registerCalendar({
        navigate: async (input, signal) => {
          if (input.connectionId && input.calendarId) {
            revealCalendar({
              calendarId: input.calendarId,
              connectionId: input.connectionId,
            });
          }
          await setRoute(
            {
              calendarConnectionId: input.connectionId,
              calendarDate: input.date,
              calendarEventId: input.eventId,
              calendarId: input.calendarId,
              calendarTimeZone: input.timeZone,
              calendarView: input.view,
              workspace: "calendar",
            },
            { signal }
          );
        },
        read: () => bridgeState.current,
      }),
    [agentWorkspace, store]
  );
  const prefetchRefs = visibleRefs.filter((ref) =>
    data.accounts.some(
      (account) =>
        account.id === ref.connectionId && account.status === "connected"
    )
  );
  const prefetchFingerprint = JSON.stringify({
    date,
    online,
    prefetchRefs,
    preview,
    timeZone,
    userId,
    view,
    weekStartsOn,
  });
  const prefetchAdjacent = useEffectEvent(async (signal: AbortSignal) => {
    if (preview === null) {
      await prefetchAdjacentCalendarEvents(queryClient, {
        calendars: prefetchRefs,
        range: { end: range.end, start: range.start, timeZone },
        signal,
        userId,
      });
    }
  });
  useEffect(
    () =>
      scheduleBackgroundPrefetch(queryClient, async (signal) => {
        await prefetchAdjacent(signal);
      }),
    [prefetchFingerprint, queryClient]
  );
  const closeEvent = () => {
    clearEditor();
    void setMailboxSearch({
      calendarConnectionId: null,
      calendarEventId: null,
      calendarId: null,
    });
  };
  const requestCloseEvent = () => {
    void replaceEditor(closeEvent);
  };
  const selectEvent = (event: CalendarEvent) => {
    clearEditor();
    void setMailboxSearch({
      calendarConnectionId: event.connectionId,
      calendarEventId: event.eventId,
      calendarId: event.calendarId,
    });
  };
  const writableCalendars = data.calendars.filter(
    (calendar) =>
      (calendar.access === "owner" || calendar.access === "write") &&
      data.accounts.some(
        (account) =>
          account.id === calendar.connectionId && account.status === "connected"
      )
  );
  const createEvent = ({
    allDay,
    axis,
    date: eventDate,
    endMinute,
    minute,
  }: {
    allDay: boolean;
    axis?: CalendarDayTimeAxis;
    date: string;
    endMinute?: number;
    minute: number;
  }) => {
    const calendar =
      writableCalendars.find(
        (candidate) =>
          getCalendarRefKey(candidate) === ui.defaultCalendarKey &&
          !ui.hiddenCalendarKeys.includes(getCalendarRefKey(candidate))
      ) ??
      writableCalendars
        .toSorted(
          (left, right) =>
            Number(ui.hiddenCalendarKeys.includes(getCalendarRefKey(left))) -
              Number(
                ui.hiddenCalendarKeys.includes(getCalendarRefKey(right))
              ) ||
            Number(right.primary) - Number(left.primary) ||
            Number(right.access === "owner") -
              Number(left.access === "owner") ||
            getCalendarRefKey(left).localeCompare(getCalendarRefKey(right))
        )
        .at(0);
    if (!calendar) {
      toastError(
        { message: "Choose a calendar you can add events to.", status: 403 },
        { boundary: "calendar" }
      );
      return false;
    }
    try {
      const start = allDay
        ? undefined
        : (axis?.instantAt(minute).toString() ??
          calendarWallTimeToInstant({
            date: eventDate,
            time: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`,
            timeZone,
          }));
      const time: CalendarEventTime = start
        ? {
            end:
              axis && endMinute !== undefined
                ? axis.instantAt(endMinute).toString()
                : new Date(Date.parse(start) + 60 * 60 * 1000).toISOString(),
            kind: "timed",
            start,
            timeZone,
          }
        : {
            endDate: addCalendarDays(eventDate, 1),
            kind: "all-day",
            startDate: eventDate,
          };
      if (route.calendarEventId) {
        void setMailboxSearch({
          calendarConnectionId: null,
          calendarEventId: null,
          calendarId: null,
        });
      }
      store.setState((current) => ({
        ...current,
        editor: {
          kind: "create",
          operationId: crypto.randomUUID(),
          ref: {
            calendarId: calendar.calendarId,
            connectionId: calendar.connectionId,
          },
          time,
        },
      }));
      return true;
    } catch (error) {
      toastError(
        {
          message:
            error instanceof Error
              ? error.message
              : "Choose a valid event time.",
          status: 400,
        },
        { boundary: "calendar" }
      );
      return false;
    }
  };
  const createDefaultEvent = () => {
    if (date === now.date && nowAxis) {
      const current = nowAxis.minuteAt(new Date().toISOString());
      const nextQuarter = (Math.floor(current / 15) + 1) * 15;
      return createEvent({
        allDay: false,
        axis: nowAxis,
        date,
        minute: Math.min(nextQuarter, nowAxis.length),
      });
    }
    return createEvent({ allDay: false, date, minute: 540 });
  };
  const openEventEditor = useEffectEvent(() => {
    if (store.get().editor) {
      throw new Error("An event is already open in the editor.");
    }
    if (!createDefaultEvent()) {
      throw new Error("Choose a calendar you can add events to.");
    }
  });
  useLayoutEffect(
    () =>
      data.isLoading
        ? undefined
        : agentWorkspace?.registerPanel("new-calendar-event", () => {
            openEventEditor();
          }),
    [agentWorkspace, data.isLoading]
  );
  const connect = async (target: CalendarConnectionTarget) => {
    if (store.get().pendingConnection) {
      return;
    }
    const account =
      target.kind === "account"
        ? data.accounts.find((candidate) => candidate.id === target.accountId)
        : undefined;
    if (target.kind === "account" && !account) {
      return;
    }
    store.setState((current) => ({ ...current, pendingConnection: target }));
    try {
      const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (
        account?.provider === "microsoft_calendar" ||
        (target.kind === "add" && target.provider === "microsoft_calendar")
      ) {
        await openConnectorLink({
          connectionId: account?.id,
          provider: "microsoft_calendar",
          returnTo,
        });
      } else {
        await openGoogleAccountLink({
          loginHint: account?.email ?? undefined,
          mailboxId: account?.mailboxId ?? undefined,
          queryClient,
          returnTo,
        });
      }
    } catch (error) {
      toastError(error, { boundary: "calendar" });
    } finally {
      store.setState((current) => ({ ...current, pendingConnection: null }));
    }
  };
  const reloadEvent = async (event: CalendarEvent) => {
    if (preview) {
      return findPreviewEvent(event) ?? event;
    }
    return await queryClient.query({
      ...calendarEventQueryOptions(userId, {
        calendarId: event.calendarId,
        connectionId: event.connectionId,
        eventId: event.eventId,
      }),
      staleTime: 0,
    });
  };
  const requestDelete = (event: CalendarEvent) => {
    if (event.recurringEventId || event.recurrence.length > 0) {
      store.setState((current) => ({ ...current, recurringAction: event }));
    } else {
      store.setState((current) => ({
        ...current,
        confirmation: { event, kind: "delete" },
      }));
    }
  };
  const applyTime = async (event: CalendarEvent, time: CalendarEventTime) => {
    if (!event.permissions.edit) {
      toastError(
        { message: "You cannot edit this event.", status: 403 },
        { boundary: "calendar" }
      );
      return;
    }
    if (
      event.recurringEventId ||
      event.recurrence.length > 0 ||
      event.attendees.some((attendee) => !attendee.self)
    ) {
      store.setState((current) => ({
        ...current,
        confirmation: { event, kind: "move", time },
      }));
      return;
    }
    try {
      await data.mutation.mutateAsync({
        changes: { time },
        event,
        kind: "update",
      });
    } catch {
      // The mutation reports the failure.
    }
  };
  const confirm = async (confirmation: CalendarConfirmation | null) => {
    if (!confirmation) {
      return;
    }
    try {
      if (confirmation.kind === "delete") {
        await data.mutation.mutateAsync({
          event: confirmation.event,
          kind: "delete",
        });
        closeEvent();
      } else {
        await data.mutation.mutateAsync({
          changes: { time: confirmation.time },
          event: confirmation.event,
          kind: "update",
        });
      }
      store.setState((current) => ({
        ...current,
        confirmation: null,
        recurringAction: null,
      }));
    } catch (error) {
      if (isCalendarVersionConflict(error)) {
        store.setState((current) => ({
          ...current,
          confirmation: null,
          recurringAction: null,
        }));
        toast.info(
          "This event changed. Open the refreshed event to review it before trying again."
        );
        await data.refresh();
      }
    }
  };
  const chooseRecurrenceScope = async (scope: "occurrence" | "series") => {
    const action = ui.recurringAction;
    if (!action || store.state.loadingSeries) {
      return;
    }
    store.setState((current) => ({ ...current, loadingSeries: true }));
    try {
      const event =
        scope === "series"
          ? await reloadEvent({
              ...action,
              eventId: action.recurringEventId ?? action.eventId,
            })
          : action;
      await confirm({ event, kind: "delete" });
    } catch (error) {
      toastError(error, { boundary: "calendar" });
    } finally {
      store.setState((current) => ({ ...current, loadingSeries: false }));
    }
  };
  const eventsByKey = new Map(
    data.events.map((event) => [getCalendarEventKey(event), event])
  );
  const query = ui.search.trim();
  const filteredEvents = useMemo(
    () =>
      query === ""
        ? data.events
        : data.events.filter((event) => matchesCalendarEvent(event, query)),
    [data.events, query]
  );
  const selectedAccount = data.accounts.find(
    (account) => account.id === (selectedRef ?? requestedEventRef)?.connectionId
  );
  const selectedNeedsAccess =
    selectedAccount !== undefined && selectedAccount.status !== "connected";
  const selectedLoading =
    preview === null &&
    online &&
    !selectedNeedsAccess &&
    (selectedRef ? selectedQuery.isPending : data.isLoading);
  let selectedDescription =
    "This event may have moved or you may no longer have access.";
  if (selectedLoading) {
    selectedDescription = "Getting the latest event details.";
  } else if (selectedNeedsAccess) {
    selectedDescription =
      "Reconnect this mailbox in the sidebar to view this event.";
  } else if (!online) {
    selectedDescription =
      "This event is not saved on this device. Connect to load its details.";
  }
  const selectedEditor =
    ui.editor?.kind === "edit" &&
    selectedEvent &&
    ui.editor.event.connectionId === selectedEvent.connectionId &&
    ui.editor.event.calendarId === selectedEvent.calendarId &&
    (ui.editor.event.eventId === selectedEvent.eventId ||
      ui.editor.event.eventId === selectedEvent.recurringEventId)
      ? {
          ...ui.editor,
          event: data.displayEvent(
            preview ? ui.editor.event : (editingQuery.data ?? ui.editor.event)
          ),
        }
      : null;
  const activeEditor: CalendarEditor | null =
    (ui.editor?.kind === "create" ? ui.editor : selectedEditor) ??
    (selectedEvent?.permissions.edit === true
      ? {
          event: selectedEvent,
          kind: "edit",
          scope:
            selectedEvent.recurrence.length > 0 &&
            !selectedEvent.recurringEventId
              ? "series"
              : "occurrence",
        }
      : null);
  let editorKey: string | null = null;
  if (activeEditor) {
    editorKey =
      activeEditor.kind === "edit"
        ? `${getCalendarEventKey(activeEditor.event)}-${activeEditor.scope}`
        : activeEditor.operationId;
  }
  if (editorKey !== (editorSession?.key ?? null)) {
    setEditorSession(
      activeEditor && editorKey
        ? {
            key: editorKey,
            store: createCalendarEventEditorStore(activeEditor, timeZone),
          }
        : null
    );
  }
  const draftStore =
    activeEditor?.kind === "create" && editorSession?.key === editorKey
      ? editorSession.store
      : null;
  const subscribeToDraft = useCallback(
    (notify: () => void) => {
      const subscription = draftStore?.subscribe(notify);
      return () => {
        subscription?.unsubscribe();
      };
    },
    [draftStore]
  );
  const getDraftSnapshot = useCallback(
    () => draftStore?.get().values ?? null,
    [draftStore]
  );
  const draftForm = useSyncExternalStore(
    subscribeToDraft,
    getDraftSnapshot,
    getDraftSnapshot
  );
  const draftEditor =
    activeEditor?.kind === "create" ? activeEditor : undefined;
  const draftId = draftEditor ? `draft:${draftEditor.operationId}` : undefined;
  const { items, previewIssue } = useMemo(
    () =>
      getCalendarSchedule({
        axes: timeAxes,
        calendars: data.calendars,
        dates: range.dates,
        draft:
          draftForm && draftId && draftEditor
            ? { form: draftForm, id: draftId, time: draftEditor.time }
            : undefined,
        events: filteredEvents,
        timeZone,
      }),
    [
      data.calendars,
      range.dates,
      draftEditor,
      draftForm,
      draftId,
      filteredEvents,
      timeAxes,
      timeZone,
    ]
  );
  let details: ReactNode = null;
  if (activeEditor && editorSession) {
    details = (
      <CalendarEventEditor
        accounts={data.accounts}
        calendars={
          activeEditor.kind === "create" ? writableCalendars : data.calendars
        }
        defaultCalendarKey={ui.defaultCalendarKey}
        onDefaultCalendarChange={(defaultCalendarKey) => {
          updatePreferences({ defaultCalendarKey });
        }}
        events={data.events}
        editor={activeEditor}
        locationSuggestions={data.events.flatMap((event) =>
          event.location ? [event.location] : []
        )}
        previewIssue={previewIssue}
        key={
          activeEditor.kind === "edit"
            ? `${getCalendarEventKey(activeEditor.event)}-${activeEditor.scope}`
            : activeEditor.operationId
        }
        onClose={requestCloseEvent}
        onCancel={closeEvent}
        onDelete={
          activeEditor.kind === "edit" && activeEditor.event.permissions.delete
            ? () => {
                void replaceEditor(() => {
                  requestDelete(activeEditor.event);
                });
              }
            : undefined
        }
        onReload={reloadEvent}
        onRespond={
          activeEditor.kind === "edit"
            ? async (event, response) => {
                const result = await data.mutation
                  .mutateAsync({ event, kind: "respond", response })
                  .catch(() => null);
                return result?.event;
              }
            : undefined
        }
        onSave={async ({ draft, editor, ref, original }) => {
          let result: CalendarMutationResult;
          if (editor.kind === "create") {
            result = await data.mutation.mutateAsync({
              draft,
              kind: "create",
              operationId: editor.operationId,
              ref,
            });
          } else {
            const changes = createCalendarEventChanges({
              draft,
              original: original ?? editor.event,
            });
            if (!changes) {
              return editor.event;
            }
            result = await data.mutation.mutateAsync({
              changes,
              event: editor.event,
              kind: "update",
            });
          }
          const currentQuery = store.get().search.trim();
          if (
            result.event &&
            currentQuery &&
            !matchesCalendarEvent(result.event, currentQuery)
          ) {
            store.setState((current) => ({ ...current, search: "" }));
          }
          if (
            result.event &&
            (editor.kind === "create" || (preview && editor.scope === "series"))
          ) {
            selectEvent(result.event);
          }
          return result.event;
        }}
        onScopeChange={
          selectedEvent?.recurringEventId
            ? async (scope) => {
                store.setState((current) => ({
                  ...current,
                  loadingSeries: true,
                }));
                try {
                  const event =
                    scope === "series"
                      ? await reloadEvent({
                          ...selectedEvent,
                          eventId:
                            selectedEvent.recurringEventId ??
                            selectedEvent.eventId,
                        })
                      : selectedEvent;
                  store.setState((current) => ({
                    ...current,
                    editor: { event, kind: "edit", scope },
                    loadingSeries: false,
                  }));
                } catch (error) {
                  store.setState((current) => ({
                    ...current,
                    loadingSeries: false,
                  }));
                  toastError(error, { boundary: "calendar" });
                }
              }
            : undefined
        }
        pending={data.mutation.isPending || ui.loadingSeries}
        preview={preview !== null}
        store={editorSession.store}
        timeZone={timeZone}
        userId={userId}
      />
    );
  } else if (selectedEvent) {
    details = (
      <CalendarEventDetails
        calendarName={
          data.calendars.find(
            (calendar) =>
              calendar.connectionId === selectedEvent.connectionId &&
              calendar.calendarId === selectedEvent.calendarId
          )?.name ?? "Calendar"
        }
        event={selectedEvent}
        onClose={closeEvent}
        onDelete={() => {
          requestDelete(selectedEvent);
        }}
        onRespond={(response) => {
          data.mutation.mutate({
            event: selectedEvent,
            kind: "respond",
            response,
          });
        }}
        pending={data.mutation.isPending}
        timeZone={timeZone}
      />
    );
  } else if (requestedEventRef) {
    details = (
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
                onClick={closeEvent}
                size="icon-sm"
                variant="ghost"
              >
                <Icon aria-hidden icon={Cancel01Icon} />
              </Button>
            </IconButtonTooltip>
          </div>
        </WorkspaceHeader>
        <div aria-live="polite" className="flex-1 space-y-2 p-4">
          {selectedLoading ? (
            <Icon
              aria-hidden
              animation="spin"
              icon={Loading03Icon}
              tone="muted"
            />
          ) : null}
          <Text as="h3" size="sm" weight="medium">
            {selectedLoading ? "Loading event" : "Event unavailable"}
          </Text>
          <Text as="p" size="sm" tone="muted">
            {selectedDescription}
          </Text>
        </div>
        <footer className="shrink-0 p-4">
          <ActionFooter>
            <Button
              onClick={closeEvent}
              variant={
                preview || selectedLoading || selectedNeedsAccess || !online
                  ? "default"
                  : "secondary"
              }
            >
              Close
            </Button>
            {!preview && !selectedLoading && !selectedNeedsAccess && online ? (
              <Button
                onClick={() => {
                  if (selectedRef) {
                    void selectedQuery.refetch();
                  } else {
                    void data.refresh();
                  }
                }}
                pending={
                  selectedQuery.isFetching ||
                  (!selectedRef && data.isRefreshing)
                }
              >
                Retry
              </Button>
            ) : null}
          </ActionFooter>
        </footer>
      </div>
    );
  }
  const showInitialLoading = data.isLoading && !requestedEventRef;
  let emptyDescription = "Connect a calendar account to see your schedule.";
  let emptyTitle = "Your day, in one place";
  if (!online) {
    emptyDescription =
      "No calendars are saved on this device. Connect to load your schedule.";
    emptyTitle = "You're offline";
  } else if (data.isLoading) {
    emptyDescription = "Your calendar will appear here.";
    emptyTitle = "Loading your calendars";
  } else if (data.failures.length > 0) {
    emptyDescription =
      "We could not load your calendars. Use Retry above to try again.";
  } else if (!data.isConfigured) {
    emptyDescription =
      "Calendar connection is not available in this environment.";
  }
  let syncStatus = "Calendar cached on this device, refreshes automatically.";
  if (preview) {
    syncStatus = "Sample events stay in this preview.";
  } else if (!online) {
    syncStatus = "Showing saved calendar data. Connect to refresh.";
  } else if (data.isLoading) {
    syncStatus = "Loading calendar events...";
  } else if (data.isRefreshing) {
    syncStatus = "Updating your cached calendar...";
  }
  let confirmationTitle = "Move this event?";
  let confirmationDescription = "";
  let confirmationAction = "Move event";
  if (ui.confirmation?.kind === "delete") {
    confirmationTitle = "Delete this event?";
    confirmationDescription = `${ui.confirmation.event.title || "This event"} will be deleted.${ui.confirmation.event.attendees.some((guest) => !guest.self) ? " This skips guest updates." : ""}`;
    confirmationAction = "Delete event";
  } else if (ui.confirmation?.kind === "move") {
    confirmationDescription = `This changes ${ui.confirmation.event.recurringEventId || ui.confirmation.event.recurrence.length > 0 ? "this occurrence only" : "the event time"}.${ui.confirmation.event.attendees.some((guest) => !guest.self) ? " This skips guest updates." : ""}`;
  }
  const headingParts = new Intl.DateTimeFormat(undefined, {
    month: "long",
    timeZone,
    year: "numeric",
  }).formatToParts(
    new Date(calendarWallTimeToInstant({ date, time: "12:00", timeZone }))
  );
  const headingMonth =
    headingParts.find((part) => part.type === "month")?.value ?? "";
  const headingYear =
    headingParts.find((part) => part.type === "year")?.value ?? "";
  const weekThursday = new Date(`${date}T12:00:00Z`);
  weekThursday.setUTCDate(
    weekThursday.getUTCDate() + 3 - ((weekThursday.getUTCDay() + 6) % 7)
  );
  const weekNumber =
    Math.floor(
      (weekThursday.getTime() - Date.UTC(weekThursday.getUTCFullYear(), 0, 1)) /
        (7 * 86_400_000)
    ) + 1;
  const timeZoneLabel = new Intl.DateTimeFormat("en", {
    timeZone,
    timeZoneName: "shortOffset",
  })
    .formatToParts(new Date(range.start))
    .find((part) => part.type === "timeZoneName")
    ?.value.replace("GMT", "UTC");
  return (
    <div
      className={cn(
        workspaceGutterClassName,
        "flex h-full min-h-0 min-w-0 flex-1 gap-(--workspace-gutter)"
      )}
    >
      <CalendarSidebar
        accounts={data.accounts}
        calendars={data.calendars}
        canConnectMicrosoft={data.microsoftConfigured}
        canCreate={writableCalendars.length > 0}
        collapsed={ui.sidebarCollapsed}
        date={date}
        hiddenCalendarKeys={data.hiddenCalendarKeys}
        highlightedDates={
          view === "week" && range.dates[0]
            ? { end: range.dates.at(-1) ?? date, start: range.dates[0] }
            : undefined
        }
        isCalendarListPending={data.isCalendarListPending}
        isConfigured={data.googleConfigured}
        isMobileOpen={isMobileSidebarOpen}
        onConnect={(target) => {
          void connect(target);
        }}
        onCreate={() => {
          void replaceEditor(() => {
            createDefaultEvent();
          });
        }}
        onDateChange={navigateToDate}
        onMobileOpenChange={onMobileSidebarOpenChange}
        onToggleCalendar={(calendar: CalendarSummary) => {
          const hiddenCalendarKeys = toggleCalendarGroupVisibility({
            calendar,
            groups: data.calendarGroups,
            hiddenCalendarKeys: ui.hiddenCalendarKeys,
          });
          if (
            selectedRef &&
            hiddenCalendarKeys.includes(getCalendarRefKey(selectedRef))
          ) {
            void replaceEditor(() => {
              updatePreferences({ hiddenCalendarKeys });
              closeEvent();
            });
          } else {
            updatePreferences({ hiddenCalendarKeys });
          }
        }}
        preview={preview !== null}
        pendingConnection={ui.pendingConnection}
        onUpdateCalendarColor={async (calendar, color) =>
          await data.colorMutation
            .mutateAsync({ calendar, color })
            .then(() => true)
            .catch(() => false)
        }
        pendingCalendarColorKey={
          data.colorMutation.isPending
            ? getCalendarRefKey(data.colorMutation.variables.calendar)
            : null
        }
      />
      <WorkspaceSection
        aria-label="Calendar workspace"
        className="flex"
        layout="cell"
      >
        <MobileHeader
          leading="sidebar"
          onLeadingClick={() => {
            onMobileSidebarOpenChange(true);
          }}
          title="Calendar"
        />
        <WorkspaceHeader>
          {preview === null ? (
            <MeetingProposalReview accounts={data.accounts} userId={userId} />
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex max-w-full min-w-0 items-center gap-2">
              <IconButtonTooltip
                label={
                  ui.sidebarCollapsed
                    ? "Show calendar sidebar"
                    : "Hide calendar sidebar"
                }
              >
                <Button
                  chrome="toolbar"
                  aria-label={
                    ui.sidebarCollapsed
                      ? "Show calendar sidebar"
                      : "Hide calendar sidebar"
                  }
                  aria-pressed={!ui.sidebarCollapsed}
                  className="hidden shrink-0 lg:-ms-1.75 lg:inline-flex"
                  onClick={() => {
                    updatePreferences({
                      sidebarCollapsed: !ui.sidebarCollapsed,
                    });
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Icon aria-hidden icon={SidebarLeftIcon} />
                </Button>
              </IconButtonTooltip>
              <Text
                as="h2"
                className="min-w-0"
                size="body"
                truncate
                weight="medium"
              >
                <LazyMotion features={domAnimation}>
                  <m.span
                    {...getAppPresenceMotion({ distance: 4, reducedMotion })}
                    className="block truncate"
                    key={`${headingMonth} ${headingYear}`}
                  >
                    {headingMonth}{" "}
                    <span className="font-normal text-muted-fg">
                      {headingYear}
                    </span>
                  </m.span>
                </LazyMotion>
              </Text>
              {view === "week" || view === "day" ? (
                <span
                  aria-label={`Week ${weekNumber}`}
                  className="w-8 shrink-0 text-caption text-muted-fg tabular-nums"
                >
                  W{weekNumber}
                </span>
              ) : null}
            </div>
            <div
              className={cn("flex min-w-0 flex-wrap items-center gap-2", {
                "-me-1.75": preview !== null || online,
              })}
            >
              {writableCalendars.length > 0 ? (
                <Button
                  className="lg:hidden"
                  onClick={() => {
                    void replaceEditor(() => {
                      createDefaultEvent();
                    });
                  }}
                  size="sm"
                >
                  New event
                </Button>
              ) : null}
              <div className="flex shrink-0 items-center gap-1">
                <IconButtonTooltip label="Previous date range">
                  <Button
                    chrome="toolbar"
                    aria-label="Previous date range"
                    onClick={() => {
                      const offset = -{ agenda: 30, day: 1, month: 1, week: 7 }[
                        view
                      ];
                      const shifted = new Date(`${date}T12:00:00Z`);
                      if (view === "month") {
                        shifted.setUTCDate(1);
                        shifted.setUTCMonth(shifted.getUTCMonth() - 1);
                      }
                      void setMailboxSearch({
                        calendarDate:
                          view === "month"
                            ? shifted.toISOString().slice(0, 10)
                            : addCalendarDays(date, offset),
                      });
                    }}
                    size="icon-sm"
                    variant="ghost"
                  >
                    <Icon aria-hidden icon={ArrowLeft01Icon} />
                  </Button>
                </IconButtonTooltip>
                <IconButtonTooltip label="Next date range">
                  <Button
                    chrome="toolbar"
                    aria-label="Next date range"
                    onClick={() => {
                      const offset = { agenda: 30, day: 1, month: 1, week: 7 }[
                        view
                      ];
                      const shifted = new Date(`${date}T12:00:00Z`);
                      if (view === "month") {
                        shifted.setUTCDate(1);
                        shifted.setUTCMonth(shifted.getUTCMonth() + 1);
                      }
                      void setMailboxSearch({
                        calendarDate:
                          view === "month"
                            ? shifted.toISOString().slice(0, 10)
                            : addCalendarDays(date, offset),
                      });
                    }}
                    size="icon-sm"
                    variant="ghost"
                  >
                    <Icon aria-hidden icon={ArrowRight01Icon} />
                  </Button>
                </IconButtonTooltip>
              </div>
              <Select
                items={viewOptions}
                onValueChange={(value) => {
                  if (
                    value === "day" ||
                    value === "week" ||
                    value === "month" ||
                    value === "agenda"
                  ) {
                    void setMailboxSearch({ calendarView: value });
                  }
                }}
                value={view}
              >
                <SelectTrigger
                  chrome="toolbar"
                  aria-label="Calendar view"
                  className="w-24"
                  size="sm"
                  variant="ghost"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {viewOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                chrome="toolbar"
                className="shrink-0"
                onClick={() => {
                  navigateToDate(now.date);
                }}
                size="sm"
                variant="secondary"
              >
                Today
              </Button>
              <CalendarTimeZonePicker
                chrome="toolbar"
                aria-label="Display time zone"
                className="max-w-40"
                onValueChange={(zone) => {
                  void setMailboxSearch({ calendarTimeZone: zone });
                }}
                size="sm"
                value={timeZone}
                variant="ghost"
              />
              <Popover
                onOpenChange={(open, change) => {
                  if (!open && change.reason === "escape-key") {
                    store.setState((current) => ({ ...current, search: "" }));
                  }
                }}
              >
                <IconButtonTooltip
                  label={query ? `Find events: ${query}` : "Find events"}
                >
                  <PopoverTrigger
                    render={
                      <Button
                        chrome="toolbar"
                        aria-label="Find events"
                        size="icon-sm"
                        variant={query ? "secondary" : "ghost"}
                      />
                    }
                  >
                    <Icon aria-hidden icon={Search01Icon} />
                  </PopoverTrigger>
                </IconButtonTooltip>
                <PopoverContent align="end">
                  <Input
                    aria-label="Find events in this view"
                    onChange={(event) => {
                      store.setState((current) => ({
                        ...current,
                        search: event.target.value,
                      }));
                    }}
                    placeholder="Find in this view"
                    size="sm"
                    type="search"
                    value={ui.search}
                  />
                </PopoverContent>
              </Popover>
              <IconButtonTooltip label="Refresh calendars">
                <Button
                  chrome="toolbar"
                  aria-label="Refresh calendars"
                  disabled={preview !== null || data.isRefreshing}
                  onClick={() => {
                    void data.refresh();
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Icon aria-hidden icon={RefreshIcon} />
                </Button>
              </IconButtonTooltip>
              <AssistantSidebarTrigger
                className="data-[sidebar-open=true]:-ms-2"
                size="icon-sm"
                variant="ghost"
              />
              {!preview && !online ? (
                <Pill size="xs" tone="orange">
                  Offline
                </Pill>
              ) : null}
            </div>
            <p aria-live="polite" className="sr-only">
              {syncStatus}
            </p>
          </div>
        </WorkspaceHeader>
        {query ? (
          <div className="flex items-center gap-3 px-4 py-2">
            <Text
              as="p"
              className="min-w-0 flex-1"
              size="sm"
              tone="muted"
              truncate
            >
              {filteredEvents.length === 0 && !data.isLoading
                ? `No events match “${query}”`
                : `Showing events matching “${query}”`}
            </Text>
            <Button
              onClick={() => {
                store.setState((current) => ({ ...current, search: "" }));
              }}
              size="sm"
              variant="secondary"
            >
              Clear search
            </Button>
          </div>
        ) : null}
        {data.failures.length > 0 ? (
          <output className="flex items-center gap-3 border-b border-border px-4 py-2">
            <p className="flex-1 text-caption text-muted-fg">
              Some calendars could not refresh. Saved events may be out of date.
            </p>
            <Button
              onClick={() => {
                void data.retryFailures();
              }}
              pending={data.retryingFailures}
              size="sm"
              variant="secondary"
            >
              Retry
            </Button>
          </output>
        ) : null}
        <div className="flex min-h-0 flex-1" ref={workspaceRef}>
          {data.accounts.length === 0 && !requestedEventRef ? (
            <EmptyMessageState
              action={
                !data.isLoading && data.isConfigured ? (
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button
                      disabled={
                        !data.googleConfigured || ui.pendingConnection !== null
                      }
                      onClick={() => {
                        void connect({
                          kind: "add",
                          provider: "google_calendar",
                          source: "empty",
                        });
                      }}
                      pending={
                        ui.pendingConnection?.kind === "add" &&
                        ui.pendingConnection.source === "empty" &&
                        ui.pendingConnection.provider === "google_calendar"
                      }
                    >
                      Connect Gmail
                    </Button>
                    {data.microsoftConfigured ? (
                      <Button
                        disabled={ui.pendingConnection !== null}
                        onClick={() => {
                          void connect({
                            kind: "add",
                            provider: "microsoft_calendar",
                            source: "empty",
                          });
                        }}
                        pending={
                          ui.pendingConnection?.kind === "add" &&
                          ui.pendingConnection.source === "empty" &&
                          ui.pendingConnection.provider === "microsoft_calendar"
                        }
                        variant="secondary"
                      >
                        Connect Outlook
                      </Button>
                    ) : null}
                  </div>
                ) : undefined
              }
              description={emptyDescription}
              title={emptyTitle}
            />
          ) : null}
          {data.accounts.length > 0 && showInitialLoading ? (
            <EmptyMessageState
              description="Your schedule will appear here."
              title="Loading your calendars"
            />
          ) : null}
          {data.accounts.length > 0 &&
          data.visibleCalendars.length === 0 &&
          !data.isLoading ? (
            <EmptyMessageState
              action={
                <Button
                  className="lg:hidden"
                  onClick={() => {
                    onMobileSidebarOpenChange(true);
                  }}
                >
                  Choose calendars
                </Button>
              }
              description={
                data.accounts.some((account) => account.status !== "connected")
                  ? "Manage the account connection in the sidebar to see its calendars."
                  : "Choose a calendar in the sidebar to see its events."
              }
              title={
                data.accounts.some((account) => account.status !== "connected")
                  ? "Your calendar account needs attention"
                  : "No calendars visible"
              }
            />
          ) : null}
          {data.accounts.length > 0 &&
          data.visibleCalendars.length > 0 &&
          !showInitialLoading ? (
            <Schedule
              axes={timeAxes}
              currentMinute={currentMinute}
              dates={range.dates}
              items={items}
              onDateChange={(nextDate) => {
                void setMailboxSearch(
                  { calendarDate: nextDate },
                  { replace: true }
                );
              }}
              onEventClick={(key) => {
                const event = eventsByKey.get(key);
                if (
                  event &&
                  (!selectedRef ||
                    key !== getCalendarEventKey(selectedRef) ||
                    activeEditor?.kind === "create")
                ) {
                  void replaceEditor(() => {
                    selectEvent(event);
                  });
                }
              }}
              onEventMove={({
                allDay,
                date: targetDate,
                id,
                minute,
                source,
              }) => {
                const event = eventsByKey.get(id);
                if (!event || data.mutation.isPending) {
                  return;
                }
                try {
                  let time: CalendarEventTime;
                  if (allDay && event.time.kind === "timed") {
                    time = {
                      endDate: addCalendarDays(targetDate, 1),
                      kind: "all-day",
                      startDate: targetDate,
                    };
                  } else if (!allDay && event.time.kind === "all-day") {
                    const axis = timeAxes.get(targetDate);
                    if (!axis) {
                      return;
                    }
                    const start = axis.instantAt(minute);
                    time = {
                      end: start.add({ hours: 1 }).toString(),
                      kind: "timed",
                      start: start.toString(),
                      timeZone,
                    };
                  } else {
                    time = moveCalendarEventTime({
                      axes: timedView && !allDay ? timeAxes : undefined,
                      date: targetDate,
                      minute,
                      source,
                      time: event.time,
                      timeZone,
                    });
                  }
                  void applyTime(event, time);
                } catch (error) {
                  toastError(
                    {
                      message:
                        error instanceof Error
                          ? error.message
                          : "Choose a valid event time.",
                      status: 400,
                    },
                    { boundary: "calendar" }
                  );
                }
              }}
              onEventResize={({ date: endDate, endMinute, id }) => {
                const event = eventsByKey.get(id);
                if (
                  !event ||
                  event.time.kind !== "timed" ||
                  data.mutation.isPending
                ) {
                  return;
                }
                const axis = timeAxes.get(endDate);
                if (!axis) {
                  return;
                }
                try {
                  const end = axis.instantAt(endMinute).toString();
                  if (Date.parse(end) <= Date.parse(event.time.start)) {
                    throw new Error("The event must end after it starts.");
                  }
                  void applyTime(event, { ...event.time, end });
                } catch (error) {
                  toastError(
                    {
                      message:
                        error instanceof Error
                          ? error.message
                          : "Choose a valid end time.",
                      status: 400,
                    },
                    { boundary: "calendar" }
                  );
                }
              }}
              onSlotCreate={(slot) => {
                void replaceEditor(() => {
                  createEvent({
                    ...slot,
                    axis: timedView ? timeAxes.get(slot.date) : undefined,
                  });
                });
              }}
              selectedDate={date}
              selectedDayHeaderRef={
                view === "week" || view === "agenda"
                  ? showSelectedDay
                  : undefined
              }
              timeZoneLabel={timeZoneLabel}
              selectedId={
                draftId ??
                (selectedEvent ? getCalendarEventKey(selectedEvent) : undefined)
              }
              today={now.date}
              view={view}
            />
          ) : null}
          {wide ? (
            <aside
              aria-label="Event details"
              className="flex w-88 shrink-0 flex-col border-s border-border/60"
            >
              {details && activeEditor?.kind === "create" ? (
                <div
                  className={cn(
                    "flex min-h-0 flex-1 flex-col",
                    entranceMotionVariants()
                  )}
                  key={activeEditor.operationId}
                >
                  {details}
                </div>
              ) : (
                (details ?? (
                  <div className="flex min-h-0 flex-1 flex-col">
                    <LazyMotion features={domAnimation}>
                      <EmptyMessageState
                        title="No event selected"
                        description={
                          view === "agenda" || view === "month"
                            ? "Select an event to view its details or choose New event to create one."
                            : "Select an event to view its details. Click an empty time or drag across the calendar to create one."
                        }
                      />
                    </LazyMotion>
                  </div>
                ))
              )}
            </aside>
          ) : null}
        </div>
      </WorkspaceSection>
      {!wide && details && !ui.recurringAction && !ui.confirmation ? (
        <Dialog
          onOpenChange={(open) => {
            if (!open) {
              requestCloseEvent();
            }
          }}
          open
        >
          <DialogContent>
            <div className="sr-only">
              <DialogHeader>
                <DialogTitle>Event details</DialogTitle>
                <DialogDescription>
                  View and manage your calendar event.
                </DialogDescription>
              </DialogHeader>
            </div>
            <div className="flex h-[80dvh] min-h-0 flex-col">{details}</div>
          </DialogContent>
        </Dialog>
      ) : null}
      <AlertDialog
        open={confirmDiscard}
        onOpenChange={(open) => {
          if (!open) {
            settleDiscard(false);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription>
              Your changes to this event will be lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              onClick={() => {
                settleDiscard(false);
              }}
              variant="secondary"
            >
              Keep editing
            </Button>
            <Button
              onClick={() => {
                settleDiscard(true);
              }}
              variant="destructive"
            >
              Discard changes
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !ui.loadingSeries) {
            store.setState((current) => ({
              ...current,
              recurringAction: null,
            }));
          }
        }}
        open={ui.recurringAction !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete repeating event?</AlertDialogTitle>
            <AlertDialogDescription>
              {ui.recurringAction?.recurringEventId
                ? "Choose whether to delete this occurrence or the entire series."
                : "This deletes the series and removes all its occurrences."}
              {ui.recurringAction?.attendees.some((guest) => !guest.self) ===
              true
                ? " This skips guest updates."
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              disabled={ui.loadingSeries}
              onClick={() => {
                store.setState((current) => ({
                  ...current,
                  recurringAction: null,
                }));
              }}
              variant="secondary"
            >
              Cancel
            </Button>
            {ui.recurringAction?.recurringEventId ? (
              <Button
                disabled={ui.loadingSeries}
                onClick={() => {
                  void chooseRecurrenceScope("occurrence");
                }}
                variant="destructive"
              >
                Delete this event
              </Button>
            ) : null}
            <Button
              onClick={() => {
                void chooseRecurrenceScope("series");
              }}
              pending={ui.loadingSeries}
              variant="destructive"
            >
              Delete series
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !data.mutation.isPending) {
            store.setState((current) => ({ ...current, confirmation: null }));
          }
        }}
        open={ui.confirmation !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmationTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmationDescription}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              disabled={data.mutation.isPending}
              onClick={() => {
                store.setState((current) => ({
                  ...current,
                  confirmation: null,
                }));
              }}
              variant="secondary"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                void confirm(ui.confirmation);
              }}
              pending={data.mutation.isPending}
              variant={
                ui.confirmation?.kind === "move" ? "default" : "destructive"
              }
            >
              {confirmationAction}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export const CalendarWorkspace = (props: CalendarWorkspaceProps) => {
  const preview = usePreviewPersona();
  return (
    <CalendarWorkspaceContent
      {...props}
      key={`${props.userId}:${preview ?? "live"}`}
      preview={preview}
    />
  );
};
