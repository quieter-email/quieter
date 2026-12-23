import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { mailReminder, mailReminderJob } from "@quieter/database/schema";
import {
  createReminderSchema,
  changeReminderSchema,
  listRemindersSchema,
  getReminderSchema,
  REMINDER_DUE_SUMMARY_LIMIT,
  REMINDER_DUE_WINDOW_MS,
  REMINDER_LIST_PAGE_SIZE,
} from "@quieter/mail/reminders";
import type {
  CreateReminder,
  ChangeReminder,
  ListReminders,
  Reminder,
  ReminderSource,
} from "@quieter/mail/reminders";
import {
  and,
  asc,
  count,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  notLike,
  sql,
} from "drizzle-orm";

import { publishMailUpdate } from "../mail-updates";
import { queriesMailOperations } from "../mail/queries";
import { productionOwnedMailboxFilter } from "../mailbox/automation-scope";
import { assertAccessibleMailbox } from "../mailbox/service";
import { productionMailboxTask } from "../personal-gmail/admission";
import { createReminderRecord, enqueueReminderJob } from "./persistence";
import { enqueueAutomaticReminderSuggestions } from "./suggestion-store";
import { requestReminderWake } from "./wake";

export type ReminderRow = typeof mailReminder.$inferSelect;
export const reminderDto = (row: ReminderRow): Reminder => ({
  createdAt: row.createdAt.toISOString(),
  dueAt: row.dueAt.toISOString(),
  evaluationStatus: row.evaluationStatus,
  evaluationSummary: row.evaluationSummary,
  firedAt: row.firedAt?.toISOString() ?? null,
  id: row.id,
  mailboxId: row.mailboxId,
  resolution: row.resolution,
  scheduleVersion: row.scheduleVersion,
  source: row.source,
  status: row.status,
  target: row.target,
  timeZone: row.timeZone,
  title: row.title,
  updatedAt: row.updatedAt.toISOString(),
  version: row.version,
});

const validateTarget = async (input: {
  userId: string;
  mailboxId: string;
  target: CreateReminder["target"];
}) => {
  if (input.target.kind !== "thread") {
    return;
  }
  const thread = await queriesMailOperations.getThread({
    context: { userId: input.userId },
    input: { mailboxId: input.mailboxId, threadId: input.target.threadId },
  });
  const anchorId = input.target.anchorMessageId;
  if (
    thread.threadId !== input.target.threadId ||
    !thread.messages.some(
      (message) =>
        message.id === anchorId &&
        !message.draftId &&
        message.labelIds?.includes("DRAFT") !== true
    )
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose a sent or received message in this thread.",
    });
  }
};

const createReminderTask = async (
  input: CreateReminder & {
    userId: string;
    source?: ReminderSource;
    suggestionLeaseToken?: string;
  }
): Promise<Reminder> => {
  const value = createReminderSchema.parse({
    dueAt: input.dueAt,
    ifNoActiveThreadReminder: input.ifNoActiveThreadReminder,
    mailboxId: input.mailboxId,
    requestId: input.requestId,
    target: input.target,
    timeZone: input.timeZone,
    title: input.title,
  });
  await assertAccessibleMailbox(input);
  const [existing] = await db
    .select()
    .from(mailReminder)
    .where(
      and(
        eq(mailReminder.mailboxId, value.mailboxId),
        eq(mailReminder.userId, input.userId),
        eq(mailReminder.requestId, value.requestId)
      )
    )
    .limit(1);
  if (existing === undefined) {
    await validateTarget(input);
  }
  const row =
    existing ??
    (await createReminderRecord({
      ...value,
      source: input.source,
      suggestionLeaseToken: input.suggestionLeaseToken,
      userId: input.userId,
    }));
  if (row.requestId !== value.requestId) {
    return reminderDto(row);
  }
  if (
    row.title !== value.title ||
    row.dueAt.getTime() !== new Date(value.dueAt).getTime() ||
    row.timeZone !== value.timeZone ||
    row.target.kind !== value.target.kind ||
    (row.target.kind === "thread" &&
      value.target.kind === "thread" &&
      (row.target.threadId !== value.target.threadId ||
        row.target.anchorMessageId !== value.target.anchorMessageId ||
        row.target.condition !== value.target.condition))
  ) {
    throw new ORPCError("CONFLICT", {
      message: "This reminder request was already used. Refresh and try again.",
    });
  }
  if (existing !== undefined) {
    return reminderDto(row);
  }
  await requestReminderWake(input);
  await publishMailUpdate(
    {
      mailboxId: row.mailboxId,
      reminderId: row.id,
      scheduleVersion: row.scheduleVersion,
      type: "reminders.changed",
    },
    { recipientUserIds: [input.userId] }
  );
  return reminderDto(row);
};

