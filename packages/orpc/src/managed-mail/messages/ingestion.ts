import { createHash, randomUUID } from "node:crypto";

import { estimateInboundOrganizationMailUsage } from "@quieter/billing/organization-mail-usage";
import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import { activeMailDomainReceiptRoute } from "@quieter/database/mail-domain-state";
import {
  agentInbox,
  inboundMailPause,
  mailbox,
  mailDomain,
  managedMailAttachment,
  managedMailMessage,
  mailboxVerificationCode,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { AGENT_INBOX_DOMAIN } from "@quieter/mail/agent-inboxes";
import {
  analyzeMailMessage,
  createRenderedMailBodyText,
} from "@quieter/mail/capture";
import { getReplyReferenceIds } from "@quieter/mail/message-id";
import { parseRawMailMessage } from "@quieter/mail/raw-message";
import type { ParsedRawMailMessage } from "@quieter/mail/raw-message";
import { reportError } from "@quieter/observability";
import {
  and,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";

import { consumeRateLimit } from "../../abuse-protection";
import { activeInbox } from "../../agent-inboxes/access";
import { enqueueAgentWebhook } from "../../agent-inboxes/enqueue";
import { captureManagedMessageMemory } from "../../ai-memory-capture";
import { isTeamActive } from "../../gmail-live/team";
import { enqueueMailAgentMessage } from "../../mail-agent/inbox";
import { reportMailFailure } from "../../mail-failure";
import {
  ensureMailImportanceWork,
  processPendingMailImportance,
} from "../../mail-importance";
import { runReceiveStage } from "../../mail-receive";
import { enqueueMailWebhooks } from "../../mail-webhooks/enqueue";
import { getSenderRuleAction } from "../../mail/sender-rules";
import { publishMailboxChange } from "../../mailbox-changes";
import { currentAgentReservation } from "../../mailbox/agent-restrictions";
import { enqueueMcpNewMail } from "../../mcp-events/enqueue";
import { observeReminderMail } from "../../reminders/service";
import { handleSnoozeInbound } from "../../snooze/service";
import {
  processMailVerificationCode,
  reportPendingMailboxVerificationCodeUsage,
} from "../../verification-codes";
import {
  getManagedAutomationOwner,
  loadManagedAutomationMessage,
  processManagedMailAutomation,
} from "../automation";
import { appendManagedMailboxContentChange } from "../changes";
import { inheritManagedThreadLabels } from "../labels/repository";
import { applyManagedRulesToMessage } from "../rules/evaluator";
import {
  createManagedMessageSearchText,
  normalizeManagedSearchValue,
} from "../search/normalization";
import { MANAGED_ENVELOPE_TO_HEADER } from "./delivery-address";
import { findManagedReplyThread } from "./reply-thread";

type RawMailObjectProvider = "r2" | "s3";

export { retryPendingManagedAutoLabels } from "../automation";

const normalizeEmailAddress = (value: string) => value.trim().toLowerCase();

const deriveThreadId = (mailboxId: string, canonicalRef: string) =>
  createHash("sha256")
    .update(`${mailboxId}\0${canonicalRef}`)
    .digest("hex")
    .slice(0, 32);

const resolveManagedThreadId = async (
  database: DatabaseExecutor,
  mailboxId: string,
  referenceIds: string[],
  fallbackThreadId: string
) => {
  if (referenceIds.length === 0) {
    return fallbackThreadId;
  }

  return (
    (await findManagedReplyThread(database, {
      lockReferencedMessage: true,
      mailboxId,
      referenceIds,
    })) ?? deriveThreadId(mailboxId, referenceIds[0])
  );
};

const processManagedVerificationCode = async (input: {
  mailboxId: string;
  messageId: string;
}) =>
  await runReceiveStage({
    execute: async (identity) => {
      const owner = await getManagedAutomationOwner(identity.mailboxId);
      if (!owner) {
        return { reason: "no_owner", status: "skipped" };
      }
      const outcome = await processMailVerificationCode({
        loadMessage: async () =>
          await loadManagedAutomationMessage(
            identity.mailboxId,
            identity.messageId,
            "verification_code"
          ),
        mailboxId: identity.mailboxId,
        messageId: identity.messageId,
        organizationId: owner.organizationId,
        userId: owner.userId,
      });
      await reportPendingMailboxVerificationCodeUsage(
        identity.mailboxId,
        owner.userId
      );
      return outcome;
    },
    identity: input,
    stage: "verification_code",
  });

const runPostIngestionProcessing = async (input: {
  agentInboxId?: string;
  receivedAt: Date;
  mailboxId: string;
  messageId: string;
}) => {
  const [rules] = await Promise.allSettled([
    runReceiveStage({
      execute: async (identity) => {
        const result = await applyManagedRulesToMessage(identity);
        return result.error === null
          ? { ...result, status: "complete" }
          : { ...result, status: "needs_attention" };
      },
      identity: { mailboxId: input.mailboxId, messageId: input.messageId },
      stage: "managed_rules",
    }),
  ]);
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    if (rules.status === "rejected") {
      throw rules.reason;
    }
    return;
  }
  const [webhooks, verification, importance, automation] =
    await Promise.allSettled([
      input.agentInboxId === undefined &&
      rules.status === "fulfilled" &&
      rules.value.status === "complete"
        ? db.transaction(async (tx) => {
            await enqueueMailWebhooks(tx, input);
          })
        : undefined,
      processManagedVerificationCode(input),
      processPendingMailImportance({ limit: 1, mailboxId: input.mailboxId }),
      processManagedMailAutomation({
        mailboxId: input.mailboxId,
        messageId: input.messageId,
      }),
    ]);
  // Importance work is already stored with the message. Other stages can
  // reject before a worker has anything to retry.
  if (importance.status === "rejected") {
    reportMailFailure(importance.reason, "managed-ingestion-importance");
  }
  if (rules.status === "rejected" && input.agentInboxId !== undefined) {
    reportMailFailure(rules.reason, "managed-ingestion-rules");
  }
  const handoffs = {
    automation,
    rules: input.agentInboxId === undefined ? rules : undefined,
    verification,
    webhooks,
  };
  let retry: PromiseRejectedResult | undefined;
  for (const [stage, result] of Object.entries(handoffs)) {
    if (result?.status !== "rejected") {
      continue;
    }
    if (retry === undefined) {
      retry = result;
    } else {
      reportMailFailure(result.reason, `managed-ingestion-${stage}`);
    }
  }
  if (retry !== undefined) {
    throw retry.reason;
  }
};

export const retryPendingManagedVerificationCodes = async () => {
  const now = new Date();
  const pending = await db
    .select({
      mailboxId: mailboxVerificationCode.mailboxId,
      messageId: mailboxVerificationCode.messageId,
    })
    .from(mailboxVerificationCode)
    .innerJoin(mailbox, eq(mailbox.id, mailboxVerificationCode.mailboxId))
    .where(
      and(
        eq(mailbox.provider, "managed"),
        isNull(mailboxVerificationCode.processedAt),
        gt(
          mailboxVerificationCode.createdAt,
          new Date(now.getTime() - 2 * 60 * 60_000)
        ),
        or(
          isNull(mailboxVerificationCode.leaseUntil),
          lt(mailboxVerificationCode.leaseUntil, now)
        ),
        or(
          isNull(mailboxVerificationCode.nextAttemptAt),
          lte(mailboxVerificationCode.nextAttemptAt, now)
        )
      )
    )
    .orderBy(mailboxVerificationCode.createdAt)
    .limit(40);
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, pending.length) }, async () => {
      while (nextIndex < pending.length) {
        const message = pending[nextIndex];
        nextIndex += 1;
        if (message === undefined) {
          break;
        }
        await processManagedVerificationCode(message);
      }
    })
  );
  const usagePending = await db
    .selectDistinct({ mailboxId: mailboxVerificationCode.mailboxId })
    .from(mailboxVerificationCode)
    .innerJoin(mailbox, eq(mailbox.id, mailboxVerificationCode.mailboxId))
    .where(
      and(
        eq(mailbox.provider, "managed"),
        isNotNull(mailboxVerificationCode.processedAt),
        isNotNull(mailboxVerificationCode.costUsd),
        isNull(mailboxVerificationCode.usageReportedAt)
      )
    )
    .limit(40);
  for (const item of usagePending) {
    const owner = await getManagedAutomationOwner(item.mailboxId);
    if (owner) {
      await reportPendingMailboxVerificationCodeUsage(
        item.mailboxId,
        owner.userId
      );
    }
  }
  return pending.length;
};

