import { createHash, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { DatabaseExecutor } from "@quieter/database/client";
import { db } from "@quieter/database/client";
import {
  mailbox,
  managedMailMessage,
  organization,
  organizationApiMailMessage,
  organizationMailDeliveryEvent,
  organizationMailDeliveryRecipient,
  organizationMailOpenEvent,
  organizationMailRecipientSuppression,
  organizationMailSendIdempotency,
  organizationMailSuppressionAudit,
  organizationMailTrackingSettings,
} from "@quieter/database/schema";
import type {
  OrganizationMailDeliveryEventType,
  OrganizationMailDeliveryStatus,
  OrganizationMailSuppressionAction,
  OrganizationMailSuppressionReason,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import {
  extractMailAddress,
  splitMailAddressList,
} from "@quieter/mail/compose/schema";
import type { SendOperation } from "@quieter/mail/delivery";
import { OPEN_TRACKING_PATH_PREFIX } from "@quieter/mail/public-api";
import { getSendEnvelopeAddressList } from "@quieter/mail/send";
import {
  appendOpenTrackingPixel,
  buildOpenTrackingToken,
} from "@quieter/mail/tracking";
import { reportError } from "@quieter/observability";
import {
  and,
  count,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  notLike,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

import { recordGmailMailMarkerLoad } from "./gmail-open-tracking";
import { IMAP_COPY_PROVIDER_ID_PREFIX } from "./managed-mail/messages/identity";
import { OrganizationMailSendError } from "./organization-mail-policy";

export type OrganizationMailFeedbackRecipient = {
  diagnosticCode?: string;
  emailAddress: string;
  providerStatus?: string;
  reason?: string;
};

export type OrganizationMailFeedback = {
  sendOperationId?: string;
  sender?: string;
  eventType: OrganizationMailDeliveryEventType;
  occurredAt: Date;
  permanentFailure?: boolean;
  provider: string;
  providerMessageId: string;
  recipients: OrganizationMailFeedbackRecipient[];
  sourceEventId: string;
};

export class OrganizationMailFeedbackMessageNotFoundError extends Error {
  constructor(providerMessageId: string) {
    super(`Outbound message ${providerMessageId} is not available yet.`);
    this.name = "OrganizationMailFeedbackMessageNotFoundError";
  }
}

const normalizeRecipient = (recipient: string) =>
  extractMailAddress(recipient).trim().toLowerCase();

const normalizeRecipients = (recipients: string[]) => [
  ...new Set(recipients.map(normalizeRecipient).filter(Boolean)),
];

const DELIVERY_STATUS_RANK: Record<OrganizationMailDeliveryStatus, number> = {
  bounced: 5,
  complained: 6,
  delayed: 2,
  delivered: 3,
  queued: 0,
  rejected: 4,
  sent: 1,
};
const excludedDeliveryRecipient = alias(
  organizationMailDeliveryRecipient,
  "excluded"
);
const excludedMailOpenEvent = alias(organizationMailOpenEvent, "excluded");

export const isTerminalDeliveryStatus = (
  status: OrganizationMailDeliveryStatus
) => DELIVERY_STATUS_RANK[status] >= DELIVERY_STATUS_RANK.delivered;

export type DeliveryStatePoint = {
  occurredAt: Date;
  status: OrganizationMailDeliveryStatus;
};

export const mergeDeliveryStatus = (
  current: DeliveryStatePoint | null,
  incoming: DeliveryStatePoint
): DeliveryStatePoint => ({
  occurredAt: new Date(
    Math.max(
      current?.occurredAt.getTime() ?? -Infinity,
      incoming.occurredAt.getTime()
    )
  ),
  status:
    current !== null &&
    DELIVERY_STATUS_RANK[current.status] > DELIVERY_STATUS_RANK[incoming.status]
      ? current.status
      : incoming.status,
});

const suppressionSeveritySql = (column: unknown) =>
  sql`case ${column} when 'complaint' then 3 when 'bounce' then 2 when 'unsubscribe' then 1 else 0 end`;

const deliveryStatusRankSql = (column: unknown) => sql`case ${column}
  ${sql.join(
    Object.entries(DELIVERY_STATUS_RANK).map(
      ([status, rank]) => sql`when ${status} then ${rank}`
    ),
    sql` `
  )}
  else -1 end`;

const mergeDeliveryStatusSql = (statusColumn: unknown) => sql`case
  when ${gt(deliveryStatusRankSql(statusColumn), deliveryStatusRankSql(excludedDeliveryRecipient.status))} then ${statusColumn}
  else ${excludedDeliveryRecipient.status}
end`;

const resolveOrganizationId = async (providerMessageId: string) => {
  const [apiMessage] = await db
    .select({ organizationId: organizationApiMailMessage.organizationId })
    .from(organizationApiMailMessage)
    .where(eq(organizationApiMailMessage.providerMessageId, providerMessageId))
    .limit(1);

  if (apiMessage !== undefined) {
    return apiMessage.organizationId;
  }

  const [managedMessage] = await db
    .select({ organizationId: mailbox.organizationId })
    .from(managedMailMessage)
    .innerJoin(mailbox, eq(mailbox.id, managedMailMessage.mailboxId))
    .where(
      and(
        eq(managedMailMessage.providerMessageId, providerMessageId),
        eq(managedMailMessage.direction, "outbound")
      )
    )
    .limit(1);

  return managedMessage?.organizationId ?? null;
};

const createDedupeKey = (input: {
  eventType: OrganizationMailDeliveryEventType;
  provider: string;
  providerMessageId: string;
  recipient: string;
  sourceEventId: string;
}) =>
  createHash("sha256")
    .update(
      [
        input.provider,
        input.sourceEventId,
        input.providerMessageId,
        input.eventType,
        input.recipient,
      ].join("\n")
    )
    .digest("hex");

export type MessageDeliveryStatusRow = {
  messageId: string;
  status: OrganizationMailDeliveryStatus;
};

export const groupDeliveryStatusesByMessage = (
  rows: readonly MessageDeliveryStatusRow[]
) => {
  const statuses: Record<string, OrganizationMailDeliveryStatus[]> = {};
  for (const row of rows) {
    const existing = statuses[row.messageId];
    if (existing === undefined) {
      statuses[row.messageId] = [row.status];
    } else {
      existing.push(row.status);
    }
  }
  return statuses;
};

export const getSuppressionReason = (
  feedback: Pick<OrganizationMailFeedback, "eventType" | "permanentFailure">
): OrganizationMailSuppressionReason | null => {
  if (feedback.eventType === "complained") {
    return "complaint";
  }
  if (feedback.eventType === "unsubscribed") {
    return "unsubscribe";
  }
  if (feedback.eventType === "bounced" && feedback.permanentFailure === true) {
    return "bounce";
  }
  return null;
};

export const assertOrganizationMailRecipientsNotSuppressed = async (
  input: {
    organizationId: string;
    recipients: string[];
  },
  executor: DatabaseExecutor = db
) => {
  const recipients = normalizeRecipients(input.recipients);
  if (recipients.length === 0) {
    return;
  }

  const [suppression] = await executor
    .select({ recipient: organizationMailRecipientSuppression.recipient })
    .from(organizationMailRecipientSuppression)
    .where(
      and(
        eq(
          organizationMailRecipientSuppression.organizationId,
          input.organizationId
        ),
        inArray(organizationMailRecipientSuppression.recipient, recipients),
        isNull(organizationMailRecipientSuppression.revokedAt)
      )
    )
    .limit(1);

  if (suppression !== undefined) {
    throw new OrganizationMailSendError(
      `${suppression.recipient} is blocked from receiving mail from this team.`,
      422,
      { code: "recipient_suppressed", recipient: suppression.recipient }
    );
  }
};

type DatabaseTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const recordSuppressionAudit = async (
  transaction: DatabaseTransaction,
  input: {
    action: OrganizationMailSuppressionAction;
    actorUserId: string | null;
    createdAt: Date;
    organizationId: string;
    reason: OrganizationMailSuppressionReason;
    recipient: string;
    sourceProviderMessageId: string | null;
  }
) => {
  await transaction.insert(organizationMailSuppressionAudit).values({
    action: input.action,
    actorUserId: input.actorUserId,
    createdAt: input.createdAt,
    id: randomUUID(),
    organizationId: input.organizationId,
    reason: input.reason,
    recipient: input.recipient,
    sourceProviderMessageId: input.sourceProviderMessageId,
  });
};

const applySuppressionChange = async (
  transaction: DatabaseTransaction,
  input: {
    actorUserId: string | null;
    createdAt: Date;
    occurredAt?: Date;
    organizationId: string;
    recipient: string;
    sourceProviderMessageId: string | null;
    suppressionReason: OrganizationMailSuppressionReason;
  }
) => {
  const inserted = await transaction
    .insert(organizationMailRecipientSuppression)
    .values({
      createdAt: input.createdAt,
      organizationId: input.organizationId,
      reason: input.suppressionReason,
      recipient: input.recipient,
      revokedAt: null,
      sourceProviderMessageId: input.sourceProviderMessageId,
      updatedAt: input.createdAt,
    })
    .onConflictDoNothing({
      target: [
        organizationMailRecipientSuppression.organizationId,
        organizationMailRecipientSuppression.recipient,
      ],
    })
    .returning({ recipient: organizationMailRecipientSuppression.recipient });

  if (inserted.length > 0) {
    await recordSuppressionAudit(transaction, {
      action: "suppressed",
      actorUserId: input.actorUserId,
      createdAt: input.createdAt,
      organizationId: input.organizationId,
      reason: input.suppressionReason,
      recipient: input.recipient,
      sourceProviderMessageId: input.sourceProviderMessageId,
    });
    return true;
  }

  const updated = await transaction
    .update(organizationMailRecipientSuppression)
    .set({
      reason: sql`case
        when ${isNotNull(organizationMailRecipientSuppression.revokedAt)} then ${input.suppressionReason}
        when ${gte(suppressionSeveritySql(organizationMailRecipientSuppression.reason), suppressionSeveritySql(input.suppressionReason))}
          then ${organizationMailRecipientSuppression.reason}
        else ${input.suppressionReason}
      end`,
      revokedAt: null,
      sourceProviderMessageId: input.sourceProviderMessageId,
      updatedAt: input.createdAt,
    })
    .where(
      and(
        eq(
          organizationMailRecipientSuppression.organizationId,
          input.organizationId
        ),
        eq(organizationMailRecipientSuppression.recipient, input.recipient),
        ...(input.occurredAt === undefined
          ? []
          : [
              or(
                isNull(organizationMailRecipientSuppression.revokedAt),
                lt(
                  organizationMailRecipientSuppression.revokedAt,
                  input.occurredAt
                )
              ),
            ]),
        or(
          isNotNull(organizationMailRecipientSuppression.revokedAt),
          lt(
            suppressionSeveritySql(organizationMailRecipientSuppression.reason),
            suppressionSeveritySql(input.suppressionReason)
          )
        )
      )
    )
    .returning({
      reason: organizationMailRecipientSuppression.reason,
    });

  if (updated.length === 0) {
    return false;
  }

  await recordSuppressionAudit(transaction, {
    action: "suppressed",
    actorUserId: input.actorUserId,
    createdAt: input.createdAt,
    organizationId: input.organizationId,
    reason: updated[0].reason,
    recipient: input.recipient,
    sourceProviderMessageId: input.sourceProviderMessageId,
  });
  return true;
};

export const recordOrganizationMailFeedback = async (
  feedback: OrganizationMailFeedback
) => {
  let recoveredOrganizationId: string | undefined;
  if (feedback.sendOperationId !== undefined && feedback.sender !== undefined) {
    const [operation] = await db
      .select()
      .from(organizationMailSendIdempotency)
      .where(eq(organizationMailSendIdempotency.id, feedback.sendOperationId))
      .limit(1);
    if (
      operation?.snapshot !== undefined &&
      operation.snapshot !== null &&
      normalizeRecipient(operation.snapshot.sender) ===
        normalizeRecipient(feedback.sender)
    ) {
      const [accepted] = await db
        .update(organizationMailSendIdempotency)
        .set({
          response: { messageId: feedback.providerMessageId, sent: true },
          status: "accepted",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(organizationMailSendIdempotency.id, operation.id),
            inArray(organizationMailSendIdempotency.status, [
              "submitting",
              "unknown",
              "accepted",
            ]),
            or(
              isNull(organizationMailSendIdempotency.response),
              eq(
                sql<string>`${organizationMailSendIdempotency.response}->>'messageId'`,
                feedback.providerMessageId
              )
            )
          )
        )
        .returning({
          organizationId: organizationMailSendIdempotency.organizationId,
        });
      recoveredOrganizationId = accepted?.organizationId;
    }
  }
  const organizationId =
    recoveredOrganizationId ??
    (await resolveOrganizationId(feedback.providerMessageId));
  if (organizationId === null) {
    throw new OrganizationMailFeedbackMessageNotFoundError(
      feedback.providerMessageId
    );
  }

  const recipients = feedback.recipients
    .map((recipient) => ({
      ...recipient,
      emailAddress: normalizeRecipient(recipient.emailAddress),
    }))
    .filter((recipient) => recipient.emailAddress !== "");
  const suppressionReason = getSuppressionReason(feedback);
  const now = new Date();

  await db.transaction(async (transaction) => {
    await transaction
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, organizationId))
      .for("update");
    for (const recipient of recipients.toSorted((a, b) =>
      a.emailAddress.localeCompare(b.emailAddress)
    )) {
      const dedupeKey = createDedupeKey({
        eventType: feedback.eventType,
        provider: feedback.provider,
        providerMessageId: feedback.providerMessageId,
        recipient: recipient.emailAddress,
        sourceEventId: feedback.sourceEventId,
      });
      const insertedEvents = await transaction
        .insert(organizationMailDeliveryEvent)
        .values({
          createdAt: now,
          dedupeKey,
          diagnosticCode: recipient.diagnosticCode,
          eventType: feedback.eventType,
          id: randomUUID(),
          occurredAt: feedback.occurredAt,
          organizationId,
          provider: feedback.provider,
          providerMessageId: feedback.providerMessageId,
          providerStatus: recipient.providerStatus,
          reason: recipient.reason,
          recipient: recipient.emailAddress,
        })
        .onConflictDoNothing({
          target: organizationMailDeliveryEvent.dedupeKey,
        })
        .returning({ id: organizationMailDeliveryEvent.id });

      if (insertedEvents.length === 0) {
        continue;
      }

      if (
        feedback.eventType !== "opened" &&
        feedback.eventType !== "unsubscribed"
      ) {
        await transaction
          .insert(organizationMailDeliveryRecipient)
          .values({
            createdAt: now,
            lastEventAt: feedback.occurredAt,
            organizationId,
            providerMessageId: feedback.providerMessageId,
            recipient: recipient.emailAddress,
            status: feedback.eventType,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            set: {
              lastEventAt: sql`greatest(${organizationMailDeliveryRecipient.lastEventAt}, ${excludedDeliveryRecipient.lastEventAt})`,
              status: mergeDeliveryStatusSql(
                organizationMailDeliveryRecipient.status
              ),
              updatedAt: now,
            },
            target: [
              organizationMailDeliveryRecipient.organizationId,
              organizationMailDeliveryRecipient.providerMessageId,
              organizationMailDeliveryRecipient.recipient,
            ],
          });
      }
      if (suppressionReason !== null) {
        await applySuppressionChange(transaction, {
          actorUserId: null,
          createdAt: now,
          occurredAt: feedback.occurredAt,
          organizationId,
          recipient: recipient.emailAddress,
          sourceProviderMessageId: feedback.providerMessageId,
          suppressionReason,
        });
      }
    }
  });
};

export const suppressOrganizationMailRecipient = async (input: {
  actorUserId: string;
  organizationId: string;
  recipient: string;
}) => {
  const recipient = normalizeRecipient(input.recipient);
  if (recipient === "") {
    throw new OrganizationMailSendError("A valid address is required.", 422);
  }
  const changed = await db.transaction(async (transaction) => {
    await transaction
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, input.organizationId))
      .for("update");
    return await applySuppressionChange(transaction, {
      actorUserId: input.actorUserId,
      createdAt: new Date(),
      organizationId: input.organizationId,
      recipient,
      sourceProviderMessageId: null,
      suppressionReason: "manual",
    });
  });
  return { changed };
};

