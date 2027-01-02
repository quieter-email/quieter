import {
  SESv2Client,
  SESv2ServiceException,
  SendEmailCommand,
} from "@aws-sdk/client-sesv2";
import { ORPCError } from "@orpc/server";
import { reserveOrganizationMailSend } from "@quieter/billing/mail-send-reservation";
import {
  estimateOutboundOrganizationMailUsage,
  recordOrganizationMailUsage,
  recordSelfHostMailSpend,
} from "@quieter/billing/organization-mail-usage";
import { lockTeamBill } from "@quieter/billing/plan-capacity";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  consumeRateLimit,
  isRateLimitUsedUp,
} from "@quieter/database/rate-limit";
import { retryIdempotentDatabaseQuery } from "@quieter/database/retry";
import {
  managedMailMessage,
  mailObjectCleanup,
  organizationMailSendIdempotency,
} from "@quieter/database/schema";
import type { MailSendSnapshot } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { assertRawMailSender } from "@quieter/mail/raw-message";
import { getFollowUpReminderTitle } from "@quieter/mail/reminders";
import type { SendMessageResult } from "@quieter/mail/send";
import { isMailRegionAllowed } from "@quieter/mail/staging-recipients";
import { and, asc, eq, inArray, lt, sql } from "drizzle-orm";

import { captureManagedMessageMemory } from "./ai-memory-capture";
import { resolveLocalMailTransport } from "./local-managed-mail";
import { reportMailFailure } from "./mail-failure";
import { publishMailboxChange } from "./mailbox-changes";
import { appendManagedMailboxContentChange } from "./managed-mail/changes";
import { recordOutboundManagedMessageForSender } from "./managed-mail/messages/outbound";
import {
  deleteRawMailObject,
  readRawMailObject,
} from "./managed-mail/messages/raw-object";
import type { RawMailObjectReference } from "./managed-mail/messages/raw-object";
import { storeRawMailObject } from "./managed-mail/messages/raw-object-lifecycle";
import { recordOrganizationApiMailMessage } from "./organization-api-mail";
import {
  assertOrganizationMailRecipientsNotSuppressed,
  recordOrganizationMailFeedback,
} from "./organization-mail-delivery";
import {
  checkAgentRecipientBudget,
  assertOrganizationOwnsVerifiedSenderDomain,
  OrganizationMailSendError,
} from "./organization-mail-policy";
import { materializeSentReminder } from "./reminders/sent";

type MailSend = typeof organizationMailSendIdempotency.$inferSelect;
const UNCERTAIN_DELIVERY_MESSAGE =
  "The delivery result is still being confirmed. Check Sent before sending again.";
let sesClient: SESv2Client | undefined;

