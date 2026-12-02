import { ORPCError } from "@orpc/client";
import { rpc } from "@quieter/app/lib/orpc";
import { getNextZonedDateBoundary } from "@quieter/calendar/time";
import type {
  ChangeReminder,
  CreateReminder,
  Reminder,
} from "@quieter/mail/reminders";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

export const demoReminderSession = new Map<string, Reminder[]>();

export const reminderListOptions = (
  mailboxId: string,
  view: "active" | "history",
  demo = false
) =>
  queryOptions({
    enabled: mailboxId !== "",
    queryFn: async ({ signal }) => {
      if (demo) {
        return {
          items: (demoReminderSession.get(mailboxId) ?? []).filter((item) =>
            view === "active"
              ? item.status === "active"
              : item.status !== "active"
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

export const createUiReminder = async (
  input: CreateReminder,
  demo: boolean
) => {
  if (!demo) {
    return await rpc.reminders.create(input);
  }
  const { ifNoActiveThreadReminder, requestId, ...values } = input;
  const { mailboxId, target } = values;
  const existing = demoReminderSession.get(mailboxId) ?? [];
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
  demoReminderSession.set(mailboxId, [...existing, reminder]);
  return reminder;
};

export const changeUiReminder = async (
  input: ChangeReminder,
  demo: boolean
) => {
  if (!demo) {
    return await rpc.reminders.change(input);
  }
  const existing = demoReminderSession.get(input.mailboxId) ?? [];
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
  demoReminderSession.set(
    input.mailboxId,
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
        Date.parse(item.dueAt) - 30 * 60_000,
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

export const useReminderList = (
  mailboxId: string,
  view: "active" | "history",
  demo = false
) => {
  const query = useQuery(reminderListOptions(mailboxId, view, demo));
  const now = useReminderClock(query.data?.items);
  return { ...query, now };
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