export const unsuppressOrganizationMailRecipient = async (input: {
  actorUserId: string;
  organizationId: string;
  recipient: string;
}) => {
  const recipient = normalizeRecipient(input.recipient);
  if (recipient === "") {
    throw new OrganizationMailSendError("A valid address is required.", 422);
  }
  return await db.transaction(async (transaction) => {
    await transaction
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, input.organizationId))
      .for("update");
    const now = new Date();
    const revoked = await transaction
      .update(organizationMailRecipientSuppression)
      .set({ revokedAt: now, updatedAt: now })
      .where(
        and(
          eq(
            organizationMailRecipientSuppression.organizationId,
            input.organizationId
          ),
          eq(organizationMailRecipientSuppression.recipient, recipient),
          isNull(organizationMailRecipientSuppression.revokedAt)
        )
      )
      .returning({
        reason: organizationMailRecipientSuppression.reason,
      });

    if (revoked.length === 0) {
      return { changed: false };
    }

    await recordSuppressionAudit(transaction, {
      action: "unsuppressed",
      actorUserId: input.actorUserId,
      createdAt: now,
      organizationId: input.organizationId,
      reason: revoked[0].reason,
      recipient,
      sourceProviderMessageId: null,
    });
    return { changed: true };
  });
};

export const getTransactionalSendOperation = async (input: {
  idempotencyKey: string;
  organizationId: string;
}): Promise<SendOperation | null> => {
  const [operation] = await db
    .select({
      response: organizationMailSendIdempotency.response,
      status: organizationMailSendIdempotency.status,
    })
    .from(organizationMailSendIdempotency)
    .where(
      and(
        eq(
          organizationMailSendIdempotency.organizationId,
          input.organizationId
        ),
        eq(
          organizationMailSendIdempotency.idempotencyKey,
          input.idempotencyKey
        ),
        sql`${organizationMailSendIdempotency.snapshot}->>'kind' = 'api'`
      )
    )
    .limit(1);
  if (operation === undefined) {
    return null;
  }
  switch (operation.status) {
    case "accepted":
    case "completed": {
      const messageId = operation.response?.messageId;
      return messageId
        ? { messageId, status: "accepted" }
        : { status: "unknown" };
    }
    case "rejected":
    case "unknown": {
      return { status: operation.status };
    }
    case "pending":
    case "prepared":
    case "submitting": {
      return { status: "pending" };
    }
    default: {
      const exhaustive: never = operation.status;
      return exhaustive;
    }
  }
};