const completeMailSend = async (operation: MailSend) => {
  const { snapshot, response } = operation;
  if (
    operation.status !== "accepted" ||
    snapshot === null ||
    response?.messageId === undefined ||
    response.messageId === null
  ) {
    return;
  }
  if (
    operation.rawObjectBucket === null ||
    operation.rawObjectKey === null ||
    operation.rawObjectProvider === null ||
    operation.messageHeaderId === null
  ) {
    throw new Error("Accepted mail send is missing its stored message.");
  }
  const rawObject = {
    bucket: operation.rawObjectBucket,
    key: operation.rawObjectKey,
    provider: operation.rawObjectProvider,
  };
  const storedAccount = snapshot.billingAccount;
  const projection = {
    ...snapshot,
    id: operation.id,
    messageHeaderId: operation.messageHeaderId,
    organizationId: operation.organizationId,
    providerMessageId: response.messageId,
    rawObject,
    requireApiSentMessageInclusion: snapshot.kind === "api",
    sentAt: new Date(snapshot.sentAt),
  };
  const results = await Promise.allSettled([
    recordOutboundManagedMessageForSender(projection),
    ...(snapshot.kind === "api"
      ? [recordOrganizationApiMailMessage(projection)]
      : []),
    recordOrganizationMailUsage({
      ...estimateOutboundOrganizationMailUsage({
        attachmentSizeBytes: snapshot.attachments.reduce(
          (sum, attachment) => sum + attachment.size,
          0
        ),
        bcc: snapshot.bcc,
        cc: snapshot.cc,
        messageSizeBytes: snapshot.rawSizeBytes,
        to: snapshot.to,
      }),
      billingAccount:
        storedAccount === undefined || storedAccount === null
          ? storedAccount
          : {
              ...storedAccount,
              billingOwnerUserId:
                storedAccount.billingOwnerUserId ??
                operation.billingUserId ??
                undefined,
              currentPeriodEnd: new Date(storedAccount.currentPeriodEnd),
              currentPeriodStart: new Date(storedAccount.currentPeriodStart),
            },
      occurredAt: operation.createdAt,
      organizationId: operation.organizationId,
      providerMessageId: response.messageId,
    }),
  ]);
  const failed = results.find((result) => result.status === "rejected");
  if (failed) {
    throw failed.reason;
  }
  if (
    snapshot.kind === "mailbox" &&
    snapshot.mailboxId &&
    snapshot.actorUserId
  ) {
    if (snapshot.followUpReminder) {
      await materializeSentReminder({
        intent: {
          ...snapshot.followUpReminder,
          title:
            snapshot.followUpReminder.titleMode === "subject"
              ? getFollowUpReminderTitle(snapshot.subject)
              : snapshot.followUpReminder.title,
        },
        mailboxId: snapshot.mailboxId,
        messageId: operation.id,
        threadId: snapshot.threadId ?? operation.id,
        userId: snapshot.actorUserId,
      });
    }
    await captureManagedMessageMemory({
      actorUserId: snapshot.actorUserId,
      failureMode: "retry",
      mailboxId: snapshot.mailboxId,
      messageId: operation.id,
      source: "sent",
    });
  }
  const committed = await db.transaction(async (tx) => {
    let draftChange = null;
    if (
      snapshot.mailboxId !== undefined &&
      snapshot.draftId !== undefined &&
      snapshot.draftUpdatedAt !== undefined
    ) {
      const removed = await tx
        .delete(managedMailMessage)
        .where(
          and(
            eq(managedMailMessage.id, snapshot.draftId),
            eq(managedMailMessage.mailboxId, snapshot.mailboxId),
            eq(managedMailMessage.mailboxState, "draft"),
            eq(managedMailMessage.updatedAt, new Date(snapshot.draftUpdatedAt))
          )
        )
        .returning({
          id: managedMailMessage.id,
          threadId: managedMailMessage.threadId,
        });
      if (removed.length > 0) {
        draftChange = await appendManagedMailboxContentChange(tx, {
          changes: removed.map(({ id, threadId }) => ({
            kind: "message.deleted",
            messageId: id,
            threadId,
          })),
          mailboxId: snapshot.mailboxId,
        });
      }
    }
    await tx
      .update(organizationMailSendIdempotency)
      .set({ status: "completed", updatedAt: new Date() })
      .where(
        and(
          eq(organizationMailSendIdempotency.id, operation.id),
          eq(organizationMailSendIdempotency.status, "accepted")
        )
      );
    return draftChange;
  });
  await publishMailboxChange(committed);
};

const findMailSend = async (input: {
  idempotencyKey: string;
  organizationId: string;
}) => {
  const rows = await db
    .select()
    .from(organizationMailSendIdempotency)
    .where(
      and(
        eq(
          organizationMailSendIdempotency.organizationId,
          input.organizationId
        ),
        eq(organizationMailSendIdempotency.idempotencyKey, input.idempotencyKey)
      )
    )
    .limit(1);
  return rows.at(0);
};

const finishMailSend = async (
  operation: MailSend,
  acceptedThisRequest: boolean
) => {
  if (
    (operation.status !== "accepted" && operation.status !== "completed") ||
    operation.response === null
  ) {
    throw new ORPCError("CONFLICT", {
      data: { deliveryUncertain: true },
      message: UNCERTAIN_DELIVERY_MESSAGE,
    });
  }
  try {
    await completeMailSend(operation);
  } catch (error) {
    reportMailFailure(error, "mail:complete-send");
  }
  return {
    ...operation.response,
    id: operation.id,
    idempotent: !acceptedThisRequest,
    threadId: operation.snapshot?.threadId ?? operation.id,
  };
};