const finishIngestion = async (input: {
  agentInboxId?: string;
  mailboxId: string;
  messageId: string;
  providerMessageId: string;
  receivedAt: Date;
  threadId: string;
}) => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    await runPostIngestionProcessing(input);
    return;
  }
  const [snooze, reminders] = await Promise.allSettled([
    handleSnoozeInbound(input),
    observeReminderMail(input),
  ]);
  if (snooze.status === "rejected") {
    reportMailFailure(snooze.reason, "managed-ingestion-snooze");
  }
  if (reminders.status === "rejected") {
    reportMailFailure(reminders.reason, "managed-ingestion-reminders");
  }
  const [enqueue, processing] = await Promise.allSettled([
    runReceiveStage({
      execute: async (identity) =>
        await enqueueMailAgentMessage({
          mailboxId: identity.mailboxId,
          messageId: identity.messageId,
          receivedAt: input.receivedAt,
          threadId: input.threadId,
        }),
      identity: { mailboxId: input.mailboxId, messageId: input.messageId },
      stage: "personal_actions",
    }),
    runPostIngestionProcessing(input),
  ]);
  if (enqueue.status === "rejected") {
    if (processing.status === "rejected") {
      reportMailFailure(processing.reason, "managed-ingestion-processing");
    }
    throw enqueue.reason;
  }
  try {
    await captureManagedMessageMemory({
      mailboxId: input.mailboxId,
      messageId: input.messageId,
      source: "received",
    });
  } catch (error) {
    reportMailFailure(error, "managed-ingestion-memory");
  }
  if (processing.status === "rejected") {
    throw processing.reason;
  }
};