export const transactionalRecipients = (
  message: Pick<
    typeof organizationApiMailMessage.$inferSelect,
    "to" | "cc" | "bcc"
  >
) => {
  const addresses = [message.to, message.cc, message.bcc].flatMap((value) =>
    splitMailAddressList(value ?? "")
  );
  return getSendEnvelopeAddressList(addresses);
};

export const unobservedRecipients = (
  recipients: string[],
  feedback: readonly { recipient: string }[]
) => {
  const observed = new Set(feedback.map(({ recipient }) => recipient));
  return recipients.filter((recipient) => !observed.has(recipient));
};

const getTransactionalDeliverySource = async (input: {
  organizationId: string;
  providerMessageId: string;
}) => {
  const [message] = await db
    .select({
      bcc: organizationApiMailMessage.bcc,
      cc: organizationApiMailMessage.cc,
      metadata: organizationApiMailMessage.metadata,
      sentAt: organizationApiMailMessage.sentAt,
      to: organizationApiMailMessage.to,
    })
    .from(organizationApiMailMessage)
    .where(
      and(
        eq(organizationApiMailMessage.organizationId, input.organizationId),
        eq(
          organizationApiMailMessage.providerMessageId,
          input.providerMessageId
        )
      )
    )
    .limit(1);
  if (message !== undefined) {
    return {
      metadata: message.metadata ?? undefined,
      recipients: transactionalRecipients(message),
      sentAt: message.sentAt,
    };
  }
  const [receipt] = await db
    .select({ snapshot: organizationMailSendIdempotency.snapshot })
    .from(organizationMailSendIdempotency)
    .where(
      and(
        eq(
          organizationMailSendIdempotency.organizationId,
          input.organizationId
        ),
        eq(
          sql<string>`${organizationMailSendIdempotency.response}->>'messageId'`,
          input.providerMessageId
        ),
        sql`${organizationMailSendIdempotency.snapshot}->>'kind' = 'api' and ${organizationMailSendIdempotency.status} in ('accepted', 'completed')`
      )
    )
    .limit(1);
  const snapshot = receipt?.snapshot;
  return snapshot === undefined || snapshot === null
    ? null
    : {
        metadata: snapshot.metadata,
        recipients: getSendEnvelopeAddressList([
          ...snapshot.to,
          ...snapshot.cc,
          ...snapshot.bcc,
        ]),
        sentAt: new Date(snapshot.sentAt),
      };
};