export const replayAgentMailSend = async (input: {
  credentialId: string;
  idempotencyKey: string;
  mailboxId: string;
  organizationId: string;
  requestHash: string;
}) => {
  const operation = await findMailSend(input);
  if (!operation) {
    return null;
  }
  if (
    operation.requestHash !== input.requestHash ||
    operation.snapshot?.kind !== "mailbox" ||
    operation.snapshot.agentCredentialId !== input.credentialId ||
    operation.snapshot.mailboxId !== input.mailboxId
  ) {
    throw new ORPCError("CONFLICT", {
      data: { idempotencyConflict: true },
      message: "Idempotency key was already used with a different message.",
    });
  }
  if (operation.status === "prepared" || operation.status === "rejected") {
    return null;
  }
  const { id, idempotent, messageId, threadId } = await finishMailSend(
    operation,
    false
  );
  return { id, idempotent, messageId, threadId };
};

type PreparedMailInput = {
  agentSecretVersion?: string;
  authorizeSender?: (
    address: string,
    transaction: DatabaseTransaction
  ) => Promise<void>;
  id: string;
  idempotencyKey: string;
  messageHeaderId: string;
  /** Called before the message may reach the provider. Earlier failures are safe to retry. */
  onSubmission?: () => void;
  organizationId: string;
  raw: string;
  requestHash: string;
  snapshot: MailSendSnapshot;
};

/** Deletes a stored message that no send refers to. A failure is cleaned up later. */
const discardRawObject = async (object: RawMailObjectReference) => {
  try {
    const [reference] = await db
      .select({ id: organizationMailSendIdempotency.id })
      .from(organizationMailSendIdempotency)
      .where(
        and(
          eq(
            organizationMailSendIdempotency.rawObjectProvider,
            object.provider
          ),
          eq(organizationMailSendIdempotency.rawObjectBucket, object.bucket),
          eq(organizationMailSendIdempotency.rawObjectKey, object.key)
        )
      )
      .limit(1);
    if (reference === undefined) {
      await deleteRawMailObject(object);
      await db
        .delete(mailObjectCleanup)
        .where(
          and(
            eq(mailObjectCleanup.provider, object.provider),
            eq(mailObjectCleanup.bucket, object.bucket),
            eq(mailObjectCleanup.key, object.key)
          )
        );
    }
  } catch (error) {
    reportMailFailure(error, "mail:discard-unreserved");
  }
};

/** A refused send never goes out, and a retry stores its message again. */
const RELEASED_RAW_OBJECT = {
  rawObjectBucket: null,
  rawObjectKey: null,
  rawObjectProvider: null,
  // The row stays for a week to recognize retries, which bring their own text.
  snapshot: sql<MailSendSnapshot>`(${organizationMailSendIdempotency.snapshot} - 'bodyHtml') || '{"bodyText":""}'::jsonb`,
};
/** Fences an update against another attempt that stored the message again. */
const hasRawObject = (send: Pick<MailSend, "rawObjectKey">) =>
  sql`${organizationMailSendIdempotency.rawObjectKey} is not distinct from ${send.rawObjectKey}`;
const discardRejectedObject = async (
  send: typeof organizationMailSendIdempotency.$inferSelect
) => {
  const { rawObjectBucket: bucket, rawObjectKey: key } = send;
  if (bucket !== null && key !== null && send.rawObjectProvider !== null) {
    await discardRawObject({ bucket, key, provider: send.rawObjectProvider });
  }
};

/** What the mail provider accepts. */
const MAX_RECIPIENTS = 50;

/** A refused send still stores its message for a moment, which is not billed. */
const MAX_REFUSED_SENDS = 100;
const refusedSendKey = (organizationId: string) =>
  `mail-send:refused:${organizationId}`;

const countRefusedSend = async (organizationId: string) => {
  try {
    await consumeRateLimit({
      key: refusedSendKey(organizationId),
      limit: MAX_REFUSED_SENDS,
      windowMs: 600_000,
    });
  } catch (error) {
    reportMailFailure(error, "mail:count-refused");
  }
};