export const createReminder = productionMailboxTask(createReminderTask);

const changeReminderTask = async (
  input: ChangeReminder & { userId: string }
): Promise<Reminder> => {
  const value = changeReminderSchema.parse({
    command: input.command,
    expectedVersion: input.expectedVersion,
    mailboxId: input.mailboxId,
    reminderId: input.reminderId,
  });
  await assertAccessibleMailbox(input);
  if (value.command.kind === "edit") {
    await validateTarget({ ...input, target: value.command.target });
  }
  const row = await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(mailReminder)
      .where(
        and(
          eq(mailReminder.id, value.reminderId),
          eq(mailReminder.mailboxId, value.mailboxId),
          productionOwnedMailboxFilter(mailReminder.mailboxId),
          eq(mailReminder.userId, input.userId)
        )
      )
      .for("update");
    if (current === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Reminder not found." });
    }
    if (current.version !== value.expectedVersion) {
      throw new ORPCError("CONFLICT", {
        message: "This reminder changed. Refresh it and try again.",
      });
    }
    const { command } = value;
    const next = {
      ...current,
      updatedAt: new Date(),
      version: current.version + 1,
    };
    let changedTarget = false;
    if (command.kind === "edit") {
      const changedSchedule =
        new Date(command.dueAt).getTime() !== current.dueAt.getTime();
      changedTarget =
        command.target.kind !== current.target.kind ||
        (command.target.kind === "thread" &&
          current.target.kind === "thread" &&
          (command.target.threadId !== current.target.threadId ||
            command.target.anchorMessageId !== current.target.anchorMessageId ||
            command.target.condition !== current.target.condition));
      Object.assign(next, {
        dueAt: new Date(command.dueAt),
        target: command.target,
        threadId:
          command.target.kind === "thread" ? command.target.threadId : null,
        timeZone: command.timeZone,
        title: command.title,
      });
      if (changedSchedule) {
        Object.assign(next, {
          firedAt: null,
          scheduleVersion: current.scheduleVersion + 1,
        });
      }
      if (changedTarget) {
        Object.assign(next, {
          evaluationStatus:
            command.target.kind === "thread" && command.target.condition
              ? "pending"
              : "none",
          evaluationSummary: null,
        });
      }
    } else if (command.kind === "snooze") {
      Object.assign(next, {
        dueAt: new Date(command.dueAt),
        firedAt: null,
        resolution: null,
        scheduleVersion: current.scheduleVersion + 1,
        status: "active",
        timeZone: command.timeZone,
      });
    } else if (command.kind === "reactivate") {
      Object.assign(next, {
        firedAt: null,
        resolution: null,
        scheduleVersion: current.scheduleVersion + 1,
        status: "active",
      });
    } else {
      Object.assign(next, {
        resolution: "user",
        status: command.kind === "complete" ? "completed" : "cancelled",
      });
    }
    const changedEvaluation = changedTarget || current.status !== next.status;
    if (changedEvaluation) {
      next.evaluationVersion += 1;
    } else if (
      current.status === "active" &&
      current.target.kind === "thread" &&
      current.target.condition
    ) {
      // Older jobs used the edit version. Carry forward only jobs valid before this edit.
      await tx
        .update(mailReminderJob)
        .set({ reminderVersion: next.version })
        .where(
          and(
            eq(mailReminderJob.reminderId, current.id),
            eq(mailReminderJob.kind, "evaluate"),
            eq(mailReminderJob.reminderVersion, current.version),
            isNull(mailReminderJob.completedAt),
            notLike(
              mailReminderJob.operationKey,
              `${current.id}:evaluate:revision:%`
            )
          )
        );
    }
    const [updated] = await tx
      .update(mailReminder)
      .set(next)
      .where(eq(mailReminder.id, current.id))
      .returning();
    if (updated === undefined) {
      throw new Error("Reminder change failed.");
    }
    if (
      current.status !== updated.status ||
      current.scheduleVersion !== updated.scheduleVersion
    ) {
      await enqueueReminderJob(
        tx,
        updated,
        "schedule",
        `schedule:edit:${updated.version}`
      );
    }
    if (
      changedEvaluation &&
      updated.status === "active" &&
      updated.target.kind === "thread" &&
      updated.target.condition
    ) {
      await enqueueReminderJob(tx, updated, "evaluate", "edit");
    }
    return updated;
  });
  await requestReminderWake(input);
  await publishMailUpdate(
    {
      mailboxId: row.mailboxId,
      reminderId: row.id,
      scheduleVersion: row.scheduleVersion,
      type: "reminders.changed",
    },
    { recipientUserIds: [input.userId] }
  );
  return reminderDto(row);
};