export const getOrganizationMailDelivery = async (input: {
  organizationId: string;
  providerMessageId: string;
  transactionalOnly?: boolean;
}) => {
  const transactionalOnly = input.transactionalOnly === true;
  const source = transactionalOnly
    ? await getTransactionalDeliverySource(input)
    : null;
  if (
    transactionalOnly
      ? source === null
      : (await resolveOrganizationId(input.providerMessageId)) !==
        input.organizationId
  ) {
    return null;
  }

  const [recipients, events, openEvents] = await Promise.all([
    db
      .select({
        lastEventAt: organizationMailDeliveryRecipient.lastEventAt,
        recipient: organizationMailDeliveryRecipient.recipient,
        status: organizationMailDeliveryRecipient.status,
      })
      .from(organizationMailDeliveryRecipient)
      .where(
        and(
          eq(
            organizationMailDeliveryRecipient.organizationId,
            input.organizationId
          ),
          eq(
            organizationMailDeliveryRecipient.providerMessageId,
            input.providerMessageId
          )
        )
      ),
    db
      .select({
        diagnosticCode: organizationMailDeliveryEvent.diagnosticCode,
        eventType: organizationMailDeliveryEvent.eventType,
        occurredAt: organizationMailDeliveryEvent.occurredAt,
        providerStatus: organizationMailDeliveryEvent.providerStatus,
        reason: organizationMailDeliveryEvent.reason,
        recipient: organizationMailDeliveryEvent.recipient,
      })
      .from(organizationMailDeliveryEvent)
      .where(
        and(
          eq(
            organizationMailDeliveryEvent.organizationId,
            input.organizationId
          ),
          eq(
            organizationMailDeliveryEvent.providerMessageId,
            input.providerMessageId
          )
        )
      )
      .orderBy(desc(organizationMailDeliveryEvent.occurredAt)),
    db
      .select({
        firstLoadedAt: organizationMailOpenEvent.firstOpenedAt,
        lastLoadedAt: organizationMailOpenEvent.lastOpenedAt,
        reportedLoadCount: organizationMailOpenEvent.reportedOpenCount,
      })
      .from(organizationMailOpenEvent)
      .where(
        and(
          eq(organizationMailOpenEvent.organizationId, input.organizationId),
          eq(
            organizationMailOpenEvent.providerMessageId,
            input.providerMessageId
          )
        )
      )
      .limit(1),
  ]);

  const queuedRecipients = source
    ? unobservedRecipients(source.recipients, recipients).map((recipient) => ({
        lastEventAt: source.sentAt,
        recipient,
        status: "queued" as const,
      }))
    : [];
  return {
    deliveryTrackingAvailable: true,
    events,
    messageId: input.providerMessageId,
    metadata: source?.metadata,
    openTracking: openEvents[0] ?? null,
    recipients: [...recipients, ...queuedRecipients],
  };
};

