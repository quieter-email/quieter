import { ORPCError } from "@orpc/client";
import { rpc } from "@quieter/app/lib/orpc";
import {
  readPreviewData,
  writePreviewData,
} from "@quieter/app/lib/preview-session";
import { getNextZonedDateBoundary } from "@quieter/calendar/time";
import {
  REMINDER_DUE_SUMMARY_LIMIT,
  REMINDER_DUE_WINDOW_MS,
  REMINDER_LIST_PAGE_SIZE,
  reminderSchema,
} from "@quieter/mail/reminders";
import type {
  ChangeReminder,
  CreateReminder,
  Reminder,
} from "@quieter/mail/reminders";
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type {
  InfiniteData,
  QueryClient,
  QueryKey,
} from "@tanstack/react-query";
import { useEffect, useState } from "react";

type ReminderPage = Awaited<ReturnType<typeof rpc.reminders.list>>;

const demoRemindersSchema = reminderSchema.array();

export const readDemoReminders = (client: QueryClient, mailboxId: string) => {
  const reminders = readPreviewData(
    client,
    `reminders:${mailboxId}`,
    demoRemindersSchema
  );
  return reminders?.filter((item) => item.mailboxId === mailboxId) ?? [];
};

export const reminderListOptions = (
  mailboxId: string,
  view: "active",
  demo = false
) =>
  queryOptions({
    enabled: mailboxId !== "",
    queryFn: async ({ client, signal }) => {
      if (demo) {
        return {
          items: readDemoReminders(client, mailboxId).filter(
            (item) => item.status === "active"
          ),
          nextCursor: null,
        };
      }
      const items: Reminder[] = [];
      let cursor: string | undefined;
      do {
        const page = await rpc.reminders.list(
          { cursor, mailboxId, view },
          { signal }
        );
        items.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      return { items, nextCursor: null };
    },
    queryKey: ["reminders", mailboxId, demo ? "demo" : "remote", view],
    staleTime: 30_000,
  });

export const compareReminderDueOrder = (left: Reminder, right: Reminder) =>
  Date.parse(left.dueAt) - Date.parse(right.dueAt) ||
  left.id.localeCompare(right.id);

export const reminderHistoryOptions = (mailboxId: string, demo: boolean) =>
  infiniteQueryOptions<
    ReminderPage,
    Error,
    InfiniteData<ReminderPage>,
    QueryKey,
    string
  >({
    enabled: mailboxId !== "",
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    initialPageParam: "",
    queryFn: async ({ client, pageParam, signal }) => {
      if (!demo) {
        return await rpc.reminders.list(
          {
            cursor: pageParam === "" ? undefined : pageParam,
            mailboxId,
            view: "history",
          },
          { signal }
        );
      }
      const sorted = readDemoReminders(client, mailboxId).toSorted(
        compareReminderDueOrder
      );
      const start = sorted.findIndex((item) => item.id === pageParam) + 1;
      const history = sorted
        .slice(start)
        .filter(
          (item) => item.status === "completed" || item.status === "cancelled"
        );
      const items = history.slice(0, REMINDER_LIST_PAGE_SIZE);
      return {
        items,
        nextCursor:
          history.length > REMINDER_LIST_PAGE_SIZE
            ? (items.at(-1)?.id ?? null)
            : null,
      };
    },
    queryKey: ["reminders", mailboxId, demo ? "demo" : "remote", "history"],
    staleTime: 30_000,
  });

export const reminderDueSummaryOptions = (mailboxId: string, demo: boolean) =>
  queryOptions({
    enabled: mailboxId !== "",
    queryFn: async ({ client, signal }) => {
      if (!demo) {
        return await rpc.reminders.dueSummary({ mailboxId }, { signal });
      }
      const cutoff = Date.now() + REMINDER_DUE_WINDOW_MS;
      const active = readDemoReminders(client, mailboxId)
        .filter((item) => item.status === "active")
        .toSorted(compareReminderDueOrder);
      const due = active.filter((item) => Date.parse(item.dueAt) <= cutoff);
      const next = active.at(due.length);
      return {
        items: due.slice(0, REMINDER_DUE_SUMMARY_LIMIT),
        nextEntryInMs:
          next === undefined ? null : Date.parse(next.dueAt) - cutoff,
        totalCount: due.length,
      };
    },
    queryKey: ["reminders", mailboxId, demo ? "demo" : "remote", "due-summary"],
    refetchInterval: ({ state }) => {
      const nextEntryInMs = state.data?.nextEntryInMs;
      if (
        nextEntryInMs === undefined ||
        nextEntryInMs === null ||
        state.status === "error" ||
        state.fetchStatus !== "idle"
      ) {
        return false;
      }
      // The server reports a delay so a different client clock cannot move the entry.
      const remaining = nextEntryInMs - (Date.now() - state.dataUpdatedAt);
      return Math.min(Math.max(20, remaining + 20), 2_147_483_647);
    },
    staleTime: ({ state }) =>
      Math.min(30_000, state.data?.nextEntryInMs ?? Infinity),
  });

export const createUiReminder = async (
  client: QueryClient,
  input: CreateReminder,
  demo: boolean
) => {
  if (!demo) {
    return await rpc.reminders.create(input);
  }
  const { ifNoActiveThreadReminder, requestId, ...values } = input;
  const { mailboxId, target } = values;
  const existing = readDemoReminders(client, mailboxId);
  const replay = existing.find((item) => item.id === requestId);
  if (replay !== undefined) {
    return replay;
  }
  if (ifNoActiveThreadReminder === true && target.kind === "thread") {
    const active = existing.find(
      (item) =>
        item.status === "active" &&
        item.target.kind === "thread" &&
        item.target.threadId === target.threadId
    );
    if (active !== undefined) {
      return active;
    }
  }
  const now = new Date().toISOString();
  const reminder: Reminder = {
    ...values,
    createdAt: now,
    evaluationStatus: "none",
    evaluationSummary: null,
    firedAt: null,
    id: requestId,
    resolution: null,
    scheduleVersion: 1,
    source: null,
    status: "active",
    updatedAt: now,
    version: 1,
  };
  writePreviewData(client, `reminders:${mailboxId}`, [...existing, reminder]);
  return reminder;
};

export const changeUiReminder = async (
  client: QueryClient,
  input: ChangeReminder,
  demo: boolean
) => {
  if (!demo) {
    return await rpc.reminders.change(input);
  }
  const existing = readDemoReminders(client, input.mailboxId);
  const current = existing.find((item) => item.id === input.reminderId);
  if (current === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Reminder not found." });
  }
  if (current.version !== input.expectedVersion) {
    throw new ORPCError("CONFLICT", {
      message: "This reminder changed. Refresh it and try again.",
    });
  }
  const { command } = input;
  const reminder: Reminder = {
    ...current,
    updatedAt: new Date().toISOString(),
    version: current.version + 1,
  };
  if (command.kind === "edit") {
    Object.assign(reminder, {
      dueAt: command.dueAt,
      ...(Date.parse(command.dueAt) === Date.parse(current.dueAt)
        ? {}
        : { firedAt: null, scheduleVersion: current.scheduleVersion + 1 }),
      target: command.target,
      timeZone: command.timeZone,
      title: command.title,
    });
  } else if (command.kind === "snooze") {
    Object.assign(reminder, {
      dueAt: command.dueAt,
      firedAt: null,
      scheduleVersion: current.scheduleVersion + 1,
      timeZone: command.timeZone,
    });
  } else if (command.kind === "complete") {
    reminder.status = "completed";
    reminder.resolution = "user";
  } else if (command.kind === "cancel") {
    reminder.status = "cancelled";
    reminder.resolution = "user";
  } else {
    reminder.status = "active";
    reminder.resolution = null;
    reminder.firedAt = null;
    reminder.scheduleVersion += 1;
  }
  writePreviewData(
    client,
    `reminders:${input.mailboxId}`,
    existing.map((item) => (item.id === reminder.id ? reminder : item))
  );
  return reminder;
};

export const useReminderClock = (
  items:
    | readonly (Pick<Reminder, "dueAt"> & Partial<Pick<Reminder, "timeZone">>)[]
    | undefined
) => {
  const [now, setNow] = useState(Date.now);
  const boundaries = [
    ...new Set(
      items?.flatMap((item) => [
        Date.parse(item.dueAt) - REMINDER_DUE_WINDOW_MS,
        Date.parse(item.dueAt),
      ])
    ),
  ]
    .toSorted((left, right) => left - right)
    .join(",");
  const timeZones = [
    ...new Set(items?.flatMap(({ timeZone }) => (timeZone ? [timeZone] : []))),
  ]
    .toSorted()
    .join(",");
  useEffect(() => {
    const deadlines =
      boundaries === "" ? [] : boundaries.split(",").map(Number);
    const zones = timeZones === "" ? [] : timeZones.split(",");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      let next = deadlines.find((deadline) => deadline > current) ?? Infinity;
      for (const timeZone of zones) {
        next = Math.min(
          next,
          getNextZonedDateBoundary({ now: current, timeZone })
        );
      }
      if (Number.isFinite(next)) {
        timer = setTimeout(
          refresh,
          Math.min(next - current + 20, 2_147_483_647)
        );
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refresh();
      }
    };
    const frame = requestAnimationFrame(refresh);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [boundaries, timeZones]);
  return now;
};

export const reminderPreferencesOptions = (mailboxId: string) =>
  queryOptions({
    enabled: mailboxId !== "",
    queryFn: async ({ signal }) =>
      await rpc.reminders.preferences({ mailboxId }, { signal }),
    queryKey: ["reminders", mailboxId, "preferences"],
    refetchOnWindowFocus: false,
    staleTime: 5 * 60_000,
  });