export const changeReminder = productionMailboxTask(changeReminderTask);

export const getDueReminderSummary = async (input: {
  userId: string;
  mailboxId: string;
}) => {
  await assertAccessibleMailbox(input);
  const cutoff = new Date(Date.now() + REMINDER_DUE_WINDOW_MS);
  const active = and(
    eq(mailReminder.userId, input.userId),
    eq(mailReminder.mailboxId, input.mailboxId),
    eq(mailReminder.status, "active")
  );
  const due = and(active, lte(mailReminder.dueAt, cutoff));
  const totals = db
    .select({ totalCount: count().as("total_count") })
    .from(mailReminder)
    .where(due)
    .as("totals");
  const preview = db
    .select()
    .from(mailReminder)
    .where(due)
    .orderBy(asc(mailReminder.dueAt), asc(mailReminder.id))
    .limit(REMINDER_DUE_SUMMARY_LIMIT)
    .as("preview");
  const next = db
    .select({ dueAt: mailReminder.dueAt })
    .from(mailReminder)
    .where(and(active, gt(mailReminder.dueAt, cutoff)))
    .orderBy(asc(mailReminder.dueAt))
    .limit(1)
    .as("next");
  const rows = await db
    .select()
    .from(totals)
    .leftJoin(preview, sql`true`)
    .leftJoin(next, sql`true`)
    .orderBy(asc(preview.dueAt), asc(preview.id));
  const nextDueAt = rows[0]?.next?.dueAt;
  return {
    items: rows.flatMap((row) =>
      row.preview === null ? [] : [reminderDto(row.preview)]
    ),
    nextEntryInMs:
      nextDueAt === undefined ? null : nextDueAt.getTime() - cutoff.getTime(),
    totalCount: rows[0]?.totals.totalCount ?? 0,
  };
};