const submitPreparedMail = async (
  input: PreparedMailInput
): Promise<SendMessageResult & { id: string; threadId: string }> => {
  let operation = await findMailSend(input);
  const retryContentChanged =
    (operation?.status === "rejected" || operation?.status === "prepared") &&
    operation.requestHash !== input.requestHash &&
    operation.snapshot?.kind === "mailbox" &&
    input.snapshot.kind === "mailbox" &&
    operation.snapshot.agentCredentialId === undefined &&
    input.snapshot.agentCredentialId === undefined;
  if (
    operation !== undefined &&
    ((operation.snapshot !== null &&
      operation.snapshot.kind !== input.snapshot.kind) ||
      (operation.requestHash !== input.requestHash && !retryContentChanged))
  ) {
    throw new ORPCError("CONFLICT", {
      data: { deliveryUncertain: true, idempotencyConflict: true },
      message: "Idempotency key was already used with a different message.",
    });
  }
  let acceptedThisRequest = false;
  const localTransport =
    operation?.status === "accepted" || operation?.status === "completed"
      ? false
      : resolveLocalMailTransport(input.snapshot);
  if (
    operation === undefined ||
    operation.status === "rejected" ||
    operation.status === "prepared"
  ) {
    const senderDomain = await assertOrganizationOwnsVerifiedSenderDomain({
      actorUserId: input.snapshot.actorUserId,
      agentCredentialId: input.snapshot.agentCredentialId,
      agentSecretVersion: input.agentSecretVersion,
      mailboxId: input.snapshot.mailboxId,
      organizationId: input.organizationId,
      sender: input.snapshot.sender,
    });
    const recipients = [
      ...input.snapshot.to,
      ...input.snapshot.cc,
      ...input.snapshot.bcc,
    ];
    if (recipients.length > MAX_RECIPIENTS) {
      throw new ORPCError("BAD_REQUEST", {
        message: `A message can have up to ${MAX_RECIPIENTS} recipients.`,
      });
    }
    // Reject exhausted mailboxes before storing MIME. The billing lock below decides concurrent sends.
    if (input.snapshot.kind === "mailbox") {
      await checkAgentRecipientBudget({
        agentCredentialId: input.snapshot.agentCredentialId,
        organizationId: input.organizationId,
        recipientCount: recipients.length,
        senderDomain,
      });
    }
    await assertOrganizationMailRecipientsNotSuppressed({
      organizationId: input.organizationId,
      recipients,
    });
    const reusedRawObject =
      !retryContentChanged &&
      operation !== undefined &&
      operation.rawObjectBucket !== null &&
      operation.rawObjectKey !== null &&
      operation.rawObjectProvider !== null
        ? {
            bucket: operation.rawObjectBucket,
            key: operation.rawObjectKey,
            provider: operation.rawObjectProvider,
          }
        : null;
    if (
      reusedRawObject === null &&
      (await isRateLimitUsedUp(
        refusedSendKey(input.organizationId),
        MAX_REFUSED_SENDS
      ))
    ) {
      throw new ORPCError("TOO_MANY_REQUESTS", {
        message:
          "Many sends were refused because of the plan or balance. Try again in a few minutes.",
      });
    }
    const rawObject =
      reusedRawObject ??
      (await storeRawMailObject(new TextEncoder().encode(input.raw)));
    let ownsRawObject = reusedRawObject === null;
    try {
      if (retryContentChanged && operation !== undefined) {
        const [reset] = await db
          .update(organizationMailSendIdempotency)
          .set({
            messageHeaderId: input.messageHeaderId,
            rawObjectBucket: rawObject.bucket,
            rawObjectKey: rawObject.key,
            rawObjectProvider: rawObject.provider,
            requestHash: input.requestHash,
            snapshot: input.snapshot,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(organizationMailSendIdempotency.id, operation.id),
              eq(organizationMailSendIdempotency.status, operation.status),
              eq(
                organizationMailSendIdempotency.requestHash,
                operation.requestHash
              ),
              hasRawObject(operation)
            )
          )
          .returning();
        if (reset === undefined) {
          throw new ORPCError("CONFLICT", {
            data: { deliveryUncertain: true },
            message: UNCERTAIN_DELIVERY_MESSAGE,
          });
        }
        ownsRawObject = false;
      }
      operation = await reserveOrganizationMailSend({
        ...input,
        isReusedObject: !ownsRawObject,
        rawObject,
      });
      ownsRawObject = false;
    } catch (error) {
      if (error instanceof ORPCError && error.code === "FORBIDDEN") {
        await countRefusedSend(input.organizationId);
      }
      if (ownsRawObject) {
        await discardRawObject(rawObject);
      }
      throw error;
    }
  }
  if (operation.status !== "prepared") {
    input.onSubmission?.();
  }
  if (operation.idempotencyKey !== input.idempotencyKey) {
    throw new ORPCError("CONFLICT", {
      data: { draftConflict: true },
      message:
        "This draft is being sent from another editor. Check Sent before recovering your changes as a new draft.",
    });
  }
  if (
    operation.requestHash !== input.requestHash ||
    (operation.snapshot !== null &&
      operation.snapshot.kind !== input.snapshot.kind)
  ) {
    throw new ORPCError("CONFLICT", {
      data: { deliveryUncertain: true, idempotencyConflict: true },
      message: "Idempotency key was already used with a different message.",
    });
  }
  if (operation.status === "prepared") {
    if (!localTransport && sesClient === undefined) {
      const region = serverEnv.AWS_REGION ?? serverEnv.AWS_DEFAULT_REGION;
      if (
        region === undefined ||
        region === "" ||
        !isMailRegionAllowed(region)
      ) {
        throw new Error("Mail sending is not configured.");
      }
      sesClient = new SESv2Client({ maxAttempts: 1, region });
    }
    const raw = await readRawMailObject({
      ...operation,
      s3Bucket: null,
      s3Key: null,
    });
    const fromAddress = await assertRawMailSender(
      raw,
      operation.snapshot?.sender ?? ""
    );
    const prepared = operation;
    const claimed = await db.transaction(async (transaction) => {
      await lockTeamBill(transaction, input.organizationId);
      let agentRecipientCount: number | null = null;
      try {
        await input.authorizeSender?.(fromAddress, transaction);
        if (prepared.snapshot !== null) {
          const { snapshot } = prepared;
          const senderDomain = await assertOrganizationOwnsVerifiedSenderDomain(
            {
              actorUserId: input.snapshot.actorUserId,
              agentCredentialId: snapshot.agentCredentialId,
              agentSecretVersion: input.agentSecretVersion,
              mailboxId: snapshot.mailboxId,
              organizationId: input.organizationId,
              sender: fromAddress,
            },
            transaction
          );
          const recipients = [...snapshot.to, ...snapshot.cc, ...snapshot.bcc];
          agentRecipientCount = await checkAgentRecipientBudget(
            {
              agentCredentialId: snapshot.agentCredentialId,
              organizationId: input.organizationId,
              recipientCount: recipients.length,
              senderDomain,
            },
            transaction
          );
          await assertOrganizationMailRecipientsNotSuppressed(
            {
              organizationId: input.organizationId,
              recipients,
            },
            transaction
          );
          if (!localTransport && serverEnv.QUIETER_SELF_HOSTED === true) {
            await recordSelfHostMailSpend(
              transaction,
              estimateOutboundOrganizationMailUsage({
                attachmentSizeBytes: 0,
                bcc: snapshot.bcc,
                cc: snapshot.cc,
                messageSizeBytes: raw.byteLength,
                to: snapshot.to,
              }),
              new Date()
            );
          }
        }
      } catch (error) {
        if (
          !(error instanceof OrganizationMailSendError) &&
          !(
            error instanceof ORPCError &&
            (error.code === "BAD_REQUEST" ||
              error.code === "FORBIDDEN" ||
              error.code === "NOT_FOUND")
          )
        ) {
          throw error;
        }
        const [rejected] = await transaction
          .update(organizationMailSendIdempotency)
          .set({
            ...RELEASED_RAW_OBJECT,
            status: "rejected",
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(organizationMailSendIdempotency.id, prepared.id),
              eq(
                organizationMailSendIdempotency.requestHash,
                input.requestHash
              ),
              eq(organizationMailSendIdempotency.status, "prepared"),
              hasRawObject(prepared)
            )
          )
          .returning({ id: organizationMailSendIdempotency.id });
        return rejected === undefined ? undefined : error;
      }
      input.onSubmission?.();
      const [authorized] = await transaction
        .update(organizationMailSendIdempotency)
        .set({
          attemptedAt: new Date(),
          snapshot:
            prepared.snapshot?.kind === "mailbox" &&
            input.snapshot.kind === "mailbox"
              ? {
                  ...prepared.snapshot,
                  actorUserId: input.snapshot.actorUserId,
                  agentRecipientCount: agentRecipientCount ?? undefined,
                }
              : prepared.snapshot,
          status: "submitting",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(organizationMailSendIdempotency.id, prepared.id),
            eq(organizationMailSendIdempotency.requestHash, input.requestHash),
            eq(organizationMailSendIdempotency.status, "prepared"),
            hasRawObject(prepared)
          )
        )
        .returning();
      if (authorized === undefined) {
        // Roll back the spend reservation if a different attempt won.
        throw new ORPCError("CONFLICT", {
          data: { deliveryUncertain: true },
          message: UNCERTAIN_DELIVERY_MESSAGE,
        });
      }
      return authorized;
    });
    if (
      claimed instanceof OrganizationMailSendError ||
      claimed instanceof ORPCError
    ) {
      if (claimed instanceof ORPCError && claimed.code === "FORBIDDEN") {
        await countRefusedSend(input.organizationId);
      }
      await discardRejectedObject(operation);
      throw claimed;
    }
    if (claimed === undefined || claimed.snapshot === null) {
      throw new ORPCError("CONFLICT", {
        data: { deliveryUncertain: true },
        message: UNCERTAIN_DELIVERY_MESSAGE,
      });
    }
    const { snapshot } = claimed;
    let messageId: string | undefined;
    try {
      if (localTransport) {
        messageId = `fixture-${claimed.id}`;
      } else {
        const response = await sesClient?.send(
          new SendEmailCommand({
            ConfigurationSetName: serverEnv.SES_CONFIGURATION_SET_NAME,
            Content: { Raw: { Data: raw } },
            Destination: {
              BccAddresses: snapshot.bcc,
              CcAddresses: snapshot.cc,
              ToAddresses: snapshot.to,
            },
            EmailTags: [
              ...snapshot.tags
                .filter((tag) => tag.name !== "quieter_send_id")
                .map((tag) => ({ Name: tag.name, Value: tag.value })),
              { Name: "quieter_send_id", Value: claimed.id },
            ],
            FromEmailAddress: fromAddress,
            ReplyToAddresses: snapshot.replyTo,
          }),
          { abortSignal: AbortSignal.timeout(60_000) }
        );
        messageId = response?.MessageId;
      }
    } catch (error) {
      const status =
        error instanceof SESv2ServiceException
          ? error.$metadata.httpStatusCode
          : undefined;
      const rejected =
        status !== undefined && status >= 400 && status < 500 && status !== 408;
      const failure = new ORPCError(rejected ? "BAD_GATEWAY" : "CONFLICT", {
        data: rejected ? { sendRejected: true } : { deliveryUncertain: true },
        message: rejected
          ? "The message could not be sent. Try again."
          : UNCERTAIN_DELIVERY_MESSAGE,
      });
      reportMailFailure(
        failure,
        rejected ? "mail:ses-rejected" : "mail:ses-unknown",
        status
      );
      await db
        .update(organizationMailSendIdempotency)
        .set({
          ...(rejected ? RELEASED_RAW_OBJECT : {}),
          failureMessage: rejected
            ? "The message could not be sent. Try again."
            : UNCERTAIN_DELIVERY_MESSAGE,
          status: rejected ? "rejected" : "unknown",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(organizationMailSendIdempotency.id, claimed.id),
            eq(organizationMailSendIdempotency.status, "submitting")
          )
        );
      if (rejected) {
        await discardRejectedObject(claimed);
      }
      throw failure;
    }
    if (messageId === undefined || messageId === "") {
      await db
        .update(organizationMailSendIdempotency)
        .set({ status: "unknown", updatedAt: new Date() })
        .where(
          and(
            eq(organizationMailSendIdempotency.id, claimed.id),
            eq(organizationMailSendIdempotency.status, "submitting")
          )
        );
      throw new ORPCError("CONFLICT", {
        data: { deliveryUncertain: true },
        message: UNCERTAIN_DELIVERY_MESSAGE,
      });
    }
    const [accepted] = await db
      .update(organizationMailSendIdempotency)
      .set({
        response: { messageId, sent: true },
        status: "accepted",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(organizationMailSendIdempotency.id, claimed.id),
          inArray(organizationMailSendIdempotency.status, [
            "submitting",
            "unknown",
            "accepted",
          ])
        )
      )
      .returning()
      .catch(() => {
        const failure = new ORPCError("CONFLICT", {
          data: { deliveryUncertain: true },
          message: UNCERTAIN_DELIVERY_MESSAGE,
        });
        reportMailFailure(failure, "mail:persist-acceptance");
        throw failure;
      });
    const [current] =
      accepted === undefined
        ? await db
            .select()
            .from(organizationMailSendIdempotency)
            .where(eq(organizationMailSendIdempotency.id, claimed.id))
            .limit(1)
        : [accepted];
    if (current === undefined) {
      throw new ORPCError("CONFLICT", {
        data: { deliveryUncertain: true },
        message: UNCERTAIN_DELIVERY_MESSAGE,
      });
    }
    operation = current;
    acceptedThisRequest = true;
    if (localTransport) {
      await recordOrganizationMailFeedback({
        eventType: "delivered",
        occurredAt: new Date(),
        provider: "local-fixture",
        providerMessageId: messageId,
        recipients: [
          ...new Set([...snapshot.to, ...snapshot.cc, ...snapshot.bcc]),
        ].map((emailAddress) => ({ emailAddress })),
        sendOperationId: claimed.id,
        sender: fromAddress,
        sourceEventId: `${messageId}:delivered`,
      }).catch((error: unknown) => {
        reportMailFailure(error, "mail:local-feedback");
      });
    }
  }
  return await finishMailSend(operation, acceptedThisRequest);
};