const eligibleAgentRecipient = (acceptedAt?: Date) => {
  if (acceptedAt === undefined) {
    return activeInbox;
  }
  return and(
    lte(agentInbox.createdAt, acceptedAt),
    or(isNull(agentInbox.expiresAt), gt(agentInbox.expiresAt, acceptedAt)),
    or(isNull(agentInbox.retiredAt), gt(agentInbox.retiredAt, acceptedAt))
  );
};

const ingestManagedMessageForMailbox = async (input: {
  acceptedAt?: Date;
  dmarcPassed: boolean;
  agentInboxId?: string;
  parsed: ParsedRawMailMessage;
  referenceIds: string[];
  providerMessageId: string;
  rawObjectBucket: string;
  rawObjectKey: string;
  rawObjectProvider: RawMailObjectProvider;
  rawSizeBytes: number;
  receivedAt: Date;
  recipients: string[];
  s3Bucket?: string;
  s3Key?: string;
  targetMailboxId: string;
}) => {
  const [target] = await db
    .select({ organizationId: mailbox.organizationId })
    .from(mailbox)
    .where(eq(mailbox.id, input.targetMailboxId));
  if (target === undefined) {
    return null;
  }
  const teamActive = await isTeamActive(target.organizationId);
  const id = randomUUID();
  const sentAt = input.parsed.date ?? input.receivedAt;
  const canonicalRef = input.parsed.messageHeaderId ?? id;
  const renderedBodyText = input.parsed.bodyHtml
    ? createRenderedMailBodyText(input.parsed.bodyHtml)
    : "";
  const result = await db.transaction(async (tx) => {
    if (input.agentInboxId !== undefined) {
      const [active] = await tx
        .select({ id: agentInbox.id })
        .from(agentInbox)
        .where(
          and(
            eq(agentInbox.id, input.agentInboxId),
            eq(agentInbox.mailboxId, input.targetMailboxId),
            eligibleAgentRecipient(input.acceptedAt)
          )
        )
        .for("share");
      if (active === undefined) {
        return null;
      }
    }
    const senderAction = await getSenderRuleAction(tx, {
      headers: input.parsed.headers,
      mailboxId: input.targetMailboxId,
      ownerUserId: null,
      receivedAt: input.receivedAt,
    });
    const threadId = await resolveManagedThreadId(
      tx,
      input.targetMailboxId,
      input.referenceIds,
      deriveThreadId(input.targetMailboxId, canonicalRef)
    );
    const [message] = await tx
      .insert(managedMailMessage)
      .values({
        analysis: analyzeMailMessage(input.parsed),
        bcc: input.parsed.bcc ?? null,
        bccNormalized: normalizeManagedSearchValue(input.parsed.bcc),
        bodyHtml: input.parsed.bodyHtml ?? null,
        bodyText: input.parsed.bodyText ?? null,
        cc: input.parsed.cc ?? null,
        ccNormalized: normalizeManagedSearchValue(input.parsed.cc),
        createdAt: input.receivedAt,
        direction: "inbound",
        from: input.parsed.from,
        fromNormalized: normalizeManagedSearchValue(input.parsed.from),
        headers: [
          ...input.parsed.headers.map((header) =>
            input.dmarcPassed && header.name.toLowerCase() === "from"
              ? { ...header, dmarcPassed: true as const }
              : header
          ),
          ...input.recipients.map((value) => ({
            name: MANAGED_ENVELOPE_TO_HEADER,
            source: "envelope" as const,
            value,
          })),
        ],
        id,
        inReplyTo: input.parsed.inReplyTo ?? null,
        isRead: false,
        mailboxId: input.targetMailboxId,
        mailboxState: senderAction ?? "active",
        messageHeaderId: input.parsed.messageHeaderId ?? null,
        providerMessageId: input.providerMessageId,
        rawObjectBucket: input.rawObjectBucket,
        rawObjectKey: input.rawObjectKey,
        rawObjectProvider: input.rawObjectProvider,
        rawSizeBytes: input.rawSizeBytes,
        references: input.parsed.references ?? null,
        renderedBodyText,
        replyTo: input.parsed.replyTo ?? null,
        s3Bucket:
          input.rawObjectProvider === "s3"
            ? input.rawObjectBucket
            : (input.s3Bucket ?? null),
        s3Key:
          input.rawObjectProvider === "s3"
            ? input.rawObjectKey
            : (input.s3Key ?? null),
        searchText: createManagedMessageSearchText({
          ...input.parsed,
          renderedBodyText,
        }),
        senderRuleAppliedAt: senderAction === null ? null : new Date(),
        sentAt,
        snippet: input.parsed.snippet ?? null,
        subject: input.parsed.subject ?? null,
        threadId,
        to: input.parsed.to ?? input.recipients.join(", "),
        toNormalized: normalizeManagedSearchValue(
          input.parsed.to ?? input.recipients.join(", ")
        ),
        updatedAt: new Date(),
      })
      .onConflictDoNothing({
        target: [
          managedMailMessage.mailboxId,
          managedMailMessage.providerMessageId,
        ],
      })
      .returning({
        id: managedMailMessage.id,
        mailboxId: managedMailMessage.mailboxId,
        senderRuleAppliedAt: managedMailMessage.senderRuleAppliedAt,
        threadId: managedMailMessage.threadId,
      });

    if (message !== undefined && input.parsed.attachments.length > 0) {
      await tx.insert(managedMailAttachment).values(
        input.parsed.attachments.map((attachment, partIndex) => ({
          contentId: attachment.contentId ?? null,
          createdAt: new Date(),
          fileName: attachment.fileName,
          id: randomUUID(),
          inline: attachment.inline,
          mailboxId: message.mailboxId,
          messageId: message.id,
          mimeType: attachment.mimeType,
          normalizedFileName: normalizeManagedSearchValue(attachment.fileName),
          partIndex,
          size: attachment.size,
        }))
      );
    }

    if (message !== undefined) {
      if (teamActive && message.senderRuleAppliedAt === null) {
        if (serverEnv.QUIETER_SELF_HOSTED !== true) {
          if (input.agentInboxId !== undefined) {
            await enqueueAgentWebhook(tx, {
              mailboxId: message.mailboxId,
              messageId: message.id,
            });
          }
          await enqueueMcpNewMail(tx, {
            mailboxId: message.mailboxId,
            messageId: message.id,
            receivedAt: input.receivedAt,
            threadId: message.threadId,
          });
        }
        await inheritManagedThreadLabels({
          createdAt: input.receivedAt,
          database: tx,
          mailboxId: message.mailboxId,
          messageId: message.id,
          threadId: message.threadId,
        });
        await ensureMailImportanceWork(tx, {
          mailboxId: message.mailboxId,
          message: {
            ...input.parsed,
            attachments: undefined,
            date: input.parsed.date?.toISOString(),
            id: message.id,
            threadId: message.threadId,
          },
          messageId: message.id,
          receivedAt: sentAt,
          threadId: message.threadId,
        });
      }
      const committed = await appendManagedMailboxContentChange(tx, {
        changes: [
          {
            kind: "message.added",
            messageId: message.id,
            threadId: message.threadId,
          },
        ],
        mailboxId: message.mailboxId,
      });
      return { committed, message };
    }

    const [existing] = await tx
      .select({
        bodyHtml: managedMailMessage.bodyHtml,
        bodyText: managedMailMessage.bodyText,
        from: managedMailMessage.from,
        headers: managedMailMessage.headers,
        id: managedMailMessage.id,
        subject: managedMailMessage.subject,
        threadId: managedMailMessage.threadId,
      })
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, input.targetMailboxId),
          eq(managedMailMessage.providerMessageId, input.providerMessageId),
          isNull(managedMailMessage.analysis)
        )
      )
      .for("update");
    if (existing !== undefined) {
      await tx
        .update(managedMailMessage)
        .set({ analysis: analyzeMailMessage(existing) })
        .where(
          and(
            eq(managedMailMessage.mailboxId, input.targetMailboxId),
            eq(managedMailMessage.id, existing.id)
          )
        );
      const committed = await appendManagedMailboxContentChange(tx, {
        changes: [{ kind: "capture.changed", threadId: existing.threadId }],
        mailboxId: input.targetMailboxId,
      });
      return { committed, message: undefined };
    }
    return null;
  });

  if (!teamActive && result !== null) {
    return input.targetMailboxId;
  }
  if (result?.message !== undefined) {
    const inserted = result.message;
    await Promise.all([
      publishMailboxChange(result.committed, "immediate"),
      inserted.senderRuleAppliedAt === null
        ? finishIngestion({
            agentInboxId: input.agentInboxId,
            mailboxId: inserted.mailboxId,
            messageId: inserted.id,
            providerMessageId: input.providerMessageId,
            receivedAt: input.receivedAt,
            threadId: inserted.threadId,
          })
        : undefined,
    ]);
    return inserted.mailboxId;
  }
  await publishMailboxChange(result?.committed);

  const [existing] = await db
    .select({
      createdAt: managedMailMessage.createdAt,
      id: managedMailMessage.id,
      senderRuleAppliedAt: managedMailMessage.senderRuleAppliedAt,
      threadId: managedMailMessage.threadId,
    })
    .from(managedMailMessage)
    .where(
      and(
        eq(managedMailMessage.mailboxId, input.targetMailboxId),
        eq(managedMailMessage.providerMessageId, input.providerMessageId)
      )
    )
    .limit(1);
  if (existing?.senderRuleAppliedAt === null && teamActive) {
    await finishIngestion({
      agentInboxId: input.agentInboxId,
      mailboxId: input.targetMailboxId,
      messageId: existing.id,
      providerMessageId: input.providerMessageId,
      receivedAt: existing.createdAt,
      threadId: existing.threadId,
    });
  }
  return existing === undefined ? null : input.targetMailboxId;
};

