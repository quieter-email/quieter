import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  gmailComposeOperation,
  gmailMessageOpenTracking,
  mailbox,
  member,
} from "@quieter/database/schema";
import {
  and,
  between,
  count,
  eq,
  exists,
  isNotNull,
  like,
  sql,
} from "drizzle-orm";

import { MAILBOX_PROVIDER_GMAIL } from "./mailbox/access";

export const getGmailMailActivity = async (input: {
  from: Date;
  mailboxId: string;
  organizationId: string;
  to: Date;
  userId: string;
}) => {
  const ownedMailbox = db.$with("owned_mailbox").as(
    db
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(
        and(
          eq(mailbox.id, input.mailboxId),
          eq(mailbox.ownerUserId, input.userId),
          eq(mailbox.organizationId, input.organizationId),
          eq(mailbox.provider, MAILBOX_PROVIDER_GMAIL),
          exists(
            db
              .select({ id: member.id })
              .from(member)
              .where(
                and(
                  eq(member.organizationId, mailbox.organizationId),
                  eq(member.userId, mailbox.ownerUserId)
                )
              )
          )
        )
      )
  );

  const sentAt = sql`coalesce(${gmailComposeOperation.acceptedAt}, ${gmailComposeOperation.createdAt})`;
  const sentDate = sql<string>`to_char(${sentAt}, 'YYYY-MM-DD')`;
  const openedDate = sql<string>`to_char(${gmailMessageOpenTracking.firstLoadedAt}, 'YYYY-MM-DD')`;
  const sentByDay = db
    .select({
      date: sentDate.as("date"),
      opened: sql<number>`0`.as("opened"),
      sent: count().as("sent"),
    })
    .from(gmailComposeOperation)
    .innerJoin(
      ownedMailbox,
      eq(gmailComposeOperation.mailboxId, ownedMailbox.id)
    )
    .where(
      and(
        eq(gmailComposeOperation.kind, "send"),
        eq(gmailComposeOperation.status, "accepted"),
        like(gmailComposeOperation.operationKey, "send:%"),
        between(
          sentAt,
          sql.param(input.from, gmailComposeOperation.createdAt),
          sql.param(input.to, gmailComposeOperation.createdAt)
        )
      )
    )
    .groupBy(sentDate);
  const openedByDay = db
    .select({
      date: openedDate.as("date"),
      opened: count().as("opened"),
      sent: sql<number>`0`.as("sent"),
    })
    .from(gmailMessageOpenTracking)
    .innerJoin(
      ownedMailbox,
      eq(gmailMessageOpenTracking.mailboxId, ownedMailbox.id)
    )
    .where(
      and(
        isNotNull(gmailMessageOpenTracking.messageId),
        between(gmailMessageOpenTracking.firstLoadedAt, input.from, input.to)
      )
    )
    .groupBy(openedDate);
  const activity = sentByDay.unionAll(openedByDay).as("activity");

  const rows = await db
    .with(ownedMailbox)
    .select({
      date: activity.date,
      opened: sql`coalesce(sum(${activity.opened}), 0)`.mapWith(Number),
      sent: sql`coalesce(sum(${activity.sent}), 0)`.mapWith(Number),
    })
    .from(ownedMailbox)
    .leftJoin(activity, sql`true`)
    .groupBy(activity.date)
    .orderBy(activity.date);
  if (rows.length === 0) {
    throw new ORPCError("NOT_FOUND", { message: "Gmail mailbox not found." });
  }

  const dailyActivity = rows.flatMap(({ date, opened, sent }) =>
    date === null ? [] : [{ date, opened, sent }]
  );
  return {
    dailyActivity,
    openedMessages: dailyActivity.reduce((total, day) => total + day.opened, 0),
    sentMessages: dailyActivity.reduce((total, day) => total + day.sent, 0),
    to: input.to,
  };
};