export const listReminders = async ({
  userId,
  ...input
}: ListReminders & { userId: string }) => {
  const value = listRemindersSchema.parse(input);
  await assertAccessibleMailbox({ mailboxId: value.mailboxId, userId });
  const notificationCheckpoint = value.firedSince
    ? new Date().toISOString()
    : undefined;
  const rows = await db
    .select()
    .from(mailReminder)
    .where(
      and(
        eq(mailReminder.mailboxId, value.mailboxId),
        eq(mailReminder.userId, userId),
        value.threadId ? eq(mailReminder.threadId, value.threadId) : undefined,
        inArray(
          mailReminder.status,
          value.view === "active"
            ? ["active", "suspended"]
            : ["completed", "cancelled"]
        ),
        value.firedSince
          ? and(
              eq(mailReminder.status, "active"),
              gte(mailReminder.firedAt, new Date(value.firedSince))
            )
          : undefined,
        value.cursor
          ? sql`(${mailReminder.dueAt}, ${mailReminder.id}) > (select "dueAt", "id" from ${mailReminder} where "id" = ${value.cursor} and "userId" = ${userId} and "mailboxId" = ${value.mailboxId})`
          : undefined
      )
    )
    .orderBy(asc(mailReminder.dueAt), asc(mailReminder.id))
    .limit(REMINDER_LIST_PAGE_SIZE + 1);
  const items = rows.slice(0, REMINDER_LIST_PAGE_SIZE).map(reminderDto);
  return {
    items,
    nextCursor:
      rows.length > REMINDER_LIST_PAGE_SIZE ? (items.at(-1)?.id ?? null) : null,
    ...(notificationCheckpoint === undefined ? {} : { notificationCheckpoint }),
  };
};

export const listCommitmentCandidates = async ({
  cursor,
  mailboxId,
  userId,
}: {
  cursor?: string | Pick<Reminder, "dueAt" | "id">;
  mailboxId: string;
  userId: string;
}) => {
  await assertAccessibleMailbox({ mailboxId, userId });
  const limit = 32;
  const after =
    typeof cursor === "string"
      ? sql`(select "dueAt", "id" from ${mailReminder} where "id" = ${cursor} and "userId" = ${userId} and "mailboxId" = ${mailboxId})`
      : cursor && sql`(${cursor.dueAt}::timestamptz, ${cursor.id})`;
  const rows = await db
    .select()
    .from(mailReminder)
    .where(
      and(
        eq(mailReminder.mailboxId, mailboxId),
        eq(mailReminder.userId, userId),
        inArray(mailReminder.status, ["active", "suspended"]),
        isNotNull(mailReminder.threadId),
        after && sql`(${mailReminder.dueAt}, ${mailReminder.id}) > ${after}`
      )
    )
    .orderBy(asc(mailReminder.dueAt), asc(mailReminder.id))
    .limit(limit + 1);
  return {
    hasMore: rows.length > limit,
    items: rows.slice(0, limit).map(reminderDto),
  };
};

export const getReminder = async (input: {
  userId: string;
  mailboxId: string;
  reminderId: string;
}): Promise<Reminder> => {
  getReminderSchema.parse({
    mailboxId: input.mailboxId,
    reminderId: input.reminderId,
  });
  await assertAccessibleMailbox(input);
  const [row] = await db
    .select()
    .from(mailReminder)
    .where(
      and(
        eq(mailReminder.id, input.reminderId),
        eq(mailReminder.mailboxId, input.mailboxId),
        eq(mailReminder.userId, input.userId)
      )
    )
    .limit(1);
  if (row === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Reminder not found." });
  }
  return reminderDto(row);
};

export const observeReminderMail = async (input: {
  mailboxId: string;
  threadId: string;
  messageId: string;
  receivedAt: Date;
  suggest?: boolean;
}) => {
  const rows = await db
    .select()
    .from(mailReminder)
    .where(
      and(
        eq(mailReminder.mailboxId, input.mailboxId),
        productionOwnedMailboxFilter(mailReminder.mailboxId),
        eq(mailReminder.threadId, input.threadId),
        eq(mailReminder.status, "active")
      )
    );
  for (const row of rows) {
    if (
      row.target.kind !== "thread" ||
      !row.target.condition ||
      row.target.anchorMessageId === input.messageId ||
      input.receivedAt < row.createdAt
    ) {
      continue;
    }
    await enqueueReminderJob(db, row, "evaluate", `mail:${input.messageId}`);
    await requestReminderWake(row);
  }
  if (input.suggest !== false) {
    await enqueueAutomaticReminderSuggestions(input);
  }
};
