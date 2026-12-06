import { db } from "@quieter/database/client";
import {
  bulkMailJob,
  mailbox,
  mailboxGrant,
  mailboxDivisionGrant,
  organizationDivision,
  organizationDivisionMember,
  member,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import {
  MAILBOX_ACCESS_UPDATE_SCOPE,
  mailConnectionSchema,
  signMailPayload,
} from "@quieter/mail/updates";
import type { MailUpdate } from "@quieter/mail/updates";
import { reportError } from "@quieter/observability";
import { and, eq, gt, isNull, notExists, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import type { MailRequestContext } from "./gmail-request";

export const BULK_MAIL_REFRESH_INTERVAL_MS = 15_000;

export const listMailUpdateRecipients = async (
  mailboxId: string,
  database: Pick<typeof db, "select"> = db
) => {
  const [selected] = await database
    .select()
    .from(mailbox)
    .where(eq(mailbox.id, mailboxId))
    .limit(1);
  if (selected === undefined) {
    return [];
  }
  if (selected.provider === "gmail") {
    return selected.status === "connected" && selected.ownerUserId
      ? [selected.ownerUserId]
      : [];
  }
  if (selected.provider !== "managed" || selected.organizationId === null) {
    return [];
  }
  const { organizationId } = selected;
  const [direct, division, owners, everyone] = await Promise.all([
    database
      .select({ userId: member.userId })
      .from(mailboxGrant)
      .innerJoin(
        member,
        and(
          eq(member.id, mailboxGrant.memberId),
          eq(member.userId, mailboxGrant.userId),
          eq(member.organizationId, organizationId)
        )
      )
      .where(eq(mailboxGrant.mailboxId, mailboxId)),
    database
      .select({ userId: member.userId })
      .from(mailboxDivisionGrant)
      .innerJoin(mailbox, eq(mailbox.id, mailboxDivisionGrant.mailboxId))
      .innerJoin(
        organizationDivision,
        eq(organizationDivision.id, mailboxDivisionGrant.divisionId)
      )
      .innerJoin(
        organizationDivisionMember,
        eq(organizationDivisionMember.divisionId, organizationDivision.id)
      )
      .innerJoin(member, eq(member.id, organizationDivisionMember.memberId))
      .where(
        and(
          eq(mailbox.id, mailboxId),
          isNull(mailbox.managedOwnerUserId),
          eq(member.organizationId, organizationId),
          eq(organizationDivision.organizationId, organizationId)
        )
      ),
    selected.managedOwnerUserId
      ? database
          .select({ userId: member.userId })
          .from(member)
          .where(
            and(
              eq(member.userId, selected.managedOwnerUserId),
              eq(member.organizationId, organizationId)
            )
          )
      : Promise.resolve([]),
    selected.managedOwnerUserId !== null || selected.everyoneRole === null
      ? Promise.resolve([])
      : database
          .select({ userId: member.userId })
          .from(member)
          .where(eq(member.organizationId, organizationId)),
  ]);
  return [
    ...new Set(
      [...direct, ...division, ...owners, ...everyone].map((row) => row.userId)
    ),
  ];
};

export const createMailUpdateConnection = async (userId: string) => {
  const base = serverEnv.MAIL_UPDATES_URL ?? serverEnv.GMAIL_LIVE_SYNC_URL;
  const secret = serverEnv.GMAIL_LIVE_SYNC_TOKEN_SECRET;
  if (!base || !secret) {
    return { url: null };
  }
  const url = new URL(base);
  url.pathname = "/mail/live";
  const payload = JSON.stringify(
    mailConnectionSchema.parse({
      expiresAt: Date.now() + 90_000,
      purpose: "mail-connection",
      userId,
    })
  );
  url.search = "";
  url.searchParams.set("ticket", payload);
  url.searchParams.set("signature", await signMailPayload(payload, secret));
  return { url: url.toString() };
};

// Delivery is a hint. A committed mail operation remains successful if broadcasting fails.
export const publishMailUpdate = async (
  input: Omit<MailUpdate, "eventId">,
  options?: {
    recipientUserIds: readonly string[];
    eventId?: string;
    reliable?: boolean;
  }
) => {
  if (input.type === "reminders.changed" && options === undefined) {
    throw new Error("Personal reminder updates require explicit recipients.");
  }
  const base = serverEnv.MAIL_UPDATES_URL ?? serverEnv.GMAIL_LIVE_SYNC_URL;
  const secret = serverEnv.GMAIL_LIVE_SYNC_TOKEN_SECRET;
  if (!base || !secret) {
    if (options?.reliable === true) {
      throw new Error("Mail update transport is not configured.");
    }
    return;
  }
  try {
    const url = new URL(base);
    url.protocol = url.protocol === "wss:" ? "https:" : "http:";
    url.pathname = "/mail/events";
    url.search = "";
    const event = {
      ...input,
      eventId: options?.eventId ?? crypto.randomUUID(),
    };
    const recipients =
      options === undefined
        ? undefined
        : [...new Set(options.recipientUserIds)];
    for (let offset = 0; offset < (recipients?.length ?? 1); offset += 100) {
      try {
        const body = JSON.stringify({
          deferDelivery: options?.reliable === true ? undefined : true,
          event,
          expiresAt: Date.now() + 30_000,
          purpose: "mail-event",
          recipientUserIds: recipients?.slice(offset, offset + 100),
        });
        const response = await fetch(url, {
          body,
          headers: {
            "content-type": "application/json",
            "x-mail-signature": await signMailPayload(body, secret),
          },
          method: "POST",
          signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) {
          throw new Error(
            `Mail update delivery failed (HTTP ${response.status}).`
          );
        }
      } catch (error) {
        if (options?.reliable === true) {
          throw error;
        }
        reportError(error, { boundary: "mail-updates" });
      }
    }
  } catch (error) {
    if (options?.reliable === true) {
      throw error;
    }
    reportError(error, { boundary: "mail-updates" });
  }
};

const findChangingBulkMailJobs = (
  database: Pick<typeof db, "select">,
  mailboxMatches: SQL
) =>
  database
    .select({ id: bulkMailJob.id })
    .from(bulkMailJob)
    .where(
      and(
        mailboxMatches,
        or(
          eq(bulkMailJob.status, "running"),
          eq(bulkMailJob.inFlight, true),
          and(
            gt(bulkMailJob.changed, 0),
            gt(
              bulkMailJob.updatedAt,
              new Date(Date.now() - BULK_MAIL_REFRESH_INTERVAL_MS)
            )
          )
        )
      )
    )
    .limit(1);

export const isBulkMailChangingMailbox = async (
  mailboxId: string,
  database: Pick<typeof db, "select"> = db
) => {
  const [job] = await findChangingBulkMailJobs(
    database,
    eq(bulkMailJob.mailboxId, mailboxId)
  );
  return job !== undefined;
};

export const findGmailUpdateMailboxIds = async (emailAddress: string) =>
  await db
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.emailAddress, emailAddress.trim().toLowerCase()),
        eq(mailbox.provider, "gmail"),
        eq(mailbox.status, "connected"),
        notExists(
          findChangingBulkMailJobs(db, eq(bulkMailJob.mailboxId, mailbox.id))
        )
      )
    );

