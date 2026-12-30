import { sendAutoTopUpFailedEmail } from "@quieter/auth/email";
import { reconcileAiCreditReservations } from "@quieter/billing/ai-reservation";
import { syncUnreportedBillingCreditUsage } from "@quieter/billing/credits";
import { reconcileTopUps, runAutoTopUps } from "@quieter/billing/top-ups";
import { db } from "@quieter/database/client";
import {
  agentWebhookDelivery,
  mailWebhookDelivery,
  mailbox,
  mailReminder,
  scheduledMailSend,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { mailMaintenanceScopeKeySchema } from "@quieter/mail/dispatch";
import { cleanupRateLimitBuckets } from "@quieter/orpc/abuse-protection";
import { runDueAccountDeadlines } from "@quieter/orpc/account-deadlines";
import {
  deliverAgentWebhooks,
  removeExpiredAgentWebhooks,
} from "@quieter/orpc/agent-inboxes/webhooks";
import { purgeExpiredAiGeneratedMailBodies } from "@quieter/orpc/ai-mail-authorship";
import { processPendingAiMemoryEvents } from "@quieter/orpc/ai-memory";
import {
  processPendingMailMemoryBootstrap,
  seedMissingMailMemoryBootstrap,
} from "@quieter/orpc/ai-memory-capture";
import { backfillGmailCapturedBodies } from "@quieter/orpc/gmail-body-backfill";
import { cleanupGmailComposeOperations } from "@quieter/orpc/gmail-compose-retention";
import { withGmailLive } from "@quieter/orpc/gmail-live";
import {
  drainMailAgentRuns,
  reportPendingMailAgentUsage,
} from "@quieter/orpc/mail-agent";
import { runBulkMailJobPage } from "@quieter/orpc/mail-bulk-jobs";
import { cleanupMailCommandReceipts } from "@quieter/orpc/mail-command-retention";
import {
  backfillMissingMailImportanceWork,
  processPendingMailImportance,
  readNextMailImportanceWake,
  reportPendingMailImportanceUsage,
  resumeMailboxImportance,
} from "@quieter/orpc/mail-importance";
import { recoverMailSends } from "@quieter/orpc/mail-send";
import {
  deliverMailWebhook,
  expireMailWebhookDeliveries,
} from "@quieter/orpc/mail-webhooks";
import {
  cleanupExpiredImapSessions,
  readNextImapSessionRetentionWake,
} from "@quieter/orpc/managed-mail/imap/retention";
import { retryPendingManagedVerificationCodes } from "@quieter/orpc/managed-mail/ingestion";
import { processManagedRuleBackfills } from "@quieter/orpc/managed-mail/rule-backfills";
import { backfillManagedSearchProjection } from "@quieter/orpc/managed-mail/search-backfill";
import { cleanupMailObjects } from "@quieter/orpc/managed-mail/storage";
import {
  deliverMcpEvents,
  listMcpEventWakes,
  removeExpiredMcpEvents,
} from "@quieter/orpc/mcp-events/delivery";
import {
  processReminderJobs,
  reportPendingReminderUsage,
  reportPendingReminderSuggestionUsage,
} from "@quieter/orpc/reminders/runtime";
import { requestReminderWake } from "@quieter/orpc/reminders/wake";
import { requestScheduledSendWake } from "@quieter/orpc/scheduled-send/wake";
import {
  enrollMailboxSearch,
  enrollMailboxSearchPage,
  processPendingSemanticIndexes,
  readNextSemanticIndexWake,
} from "@quieter/orpc/semantic-index";
import { cleanupMailboxVerificationCodes } from "@quieter/orpc/verification-codes";
import { and, eq, gt, isNotNull, isNull, min, sql } from "drizzle-orm";
import { z } from "zod";

import { withProjectGmailQuota } from "./gmail-project-quota";
import { retryDurableObject } from "./retry-durable-object";

const globalTasks = [
  "send-recovery",
  "billing-recovery",
  "account-deadlines",
  "raw-object-cleanup",
  "rate-limit-retention",
  "imap-session-retention",
  "generated-body-retention",
  "compose-retention",
  "code-retention",
  "managed-rules",
  "managed-codes",
  "agent-webhooks",
  "mcp-events",
  "agent-runs",
  "agent-usage",
  "importance",
  "importance-usage",
  "reminders",
  "reminder-usage",
  "memory-events",
  "memory-bootstrap",
  "semantic-index",
  "semantic-index-enroll",
  "gmail-body-backfill",
  "bootstrap-scheduled-sends",
  "bootstrap-reminders",
  "bootstrap-importance",
  "bootstrap-memory",
  "bootstrap-managed-search",
] as const;

export const mailMaintenanceDispatchSchema = z
  .object({
    dueAt: z.number().int().nonnegative().max(8_640_000_000_000_000).optional(),
    scopeKey: mailMaintenanceScopeKeySchema,
    task: z.enum([
      ...globalTasks,
      "mail-webhooks",
      "scheduled-send",
      "reminder-clock",
      "memory-enroll",
      "importance-backfill",
      "bulk-mail-jobs",
    ]),
  })
  .refine(({ scopeKey, task }) =>
    task === "bulk-mail-jobs" || task === "importance-backfill"
      ? scopeKey !== "global"
      : task === "scheduled-send" ||
        task === "agent-webhooks" ||
        task === "mail-webhooks" ||
        task === "mcp-events" ||
        task === "reminder-clock" ||
        task === "memory-enroll" ||
        task === "semantic-index-enroll" ||
        scopeKey === "global"
  );
export type MailMaintenanceDispatch = z.infer<
  typeof mailMaintenanceDispatchSchema
>;

export const mailMaintenanceBootstrap: MailMaintenanceDispatch[] =
  globalTasks.map((task) => ({ scopeKey: "global", task }));

export const searchEnrollmentIntervalMs = 5 * 60_000;

export const wakeMaintenance = async (
  env: Pick<Env, "MailMaintenanceScheduler">,
  dispatch: MailMaintenanceDispatch
) => {
  const identity = JSON.stringify([dispatch.task, dispatch.scopeKey]);
  await retryDurableObject(async () => {
    await env.MailMaintenanceScheduler.getByName(identity).wake(dispatch);
  });
};

const managed = { provider: "managed" } as const;
const wakePageSize = 20;

export const runMailMaintenance = async (
  { scopeKey, task }: MailMaintenanceDispatch,
  cursor: string | null,
  env: Pick<Env, "GmailProjectQuota" | "MailMaintenanceScheduler">
): Promise<{ nextWakeAt: number | null; cursor?: string | null }> => {
  const local = serverEnv.QUIETER_DEPLOYMENT_ENV === "local";
  const mailboxLanes = !local || serverEnv.QUIETER_GMAIL_MAILBOX_LANES === true;
  const scope = mailboxLanes ? managed : {};
  const runMailbox = async (
    mailboxId: string,
    run: () => Promise<{ nextWakeAt: number | null; cursor?: string | null }>
  ) => {
    const result = await withGmailLive(mailboxId, run);
    if (result.kind === "ran") {
      return result.value;
    }
    const nextWakeAt = result.kind === "waiting" ? result.retryAt : null;
    if (nextWakeAt === null) {
      return task === "bootstrap-memory" || task === "bootstrap-importance"
        ? { cursor: mailboxId, nextWakeAt: Date.now() }
        : { nextWakeAt };
    }
    if (task === "bootstrap-memory" || task === "bootstrap-importance") {
      // A paused account must not hold up the remaining bootstrap page.
      await wakeMaintenance(env, {
        dueAt: nextWakeAt,
        scopeKey: mailboxId,
        task:
          task === "bootstrap-memory" ? "memory-enroll" : "importance-backfill",
      });
      return { cursor: mailboxId, nextWakeAt: Date.now() };
    }
    return { nextWakeAt };
  };
  let commandReceiptWake: number | null = null;
  switch (task) {
    case "bulk-mail-jobs": {
      return await runBulkMailJobPage({
        mailboxId: scopeKey,
        runGmail: async (context, execute) =>
          await withProjectGmailQuota(env, { ...context, task }, execute),
      });
    }
    case "scheduled-send":
    case "bootstrap-scheduled-sends": {
      let selection =
        cursor === null ? undefined : gt(scheduledMailSend.id, cursor);
      if (task === "scheduled-send") {
        selection = eq(scheduledMailSend.id, scopeKey);
      }
      const rows = await db
        .select({
          id: scheduledMailSend.id,
          mailboxId: scheduledMailSend.mailboxId,
          userId: scheduledMailSend.userId,
        })
        .from(scheduledMailSend)
        .where(and(isNotNull(scheduledMailSend.nextWakeAt), selection))
        .orderBy(scheduledMailSend.id)
        .limit(wakePageSize);
      for (const row of rows) {
        if (!(await requestScheduledSendWake(row))) {
          throw new Error("Could not register the scheduled send wake.");
        }
      }
      const last = rows.at(-1);
      return task === "bootstrap-scheduled-sends" &&
        rows.length === wakePageSize &&
        last
        ? { cursor: last.id, nextWakeAt: Date.now() }
        : { nextWakeAt: null };
    }
    case "reminder-clock":
    case "bootstrap-reminders": {
      const rows = await db
        .select({
          id: mailReminder.id,
          mailboxId: mailReminder.mailboxId,
          userId: mailReminder.userId,
        })
        .from(mailReminder)
        .where(
          and(
            eq(mailReminder.status, "active"),
            task === "reminder-clock"
              ? eq(mailReminder.id, scopeKey)
              : and(
                  cursor === null ? undefined : gt(mailReminder.id, cursor),
                  sql`(${isNull(mailReminder.firedAt)} or exists (
                  select 1 from "mailReminderJob" job
                  where job."reminderId" = ${mailReminder.id}
                    and job.kind in ('notify', 'schedule') and job."completedAt" is null
                ))`
                )
          )
        )
        .orderBy(mailReminder.id)
        .limit(wakePageSize);
      const scopes = new Map(
        rows.map((row) => [JSON.stringify([row.userId, row.mailboxId]), row])
      );
      for (const { mailboxId, userId } of scopes.values()) {
        if (!(await requestReminderWake({ mailboxId, userId }))) {
          throw new Error("Could not register the reminder wake.");
        }
      }
      const last = rows.at(-1);
      return task === "bootstrap-reminders" &&
        rows.length === wakePageSize &&
        last
        ? { cursor: last.id, nextWakeAt: Date.now() }
        : { nextWakeAt: null };
    }
    case "memory-enroll": {
      return await runMailbox(scopeKey, async () => {
        await seedMissingMailMemoryBootstrap({ mailboxId: scopeKey });
        return { nextWakeAt: null };
      });
    }
    case "bootstrap-managed-search": {
      const nextCursor = await backfillManagedSearchProjection(cursor);
      return nextCursor === null
        ? { nextWakeAt: null }
        : { cursor: nextCursor, nextWakeAt: Date.now() + 1000 };
    }
    case "bootstrap-memory":
    case "bootstrap-importance": {
      const [box] = await db
        .select({ id: mailbox.id })
        .from(mailbox)
        .where(cursor === null ? undefined : gt(mailbox.id, cursor))
        .orderBy(mailbox.id)
        .limit(1);
      if (box === undefined) {
        return { nextWakeAt: null };
      }
      return await runMailbox(box.id, async () => {
        if (task === "bootstrap-memory") {
          await seedMissingMailMemoryBootstrap({ mailboxId: box.id });
        } else {
          const created = await backfillMissingMailImportanceWork({
            limit: 12,
            mailboxId: box.id,
          });
          if (created > 0) {
            return { nextWakeAt: Date.now() };
          }
        }
        return { cursor: box.id, nextWakeAt: Date.now() };
      });
    }
    case "billing-recovery": {
      if (local) {
        return { nextWakeAt: null };
      }
      // One that keeps failing must not hold up the others.
      const results = await Promise.allSettled([
        reconcileAiCreditReservations({ limit: 5 }),
        syncUnreportedBillingCreditUsage({ limit: 5 }),
        runAutoTopUps({ notifyFailure: sendAutoTopUpFailedEmail }),
        reconcileTopUps(),
      ]);
      const failed = results.find(({ status }) => status === "rejected");
      if (failed?.status === "rejected") {
        throw failed.reason;
      }
      return { nextWakeAt: Date.now() + 5 * 60_000 };
    }
    case "account-deadlines": {
      if (local) {
        return { nextWakeAt: null };
      }
      // One indexed read when nothing is due, however many accounts there are.
      const hasMore = await runDueAccountDeadlines();
      return { nextWakeAt: Date.now() + (hasMore ? 1000 : 60_000) };
    }
    case "send-recovery": {
      await recoverMailSends();
      break;
    }
    case "raw-object-cleanup": {
      await cleanupMailObjects(new Date(), { parkReferenced: true });
      break;
    }
    case "rate-limit-retention": {
      await cleanupRateLimitBuckets();
      break;
    }
    case "imap-session-retention": {
      await cleanupExpiredImapSessions();
      const nextWakeAt = await readNextImapSessionRetentionWake();
      return {
        nextWakeAt:
          nextWakeAt === null ? null : Math.max(Date.now() + 1000, nextWakeAt),
      };
    }
    case "generated-body-retention": {
      await purgeExpiredAiGeneratedMailBodies();
      break;
    }
    case "compose-retention": {
      const [moreReceipts] = await Promise.all([
        cleanupMailCommandReceipts(),
        cleanupGmailComposeOperations(),
      ]);
      commandReceiptWake =
        Date.now() + (moreReceipts ? 30_000 : 24 * 60 * 60_000);
      break;
    }
    case "code-retention": {
      await cleanupMailboxVerificationCodes();
      break;
    }
    case "managed-rules": {
      await processManagedRuleBackfills();
      break;
    }
    case "managed-codes": {
      await retryPendingManagedVerificationCodes();
      break;
    }
    case "mail-webhooks":
    case "agent-webhooks":
    case "mcp-events": {
      const channels = task === "mail-webhooks";
      const mcp = task === "mcp-events";
      if (mcp && !serverEnv.AGENT_WEBHOOK_ENCRYPTION_KEY) {
        return { nextWakeAt: null };
      }
      if (scopeKey !== "global") {
        if (mcp) {
          return await deliverMcpEvents(scopeKey);
        }
        return channels
          ? await deliverMailWebhook(scopeKey)
          : await deliverAgentWebhooks(scopeKey);
      }
      if (cursor === null) {
        if (channels) {
          await expireMailWebhookDeliveries();
        } else if (mcp) {
          if (await removeExpiredMcpEvents()) {
            return { nextWakeAt: Date.now() };
          }
        } else {
          if (await removeExpiredAgentWebhooks()) {
            return { nextWakeAt: Date.now() };
          }
          await wakeMaintenance(env, {
            scopeKey: "global",
            task: "mail-webhooks",
          });
        }
      }
      const deliveries = channels ? mailWebhookDelivery : agentWebhookDelivery;
      const rows = mcp
        ? await listMcpEventWakes(cursor, wakePageSize)
        : await db
            .select({
              dueAt: min(deliveries.dueAt),
              webhookId: deliveries.webhookId,
            })
            .from(deliveries)
            .where(
              and(
                isNotNull(deliveries.dueAt),
                cursor === null ? undefined : gt(deliveries.webhookId, cursor)
              )
            )
            .groupBy(deliveries.webhookId)
            .orderBy(deliveries.webhookId)
            .limit(wakePageSize);
      await Promise.all(
        rows.map(async ({ dueAt, webhookId }) => {
          await wakeMaintenance(env, {
            dueAt: dueAt?.getTime(),
            scopeKey: webhookId,
            task,
          });
        })
      );
      const last = rows.at(-1);
      return rows.length === wakePageSize && last
        ? { cursor: last.webhookId, nextWakeAt: Date.now() }
        : {
            cursor: null,
            nextWakeAt: local || channels ? null : Date.now() + 60 * 60_000,
          };
    }
    case "agent-runs": {
      await drainMailAgentRuns({ concurrency: 2, limit: 8, ...scope });
      break;
    }
    case "agent-usage": {
      await reportPendingMailAgentUsage();
      break;
    }
    case "importance": {
      await processPendingMailImportance({
        backfill: false,
        limit: 10,
        ...scope,
      });
      const nextWakeAt = await readNextMailImportanceWake(scope);
      return {
        nextWakeAt:
          nextWakeAt === null ? null : Math.max(Date.now() + 1000, nextWakeAt),
      };
    }
    case "importance-backfill": {
      return await runMailbox(
        scopeKey,
        async () =>
          await resumeMailboxImportance({
            mailboxId: scopeKey,
            mailboxLanes,
          })
      );
    }
    case "importance-usage": {
      await reportPendingMailImportanceUsage();
      break;
    }
    case "reminders": {
      await processReminderJobs({ limit: 4, ...scope });
      break;
    }
    case "reminder-usage": {
      await reportPendingReminderUsage();
      await reportPendingReminderSuggestionUsage();
      break;
    }
    case "memory-events": {
      if (local) {
        return { nextWakeAt: null };
      }
      await processPendingAiMemoryEvents({ limit: 8, ...scope });
      if (mailboxLanes) {
        await processPendingAiMemoryEvents({ limit: 8, unscopedOnly: true });
      }
      break;
    }
    case "memory-bootstrap": {
      if (local) {
        return { nextWakeAt: null };
      }
      await processPendingMailMemoryBootstrap({ seedMissing: false, ...scope });
      break;
    }
    case "semantic-index": {
      if (local) {
        return { nextWakeAt: null };
      }
      await processPendingSemanticIndexes({ eventDriven: true, ...scope });
      const nextWakeAt = await readNextSemanticIndexWake(scope);
      return {
        nextWakeAt:
          nextWakeAt === null ? null : Math.max(Date.now() + 1000, nextWakeAt),
      };
    }
    case "semantic-index-enroll": {
      if (local) {
        return { nextWakeAt: null };
      }
      if (scopeKey !== "global") {
        return await runMailbox(scopeKey, async () => {
          await enrollMailboxSearch({ mailboxId: scopeKey });
          return { nextWakeAt: null };
        });
      }
      const nextCursor = await enrollMailboxSearchPage(cursor);
      return {
        cursor: nextCursor,
        nextWakeAt:
          Date.now() +
          (nextCursor === null ? searchEnrollmentIntervalMs : 1000),
      };
    }
    case "gmail-body-backfill": {
      if (serverEnv.GMAIL_BODY_STORAGE_ENABLED !== true) {
        return { nextWakeAt: null };
      }
      await backfillGmailCapturedBodies();
      break;
    }
    default: {
      task satisfies never;
    }
  }

  const [next] = await db.execute<{ nextWakeAt: number | null }>(
    sql`select mail_maintenance_next_wake(${task}, ${mailboxLanes}) as "nextWakeAt"`
  );
  const scheduledWake = next?.nextWakeAt ?? null;
  const readyAt =
    commandReceiptWake === null
      ? scheduledWake
      : Math.min(commandReceiptWake, scheduledWake ?? commandReceiptWake);
  const delay =
    task === "send-recovery" ||
    task === "managed-codes" ||
    task.endsWith("-usage")
      ? 30_000
      : 1000;
  return {
    nextWakeAt: readyAt === null ? null : Math.max(Date.now() + delay, readyAt),
  };
};