const isValidInboundRecipient = (recipient: string) => {
  const separatorIndex = recipient.indexOf("@");
  return (
    separatorIndex > 0 &&
    separatorIndex < recipient.length - 1 &&
    !recipient.slice(separatorIndex + 1).includes("@") &&
    !/\s/u.test(recipient)
  );
};

const resolveInboundManagedTargets = async (
  database: Pick<DatabaseExecutor, "select">,
  envelope: string[],
  acceptedAt?: Date
) => {
  const activeReceiptRoute = and(
    activeMailDomainReceiptRoute,
    acceptedAt === undefined
      ? undefined
      : and(
          lte(mailDomain.createdAt, acceptedAt),
          or(
            isNull(mailDomain.modeUpdatedAt),
            lte(mailDomain.modeUpdatedAt, acceptedAt)
          ),
          or(
            isNull(mailDomain.ownershipVerifiedAt),
            lte(mailDomain.ownershipVerifiedAt, acceptedAt)
          )
        )
  );
  const reservations = await database
    .select({
      domainId: agentInbox.domainId,
      emailAddress: agentInbox.emailAddress,
      id: agentInbox.id,
      mailboxId: mailbox.id,
      paused: sql<boolean>`exists (
        select 1 from ${inboundMailPause}
        where ${inboundMailPause.organizationId} = ${agentInbox.organizationId}
          and ${
            acceptedAt === undefined
              ? isNotNull(inboundMailPause.pausedAt)
              : lte(inboundMailPause.pausedAt, acceptedAt)
          }
      )`,
      routeId: mailDomain.id,
    })
    .from(agentInbox)
    .leftJoin(
      mailbox,
      and(
        eq(mailbox.id, agentInbox.mailboxId),
        eq(mailbox.organizationId, agentInbox.organizationId),
        eq(mailbox.emailAddress, agentInbox.emailAddress),
        eq(mailbox.provider, "managed"),
        eq(mailbox.status, "connected"),
        eligibleAgentRecipient(acceptedAt),
        acceptedAt === undefined
          ? undefined
          : lte(mailbox.createdAt, acceptedAt)
      )
    )
    .leftJoin(
      mailDomain,
      and(
        eq(mailDomain.id, agentInbox.domainId),
        eq(mailDomain.organizationId, agentInbox.organizationId),
        eq(
          mailDomain.domain,
          sql`split_part(${agentInbox.emailAddress}, '@', 2)`
        ),
        activeReceiptRoute
      )
    )
    .where(
      and(
        inArray(agentInbox.emailAddress, envelope),
        currentAgentReservation,
        // A later custom reservation must not suppress the original route check.
        acceptedAt === undefined
          ? undefined
          : or(
              isNull(agentInbox.domainId),
              lte(agentInbox.createdAt, acceptedAt)
            )
      )
    );
  const reserved = new Set(reservations.map((entry) => entry.emailAddress));
  const recipients = envelope.filter(
    (address) =>
      !reserved.has(address) && !address.endsWith(`@${AGENT_INBOX_DOMAIN}`)
  );
  const targets = new Map<
    string,
    { agentInboxId?: string; recipients: string[] }
  >();
  const stopped: string[] = [];
  let unresolved = false;
  for (const entry of reservations) {
    if (entry.mailboxId === null || entry.emailAddress === null) {
      continue;
    }
    const hosted = entry.emailAddress.endsWith(`@${AGENT_INBOX_DOMAIN}`);
    // Hosted addresses share one receiving route, so a paused team is skipped
    // here. Mail accepted before the pause still arrives.
    if (hosted && entry.paused) {
      stopped.push(entry.emailAddress);
      continue;
    }
    if (hosted ? entry.domainId !== null : entry.routeId === null) {
      unresolved = acceptedAt !== undefined;
      continue;
    }
    targets.set(entry.mailboxId, {
      agentInboxId: entry.id,
      recipients: [entry.emailAddress],
    });
  }
  if (recipients.length === 0) {
    return { stopped, targets, unresolved };
  }
  const exactTargets = await database
    .select({ emailAddress: mailbox.emailAddress, id: mailbox.id })
    .from(mailbox)
    .innerJoin(
      mailDomain,
      and(
        eq(mailDomain.organizationId, mailbox.organizationId),
        activeReceiptRoute,
        eq(
          sql<string>`lower(split_part(${mailbox.emailAddress}, '@', 2))`,
          mailDomain.domain
        )
      )
    )
    .where(
      and(
        eq(mailbox.provider, "managed"),
        sql`split_part(${mailbox.emailAddress}, '@', 1) <> '*'`,
        inArray(mailbox.emailAddress, recipients),
        acceptedAt === undefined
          ? undefined
          : lte(mailbox.createdAt, acceptedAt)
      )
    );

  for (const target of exactTargets) {
    targets.set(target.id, { recipients: [target.emailAddress] });
  }
  const exactlyMatchedRecipients = new Set(
    exactTargets.map((target) => normalizeEmailAddress(target.emailAddress))
  );
  const catchAllDomains = [
    ...new Set(
      recipients
        .filter(
          (recipient) =>
            !exactlyMatchedRecipients.has(recipient) &&
            isValidInboundRecipient(recipient)
        )
        .map((recipient) => recipient.split("@")[1])
    ),
  ];
  if (catchAllDomains.length === 0) {
    return { stopped, targets, unresolved };
  }

  const catchAllTargets = await database
    .select({ domain: mailDomain.domain, id: mailbox.id })
    .from(mailDomain)
    .innerJoin(mailbox, eq(mailbox.id, mailDomain.catchAllMailboxId))
    .where(
      and(
        activeReceiptRoute,
        eq(mailbox.provider, "managed"),
        eq(mailbox.organizationId, mailDomain.organizationId),
        inArray(mailDomain.domain, catchAllDomains),
        acceptedAt === undefined
          ? undefined
          : and(
              lte(mailbox.createdAt, acceptedAt),
              or(
                isNull(mailDomain.inboundRouteChangedAt),
                lte(mailDomain.inboundRouteChangedAt, acceptedAt)
              )
            )
      )
    );
  const catchAllMailboxIdByDomain = new Map(
    catchAllTargets.map((target) => [target.domain, target.id])
  );
  for (const recipient of recipients) {
    if (
      exactlyMatchedRecipients.has(recipient) ||
      !isValidInboundRecipient(recipient)
    ) {
      continue;
    }
    const catchAllMailboxId = catchAllMailboxIdByDomain.get(
      recipient.split("@")[1] ?? ""
    );
    if (catchAllMailboxId !== undefined) {
      const target = targets.get(catchAllMailboxId) ?? { recipients: [] };
      target.recipients.push(recipient);
      targets.set(catchAllMailboxId, target);
    }
  }

  const unmatchedDomains = catchAllDomains.filter(
    (domain) => !catchAllMailboxIdByDomain.has(domain)
  );
  if (unresolved || acceptedAt === undefined || unmatchedDomains.length === 0) {
    return { stopped, targets, unresolved };
  }
  const stableRoutes = await database
    .select({ domain: mailDomain.domain })
    .from(mailDomain)
    .where(
      and(
        activeReceiptRoute,
        inArray(mailDomain.domain, unmatchedDomains),
        isNull(mailDomain.catchAllMailboxId),
        lte(
          sql`coalesce(${mailDomain.inboundRouteChangedAt}, ${mailDomain.updatedAt})`,
          acceptedAt
        )
      )
    );
  return {
    stopped,
    targets,
    unresolved: stableRoutes.length !== unmatchedDomains.length,
  };
};