export const withMailUpdate =
  <TInput extends { mailboxId: string }, TResult>(
    handler: (options: {
      input: TInput;
      context: MailRequestContext;
    }) => Promise<TResult>,
    type: MailUpdate["type"] = "mailbox.changed",
    options?: {
      trackedByGmail?: boolean | ((input: TInput) => boolean);
      trackedByManaged?: boolean;
    }
  ) =>
  async (request: { input: TInput; context: MailRequestContext }) => {
    const result = await handler(request);
    const { mailboxId } = request.input;
    const gmailRule = options?.trackedByGmail;
    const trackedByGmail =
      serverEnv.QUIETER_GMAIL_EVENTS_ENABLED === true &&
      (gmailRule === true ||
        (typeof gmailRule === "function" && gmailRule(request.input)));
    if (trackedByGmail || options?.trackedByManaged === true) {
      try {
        const [source] = await db
          .select({ provider: mailbox.provider })
          .from(mailbox)
          .where(eq(mailbox.id, mailboxId))
          .limit(1);
        if (
          (source?.provider === "gmail" && trackedByGmail) ||
          (source?.provider === "managed" && options?.trackedByManaged === true)
        ) {
          return result;
        }
      } catch (error) {
        reportError(error, { boundary: "mail-update-lookup" });
      }
    }
    const publication = publishMailUpdate({ mailboxId, type });
    if (request.context.scheduleBackgroundTask) {
      request.context.scheduleBackgroundTask(publication);
    } else {
      await publication;
    }
    return result;
  };

export const notifyMailboxAccess = async (
  context: { scheduleBackgroundTask?: (task: Promise<unknown>) => void },
  recipientUserIds: readonly string[]
) => {
  if (recipientUserIds.length === 0) {
    return;
  }
  const notification = publishMailUpdate(
    { mailboxId: MAILBOX_ACCESS_UPDATE_SCOPE, type: "details.changed" },
    { recipientUserIds }
  );
  if (context.scheduleBackgroundTask) {
    context.scheduleBackgroundTask(notification);
  } else {
    await notification;
  }
};