export const sendPreparedMail = async (input: PreparedMailInput) => {
  try {
    return await submitPreparedMail(input);
  } catch (error) {
    reportMailFailure(error, "mail:send");
    throw error;
  }
};

export const recoverMailSends = async () => {
  const now = new Date();
  await retryIdempotentDatabaseQuery(
    async () =>
      await db
        .update(organizationMailSendIdempotency)
        .set({ status: "unknown", updatedAt: now })
        .where(
          and(
            eq(organizationMailSendIdempotency.status, "submitting"),
            lt(
              organizationMailSendIdempotency.updatedAt,
              new Date(now.getTime() - 2 * 60_000)
            )
          )
        )
  );
  const operations = await retryIdempotentDatabaseQuery(
    async () =>
      await db
        .select()
        .from(organizationMailSendIdempotency)
        .where(eq(organizationMailSendIdempotency.status, "accepted"))
        .orderBy(asc(organizationMailSendIdempotency.updatedAt))
        .limit(25)
  );
  const results = await Promise.allSettled(
    operations.map(async (operation) => {
      await retryIdempotentDatabaseQuery(
        async () =>
          await db
            .update(organizationMailSendIdempotency)
            .set({ updatedAt: now })
            .where(
              and(
                eq(organizationMailSendIdempotency.id, operation.id),
                eq(organizationMailSendIdempotency.status, "accepted")
              )
            )
      );
      await completeMailSend(operation);
    })
  );
  for (const result of results) {
    if (result.status === "rejected") {
      reportMailFailure(result.reason, "mail:recover-send");
    }
  }
  await retryIdempotentDatabaseQuery(
    async () =>
      await db
        .delete(organizationMailSendIdempotency)
        .where(
          and(
            inArray(organizationMailSendIdempotency.status, [
              "completed",
              "rejected",
              "prepared",
            ]),
            lt(
              organizationMailSendIdempotency.updatedAt,
              new Date(now.getTime() - 7 * 24 * 60 * 60_000)
            )
          )
        )
  );
};