const resolveAcceptedTargets = async (recipients: string[], acceptedAt: Date) =>
  await db.transaction(
    async (tx) =>
      await resolveInboundManagedTargets(tx, recipients, acceptedAt),
    { accessMode: "read only", isolationLevel: "repeatable read" }
  );

/**
 * Whether mail that the provider accepted has a mailbox to go to, and which
 * agent inboxes it was meant for that do not accept mail at the moment.
 */
export const checkInboundManagedTargets = async (
  addresses: string[],
  acceptedAt: Date
) => {
  const recipients = addresses
    .map(normalizeEmailAddress)
    .filter(isValidInboundRecipient);
  if (recipients.length === 0) {
    return { hasTarget: true, stopped: [] };
  }
  const { stopped, targets, unresolved } = await resolveAcceptedTargets(
    [...new Set(recipients)],
    acceptedAt
  );
  return { hasTarget: unresolved || targets.size > 0, stopped };
};

/** Nobody pays for mail to unknown addresses, so a flood of it needs a person. */
const DAILY_UNDELIVERED_ALERT_MICRO_CENTS = 500_000_000;

export const countUndeliveredInboundMail = async (
  addresses: string[],
  messageSizeBytes: number
) => {
  const { sesCostMicroCents } = estimateInboundOrganizationMailUsage({
    messageSizeBytes,
    recipientCount: 1,
  });
  const domains = new Set(
    addresses
      .map(normalizeEmailAddress)
      .filter(isValidInboundRecipient)
      .map((address) => address.slice(address.lastIndexOf("@") + 1))
  );
  for (const domain of domains) {
    // oxlint-disable-next-line no-await-in-loop -- Mail rarely names several domains.
    const { allowed } = await consumeRateLimit({
      cost: sesCostMicroCents,
      key: `inbound:undelivered:${domain}`,
      limit: DAILY_UNDELIVERED_ALERT_MICRO_CENTS,
      windowMs: 86_400_000,
    });
    if (allowed) {
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- Mail rarely names several domains.
    const alert = await consumeRateLimit({
      key: `inbound:undelivered-alert:${domain}`,
      limit: 1,
      windowMs: 86_400_000,
    });
    if (alert.allowed) {
      reportError(
        new Error("A domain receives a flood of mail for unknown addresses."),
        { operation: "managed-mail:undelivered-flood" }
      );
    }
  }
};

const DAILY_RETURNS_PER_INBOX = 100;

/**
 * Tells the sender that an agent inbox does not accept mail at the moment.
 * These inboxes share one domain, so the provider cannot refuse the mail
 * itself. The caller checks that the sender's address is genuine, because a
 * reply to a forged address would reach someone who never wrote.
 */
export const returnStoppedMail = async (input: {
  providerMessageId: string;
  receivedAt: Date;
  recipients: string[];
}) => {
  // The provider only returns mail of the last day.
  if (Date.now() - input.receivedAt.getTime() > 86_400_000) {
    return;
  }
  try {
    const recipients: string[] = [];
    for (const recipient of input.recipients) {
      // A repeated delivery of the same message must not be returned twice.
      // oxlint-disable-next-line no-await-in-loop -- Mail rarely names several inboxes.
      const first = await consumeRateLimit({
        key: `inbound:returned:${input.providerMessageId}:${recipient}`,
        limit: 1,
        windowMs: 2 * 86_400_000,
      });
      if (!first.allowed) {
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- Mail rarely names several inboxes.
      const inbox = await consumeRateLimit({
        key: `inbound:returned-inbox:${recipient}`,
        limit: DAILY_RETURNS_PER_INBOX,
        windowMs: 86_400_000,
      });
      if (inbox.allowed) {
        recipients.push(recipient);
      }
    }
    if (recipients.length === 0) {
      return;
    }
    const { returnReceivedMail } = await import("../../mail-domain/service");
    await returnReceivedMail({
      explanation:
        "This address does not accept mail at the moment. Your message was not delivered.",
      providerMessageId: input.providerMessageId,
      recipients,
    });
  } catch (error) {
    // Mail for other people in the same message must still arrive.
    reportError(error, { operation: "managed-mail:return-stopped" });
  }
};

export const recordInboundManagedMessage = async (input: {
  acceptedReceipt?: boolean;
  dmarcPassed?: boolean;
  providerMessageId: string;
  rawMessage: Buffer | Uint8Array;
  rawObjectBucket?: string;
  rawObjectKey?: string;
  rawObjectProvider?: RawMailObjectProvider;
  rawSizeBytes: number;
  receivedAt: Date;
  recipients: string[];
  s3Bucket?: string;
  s3Key?: string;
}) => {
  const recipients = [
    ...new Set(
      input.recipients
        .map(normalizeEmailAddress)
        .filter(isValidInboundRecipient)
    ),
  ];
  if (recipients.length === 0) {
    if (input.acceptedReceipt === true) {
      throw new Error("The accepted message has no valid envelope recipients.");
    }
    return [];
  }

  const acceptedAt =
    input.acceptedReceipt === true ? input.receivedAt : undefined;
  const { targets, unresolved } =
    acceptedAt === undefined
      ? await resolveInboundManagedTargets(db, recipients)
      : await resolveAcceptedTargets(recipients, acceptedAt);
  if (targets.size === 0) {
    if (unresolved) {
      throw new Error(
        "The accepted message has a recipient whose incoming route could not be determined."
      );
    }
    return [];
  }

  const parsed = await parseRawMailMessage(input.rawMessage);
  const referenceIds = getReplyReferenceIds(parsed);
  const rawObjectProvider = input.rawObjectProvider ?? "s3";
  const rawObjectBucket = input.rawObjectBucket ?? input.s3Bucket;
  const rawObjectKey = input.rawObjectKey ?? input.s3Key;
  if (!rawObjectBucket || !rawObjectKey) {
    throw new Error(
      "Inbound managed mail requires a canonical raw object reference."
    );
  }

  const ingestResults = await Promise.allSettled(
    [...targets].map(
      async ([targetMailboxId, target]) =>
        await ingestManagedMessageForMailbox({
          acceptedAt,
          agentInboxId: target.agentInboxId,
          dmarcPassed:
            input.acceptedReceipt === true && input.dmarcPassed === true,
          parsed,
          providerMessageId: input.providerMessageId,
          rawObjectBucket,
          rawObjectKey,
          rawObjectProvider,
          rawSizeBytes: input.rawSizeBytes,
          receivedAt: input.receivedAt,
          recipients: target.recipients,
          referenceIds,
          s3Bucket: input.s3Bucket,
          s3Key: input.s3Key,
          targetMailboxId,
        })
    )
  );
  const failed = ingestResults.find((result) => result.status === "rejected");
  if (failed !== undefined) {
    throw failed.reason;
  }
  const mailboxIds = ingestResults.flatMap((result) =>
    result.status === "fulfilled" && result.value !== null ? [result.value] : []
  );
  if (
    unresolved ||
    (input.acceptedReceipt === true && mailboxIds.length !== targets.size)
  ) {
    throw new Error(
      "The accepted message has a recipient whose incoming route could not be determined."
    );
  }
  return mailboxIds;
};

export const hasManagedMailObjectReference = async (input: {
  s3Bucket: string;
  s3Key: string;
}) => {
  const [reference] = await db
    .select({ id: managedMailMessage.id })
    .from(managedMailMessage)
    .where(
      and(
        eq(managedMailMessage.s3Bucket, input.s3Bucket),
        eq(managedMailMessage.s3Key, input.s3Key)
      )
    )
    .limit(1);

  return reference !== undefined;
};

export const hasManagedRawMailObjectReference = async (input: {
  bucket: string;
  key: string;
  provider: RawMailObjectProvider;
}) => {
  const [reference] = await db
    .select({ id: managedMailMessage.id })
    .from(managedMailMessage)
    .where(
      and(
        eq(managedMailMessage.rawObjectProvider, input.provider),
        eq(managedMailMessage.rawObjectBucket, input.bucket),
        eq(managedMailMessage.rawObjectKey, input.key)
      )
    )
    .limit(1);

  return reference !== undefined;
};