const suppressionCursorSchema = z.object({
  createdAt: z.iso.datetime(),
  recipient: z.email(),
});

export const listOrganizationMailRecipientSuppressionPage = async (input: {
  cursor?: string;
  organizationId: string;
  limit?: number;
  recipient?: string;
  transactionalSourceOnly?: boolean;
}) => {
  let cursor: z.output<typeof suppressionCursorSchema> | undefined;
  if (input.cursor !== undefined) {
    try {
      cursor = suppressionCursorSchema.parse(
        JSON.parse(Buffer.from(input.cursor, "base64url").toString("utf-8"))
      );
    } catch {
      throw new ORPCError("BAD_REQUEST", {
        message: "Invalid suppression cursor.",
      });
    }
  }
  const limit = input.limit ?? 100;
  const table = organizationMailRecipientSuppression;
  const rows = await db
    .select({
      createdAt: organizationMailRecipientSuppression.createdAt,
      cursorDate: sql<string>`to_char(${table.createdAt}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      reason: organizationMailRecipientSuppression.reason,
      recipient: organizationMailRecipientSuppression.recipient,
      sourceProviderMessageId:
        input.transactionalSourceOnly === true
          ? sql<string | null>`case when exists (
          select 1 from ${organizationApiMailMessage}
          where ${organizationApiMailMessage.organizationId} = ${table.organizationId}
          and ${organizationApiMailMessage.providerMessageId} = ${table.sourceProviderMessageId}
        ) then ${table.sourceProviderMessageId} else null end`
          : table.sourceProviderMessageId,
    })
    .from(organizationMailRecipientSuppression)
    .where(
      and(
        eq(
          organizationMailRecipientSuppression.organizationId,
          input.organizationId
        ),
        isNull(organizationMailRecipientSuppression.revokedAt),
        input.recipient === undefined
          ? undefined
          : eq(table.recipient, normalizeRecipient(input.recipient)),
        cursor === undefined
          ? undefined
          : or(
              sql`${table.createdAt} < ${cursor.createdAt}::timestamp`,
              and(
                sql`${table.createdAt} = ${cursor.createdAt}::timestamp`,
                lt(table.recipient, cursor.recipient)
              )
            )
      )
    )
    .orderBy(desc(table.createdAt), desc(table.recipient))
    .limit(limit + 1);
  const data = rows.slice(0, limit);
  const last = data.at(-1);
  return {
    data: data.map(({ cursorDate: _cursorDate, ...item }) => item),
    nextCursor:
      rows.length > limit && last !== undefined
        ? Buffer.from(
            JSON.stringify({
              createdAt: last.cursorDate,
              recipient: last.recipient,
            })
          ).toString("base64url")
        : undefined,
  };
};

export const listOrganizationMailRecipientSuppressions = async (input: {
  organizationId: string;
  limit?: number;
  recipient?: string;
}) => {
  const { data } = await listOrganizationMailRecipientSuppressionPage(input);
  return data;
};

export const listOrganizationMailSuppressionAudit = async (input: {
  organizationId: string;
  limit?: number;
  recipient?: string;
}) => {
  const conditions = [
    eq(organizationMailSuppressionAudit.organizationId, input.organizationId),
  ];
  if (input.recipient !== undefined && input.recipient.trim() !== "") {
    conditions.push(
      eq(
        organizationMailSuppressionAudit.recipient,
        normalizeRecipient(input.recipient)
      )
    );
  }

  return await db
    .select({
      action: organizationMailSuppressionAudit.action,
      actorUserId: organizationMailSuppressionAudit.actorUserId,
      createdAt: organizationMailSuppressionAudit.createdAt,
      id: organizationMailSuppressionAudit.id,
      reason: organizationMailSuppressionAudit.reason,
      recipient: organizationMailSuppressionAudit.recipient,
      sourceProviderMessageId:
        organizationMailSuppressionAudit.sourceProviderMessageId,
    })
    .from(organizationMailSuppressionAudit)
    .where(and(...conditions))
    .orderBy(desc(organizationMailSuppressionAudit.createdAt))
    .limit(Math.min(Math.max(input.limit ?? 100, 1), 500));
};

/**
 * Recomputes recipient projections from the immutable event log without
 * touching events. Repairs projection drift; missed notifications are repaired
 * by replaying them through the normal idempotent ingestion path.
 */
export const reconcileOrganizationMailDeliveryRecipients = async (input: {
  organizationId: string;
  providerMessageId: string;
}) =>
  await db.transaction(async (transaction) => {
    // Feedback ingestion serializes on the organization row. Taking the same
    // lock keeps this read-compute-replace atomic with delivery events, so a
    // committed event cannot be overwritten by a stale recomputation.
    await transaction
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, input.organizationId))
      .for("update");
    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify([input.organizationId, input.providerMessageId])}, 0))`
    );
    const events = await transaction
      .select({
        occurredAt: organizationMailDeliveryEvent.occurredAt,
        recipient: organizationMailDeliveryEvent.recipient,
        status: organizationMailDeliveryEvent.eventType,
      })
      .from(organizationMailDeliveryEvent)
      .where(
        and(
          eq(
            organizationMailDeliveryEvent.organizationId,
            input.organizationId
          ),
          eq(
            organizationMailDeliveryEvent.providerMessageId,
            input.providerMessageId
          )
        )
      )
      .orderBy(
        organizationMailDeliveryEvent.occurredAt,
        organizationMailDeliveryEvent.createdAt
      );

    const projections = new Map<string, DeliveryStatePoint>();
    for (const event of events) {
      if (event.status === "opened" || event.status === "unsubscribed") {
        continue;
      }
      const merged = mergeDeliveryStatus(
        projections.get(event.recipient) ?? null,
        {
          occurredAt: event.occurredAt,
          status: event.status,
        }
      );
      projections.set(event.recipient, merged);
    }

    const now = new Date();
    await transaction
      .delete(organizationMailDeliveryRecipient)
      .where(
        and(
          eq(
            organizationMailDeliveryRecipient.organizationId,
            input.organizationId
          ),
          eq(
            organizationMailDeliveryRecipient.providerMessageId,
            input.providerMessageId
          )
        )
      );
    await Promise.all(
      [...projections.entries()].map(([recipient, state]) =>
        transaction
          .insert(organizationMailDeliveryRecipient)
          .values({
            createdAt: now,
            lastEventAt: state.occurredAt,
            organizationId: input.organizationId,
            providerMessageId: input.providerMessageId,
            recipient,
            status: state.status,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            set: {
              lastEventAt: sql`greatest(${organizationMailDeliveryRecipient.lastEventAt}, ${excludedDeliveryRecipient.lastEventAt})`,
              status: mergeDeliveryStatusSql(
                organizationMailDeliveryRecipient.status
              ),
              updatedAt: now,
            },
            target: [
              organizationMailDeliveryRecipient.organizationId,
              organizationMailDeliveryRecipient.providerMessageId,
              organizationMailDeliveryRecipient.recipient,
            ],
          })
      )
    );
    return { reconciled: projections.size };
  });

export type OrganizationMailTrackingSettings = {
  allowPerSendOverride: boolean;
  openTrackingEnabled: boolean;
};

export const getOrganizationMailTrackingSettings = async (input: {
  organizationId: string;
}): Promise<OrganizationMailTrackingSettings> => {
  const [settings] = await db
    .select({
      allowPerSendOverride:
        organizationMailTrackingSettings.allowPerSendOverride,
      openTrackingEnabled: organizationMailTrackingSettings.openTrackingEnabled,
    })
    .from(organizationMailTrackingSettings)
    .where(
      eq(organizationMailTrackingSettings.organizationId, input.organizationId)
    )
    .limit(1);

  return (
    settings ?? {
      allowPerSendOverride: false,
      openTrackingEnabled: false,
    }
  );
};

export const setOrganizationMailTrackingSettings = async (input: {
  actorUserId: string;
  allowPerSendOverride?: boolean;
  openTrackingEnabled?: boolean;
  organizationId: string;
}) => {
  const now = new Date();
  const next = {
    allowPerSendOverride: input.allowPerSendOverride ?? false,
    openTrackingEnabled: input.openTrackingEnabled ?? false,
  };

  const [saved] = await db
    .insert(organizationMailTrackingSettings)
    .values({
      ...next,
      createdAt: now,
      organizationId: input.organizationId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      set: {
        ...(input.openTrackingEnabled === undefined
          ? {}
          : { openTrackingEnabled: input.openTrackingEnabled }),
        ...(input.allowPerSendOverride === undefined
          ? {}
          : { allowPerSendOverride: input.allowPerSendOverride }),
        updatedAt: now,
      },
      target: organizationMailTrackingSettings.organizationId,
    })
    .returning({
      allowPerSendOverride:
        organizationMailTrackingSettings.allowPerSendOverride,
      openTrackingEnabled: organizationMailTrackingSettings.openTrackingEnabled,
    });
  if (saved === undefined) {
    throw new Error("Tracking settings were not saved.");
  }
  return saved;
};

/**
 * Precedence: tracking stays off unless the organization enables it. A
 * per-send value is honored only when the organization allows overrides.
 */
export const resolveEffectiveOpenTracking = (
  settings: { allowPerSendOverride: boolean; openTrackingEnabled: boolean },
  openTracking?: boolean
) => {
  if (!settings.openTrackingEnabled) {
    return false;
  }
  if (openTracking === undefined) {
    return true;
  }
  return settings.allowPerSendOverride ? openTracking : true;
};

export const resolveOrganizationMailOpenTracking = async (input: {
  openTracking?: boolean;
  organizationId: string;
}) =>
  resolveEffectiveOpenTracking(
    await getOrganizationMailTrackingSettings(input),
    input.openTracking
  );

/**
 * Builds the html transform that appends the signed open marker when tracking
 * is active for a send. Missing signing configuration disables the marker for
 * that send and is reported rather than failing delivery.
 */
export const buildOpenTrackingHtmlTransform = (input: {
  messageHeaderId: string;
  openTrackingEnabled: boolean;
}): { htmlTransform?: (html: string) => string } => {
  if (!input.openTrackingEnabled) {
    return {};
  }
  const secret = serverEnv.BETTER_AUTH_SECRET;
  const baseUrl =
    serverEnv.QUIETER_SELF_HOSTED === true
      ? serverEnv.QUIETER_SELF_HOST_MAIL_API_ORIGIN
      : serverEnv.BETTER_AUTH_URL;
  if (!secret || !baseUrl) {
    reportError(
      new Error("Open tracking is enabled but signing config is missing."),
      { operation: "organization-mail:open-tracking-config" }
    );
    return {};
  }
  const token = buildOpenTrackingToken({
    messageHeaderId: input.messageHeaderId,
    secret,
  });
  return {
    htmlTransform: (html: string) =>
      appendOpenTrackingPixel(
        html,
        `${baseUrl}${OPEN_TRACKING_PATH_PREFIX}/${token}`
      ),
  };
};

const resolveOpenEventTarget = async (providerMessageId: string) => {
  const [apiMessage] = await db
    .select({
      bcc: organizationApiMailMessage.bcc,
      cc: organizationApiMailMessage.cc,
      organizationId: organizationApiMailMessage.organizationId,
      to: organizationApiMailMessage.to,
    })
    .from(organizationApiMailMessage)
    .where(eq(organizationApiMailMessage.providerMessageId, providerMessageId))
    .limit(1);

  if (apiMessage !== undefined) {
    return apiMessage;
  }

  const [managedMessage] = await db
    .select({
      bcc: managedMailMessage.bcc,
      cc: managedMailMessage.cc,
      organizationId: mailbox.organizationId,
      to: managedMailMessage.to,
    })
    .from(managedMailMessage)
    .innerJoin(mailbox, eq(mailbox.id, managedMailMessage.mailboxId))
    .where(
      and(
        eq(managedMailMessage.providerMessageId, providerMessageId),
        eq(managedMailMessage.direction, "outbound")
      )
    )
    .limit(1);

  return managedMessage ?? null;
};

const MAX_REPORTED_OPENS = 10_000;

/**
 * Records an open marker load. Opens are approximate: mail clients, privacy
 * proxies, and caches can fetch or block the marker arbitrarily. The signal is
 * bounded to one row per message with a capped counter; duplicate loads never
 * inflate history. Only unambiguous single-recipient sends are attributed to a
 * recipient.
 */
export const recordOrganizationMailOpenEvent = async (input: {
  occurredAt: Date;
  providerMessageId: string;
}) => {
  const target = await resolveOpenEventTarget(input.providerMessageId);
  if (target === null || target.organizationId === null) {
    throw new OrganizationMailFeedbackMessageNotFoundError(
      input.providerMessageId
    );
  }
  const recipients = normalizeRecipients([
    ...splitMailAddressList(target.to ?? undefined),
    ...splitMailAddressList(target.cc ?? undefined),
    ...splitMailAddressList(target.bcc ?? undefined),
  ]);
  const attributedRecipient = recipients.length === 1 ? recipients[0] : null;
  const { organizationId } = target;
  const now = input.occurredAt;

  return await db.transaction(async (transaction) => {
    if (attributedRecipient !== null) {
      await transaction
        .insert(organizationMailDeliveryEvent)
        .values({
          createdAt: now,
          dedupeKey: createDedupeKey({
            eventType: "opened",
            provider: "quieter",
            providerMessageId: input.providerMessageId,
            recipient: attributedRecipient,
            sourceEventId: "open-marker",
          }),
          eventType: "opened",
          id: randomUUID(),
          occurredAt: now,
          organizationId,
          provider: "quieter",
          providerMessageId: input.providerMessageId,
          recipient: attributedRecipient,
        })
        .onConflictDoNothing({
          target: organizationMailDeliveryEvent.dedupeKey,
        })
        .returning({ id: organizationMailDeliveryEvent.id });
    }

    const [openRow] = await transaction
      .insert(organizationMailOpenEvent)
      .values({
        createdAt: now,
        firstOpenedAt: now,
        id: randomUUID(),
        lastOpenedAt: now,
        organizationId,
        providerMessageId: input.providerMessageId,
        recipient: attributedRecipient,
        reportedOpenCount: 1,
      })
      .onConflictDoUpdate({
        set: {
          firstOpenedAt: sql`least(${organizationMailOpenEvent.firstOpenedAt}, ${excludedMailOpenEvent.firstOpenedAt})`,
          lastOpenedAt: sql`greatest(${organizationMailOpenEvent.lastOpenedAt}, ${excludedMailOpenEvent.lastOpenedAt})`,
          reportedOpenCount: sql`least(${organizationMailOpenEvent.reportedOpenCount} + 1, ${MAX_REPORTED_OPENS})`,
        },
        target: [
          organizationMailOpenEvent.organizationId,
          organizationMailOpenEvent.providerMessageId,
        ],
      })
      .returning({
        reportedOpenCount: organizationMailOpenEvent.reportedOpenCount,
      });

    return { attributedRecipient, firstOpen: openRow?.reportedOpenCount === 1 };
  });
};

/**
 * Records an open-marker load addressed by the quieter Message-ID header.
 * Tokens never carry database ids, so this resolves the header to the stored
 * outbound message first.
 */
export const recordOrganizationMailMarkerLoad = async (input: {
  messageHeaderId: string;
  occurredAt: Date;
}) => {
  const [apiRow] = await db
    .select({
      providerMessageId: organizationApiMailMessage.providerMessageId,
    })
    .from(organizationApiMailMessage)
    .where(
      eq(organizationApiMailMessage.messageHeaderId, input.messageHeaderId)
    )
    .limit(1);

  let providerMessageId = apiRow?.providerMessageId;
  if (providerMessageId === undefined) {
    const [managedRow] = await db
      .select({
        providerMessageId: managedMailMessage.providerMessageId,
      })
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.messageHeaderId, input.messageHeaderId),
          notLike(managedMailMessage.providerMessageId, "draft:%"),
          notLike(
            managedMailMessage.providerMessageId,
            `${IMAP_COPY_PROVIDER_ID_PREFIX}%`
          ),
          eq(managedMailMessage.direction, "outbound")
        )
      )
      .limit(1);
    providerMessageId = managedRow?.providerMessageId;
  }

  if (providerMessageId === undefined || providerMessageId === "") {
    const gmailOpen = await recordGmailMailMarkerLoad(input);
    if (gmailOpen !== null) {
      return gmailOpen;
    }
    throw new OrganizationMailFeedbackMessageNotFoundError(
      input.messageHeaderId
    );
  }

  return await recordOrganizationMailOpenEvent({
    occurredAt: input.occurredAt,
    providerMessageId,
  });
};

export type OrganizationMailDeliveryMetrics = {
  dailyEvents: {
    date: string;
    eventsByType: Partial<Record<OrganizationMailDeliveryEventType, number>>;
  }[];
  eventsByType: Partial<Record<OrganizationMailDeliveryEventType, number>>;
  openedMessages: number;
};

export const getOrganizationMailDeliveryMetrics = async (input: {
  from?: Date;
  mailboxId?: string;
  organizationId: string;
  to?: Date;
  transactionalOnly?: boolean;
}): Promise<OrganizationMailDeliveryMetrics> => {
  const messageSource = (
    providerMessageId:
      | typeof organizationMailDeliveryEvent.providerMessageId
      | typeof organizationMailOpenEvent.providerMessageId
  ) => {
    if (input.transactionalOnly === true) {
      return exists(
        db
          .select({ id: organizationApiMailMessage.id })
          .from(organizationApiMailMessage)
          .where(
            and(
              eq(
                organizationApiMailMessage.organizationId,
                input.organizationId
              ),
              eq(
                organizationApiMailMessage.providerMessageId,
                providerMessageId
              )
            )
          )
      );
    }
    return input.mailboxId
      ? exists(
          db
            .select({ id: managedMailMessage.id })
            .from(managedMailMessage)
            .where(
              and(
                eq(managedMailMessage.providerMessageId, providerMessageId),
                eq(managedMailMessage.mailboxId, input.mailboxId),
                eq(managedMailMessage.direction, "outbound")
              )
            )
        )
      : undefined;
  };

  const distinctEvents = db
    .select({
      eventType: organizationMailDeliveryEvent.eventType,
      occurredAt: sql`min(${organizationMailDeliveryEvent.occurredAt})`.as(
        "occurredAt"
      ),
    })
    .from(organizationMailDeliveryEvent)
    .where(
      and(
        eq(organizationMailDeliveryEvent.organizationId, input.organizationId),
        messageSource(organizationMailDeliveryEvent.providerMessageId),
        input.from && gte(organizationMailDeliveryEvent.occurredAt, input.from),
        input.to && lte(organizationMailDeliveryEvent.occurredAt, input.to)
      )
    )
    .groupBy(
      organizationMailDeliveryEvent.eventType,
      organizationMailDeliveryEvent.providerMessageId,
      organizationMailDeliveryEvent.recipient
    )
    .as("distinctEvents");
  const eventDate = sql<string>`to_char(${distinctEvents.occurredAt}, 'YYYY-MM-DD')`;
  const [eventRows, [openRow]] = await Promise.all([
    db
      .select({
        count: count(),
        date: eventDate,
        eventType: distinctEvents.eventType,
      })
      .from(distinctEvents)
      .groupBy(eventDate, distinctEvents.eventType)
      .orderBy(eventDate),
    db
      .select({
        openedMessages: count(),
      })
      .from(organizationMailOpenEvent)
      .where(
        and(
          eq(organizationMailOpenEvent.organizationId, input.organizationId),
          messageSource(organizationMailOpenEvent.providerMessageId),
          input.from &&
            gte(organizationMailOpenEvent.firstOpenedAt, input.from),
          input.to && lte(organizationMailOpenEvent.firstOpenedAt, input.to)
        )
      ),
  ]);

  const eventsByType: OrganizationMailDeliveryMetrics["eventsByType"] = {};
  const dailyEvents = new Map<
    string,
    OrganizationMailDeliveryMetrics["dailyEvents"][number]
  >();
  for (const row of eventRows) {
    eventsByType[row.eventType] =
      (eventsByType[row.eventType] ?? 0) + row.count;
    const day = dailyEvents.get(row.date) ?? {
      date: row.date,
      eventsByType: {},
    };
    day.eventsByType[row.eventType] = row.count;
    dailyEvents.set(row.date, day);
  }

  return {
    dailyEvents: [...dailyEvents.values()],
    eventsByType,
    openedMessages: openRow?.openedMessages ?? 0,
  } satisfies OrganizationMailDeliveryMetrics;
};
