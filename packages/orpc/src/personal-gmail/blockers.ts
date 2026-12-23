import { db } from "@quieter/database/client";
import {
  aiCreditReservation,
  aiMemoryMailboxState,
  bulkMailJob,
  chat,
  chatMessage,
  dailyBriefSettings,
  gmailAutoLabelEvent,
  gmailCaptureState,
  gmailComposeOperation,
  gmailMessageWork,
  gmailWatchState,
  mailbox,
  mailboxAgentEffect,
  mailboxAgentRevision,
  mailboxAgentRun,
  mailboxQuickAction,
  mailboxVerificationCode,
  mailCommandReceipt,
  mailImportanceAttempt,
  mailMessageImportance,
  mailPlacementOperation,
  mailReminder,
  mailReminderJob,
  mailReminderSuggestion,
  mailSnooze,
  mailSnoozeOperation,
  personalGmailReconciliation as reconciliation,
  scheduledMailSend,
  semanticIndexRequest,
  userAiContextEvent,
} from "@quieter/database/schema";
import { eq, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";

import {
  AI_MEMORY_EVENT_LEASE_MS,
  BOOTSTRAP_LEASE_MS,
} from "../mailbox/automation-timing";

export const abandonedSubmission = sql`${gmailComposeOperation.status} = 'submitting'
  and ${gmailComposeOperation.operationKey} not like 'lock:%'
  and ${gmailComposeOperation.updatedAt} < timezone('UTC', now()) - interval '1 hour'`;

export const unreviewedReceipt = (kind: "action" | "compose") => {
  const receipt =
    kind === "action" ? mailboxAgentEffect : gmailComposeOperation;
  return sql`not exists (
    select 1 from ${reconciliation}
    where ${reconciliation.mailboxId} = ${receipt.mailboxId}
      and ${reconciliation.kind} = ${kind}
      and ${reconciliation.operationId} = ${receipt.id}
      and ${reconciliation.receiptUpdatedAt} = ${receipt.updatedAt}
  )`;
};

const reason = (message: string, ...conditions: SQL[]) => {
  const blocked = sql.join(conditions, sql` or `);
  return sql<string | null>`case when ${blocked} then ${message}::text end`;
};

export const readPersonalGmailBlockers = async (
  mailboxId: string,
  executor: Pick<typeof db, "select"> = db,
  { enteringRecovery = false } = {}
): Promise<string[]> => {
  const has = (table: PgTable & { mailboxId: AnyPgColumn }, condition: SQL) =>
    sql`exists (
      select 1 from ${table}
      where ${table.mailboxId} = ${mailboxId} and (${condition})
    )`;
  const group = aiCreditReservation.groupId;
  const reminderJobs = (condition: SQL) => sql`exists (
    select 1 from ${mailReminderJob}
    inner join ${mailReminder} on ${mailReminder.id} = ${mailReminderJob.reminderId}
    where ${mailReminder.mailboxId} = ${mailboxId} and (${condition})
  )`;

  const [row] = await executor
    .select({
      actions: reason(
        "An Action is running or has an unconfirmed change.",
        has(mailboxAgentRun, sql`${mailboxAgentRun.status} = 'running'`),
        has(
          mailboxQuickAction,
          sql`${mailboxQuickAction.titleLeaseUntil} > now()`
        ),
        sql`exists (
          select 1 from ${mailboxAgentRun}
          inner join ${mailboxAgentEffect} on ${mailboxAgentEffect.runId} = ${mailboxAgentRun.id}
          where ${mailboxAgentRun.mailboxId} = ${mailboxId}
            and ${mailboxAgentEffect.mailboxId} = ${mailboxId}
            and (${mailboxAgentEffect.status} = 'pending'
              or (${mailboxAgentEffect.status} = 'uncertain' and ${unreviewedReceipt("action")}))
        )`
      ),
      billing: reason(
        "An AI credit reservation is still open.",
        sql`exists (
          select 1 from ${aiCreditReservation}
          where ${aiCreditReservation.status} = 'reserved' and (
            ${has(gmailAutoLabelEvent, eq(gmailAutoLabelEvent.id, group))}
            or ${has(mailboxVerificationCode, eq(mailboxVerificationCode.id, group))}
            or ${has(mailboxAgentRun, sql`${group} = 'mail-action:' || ${mailboxAgentRun.id}`)}
            or ${has(mailboxQuickAction, sql`starts_with(${group}, 'mail-action-title:' || ${mailboxQuickAction.id} || ':')`)}
            or ${has(mailboxAgentRevision, sql`${group} = 'mail-action-review:' || ${mailboxAgentRevision.id}`)}
            or ${has(mailImportanceAttempt, sql`${group} = 'importance:' || ${mailImportanceAttempt.id}`)}
            or ${has(mailReminderSuggestion, sql`${group} = 'reminder-suggestion:' || ${mailReminderSuggestion.id}`)}
            or ${reminderJobs(sql`${group} = 'reminder:' || ${mailReminderJob.id}`)}
            or ${has(userAiContextEvent, sql`starts_with(${group}, 'ai-memory-event:' || ${userAiContextEvent.id} || ':')`)}
            or exists (
              select 1 from ${chatMessage}
              inner join ${chat} on ${chat.id} = ${chatMessage.chatId}
              where ${chat.mailboxId} = ${mailboxId} and ${chatMessage.id} = ${group}
            )
          )
        )`
      ),
      bulk: reason(
        "Finish or stop the bulk mail job before switching.",
        has(
          bulkMailJob,
          sql`${bulkMailJob.status} in ('preparing', 'ready', 'queued', 'running', 'paused', 'stopping') or ${bulkMailJob.inFlight}`
        )
      ),
      commands: reason(
        "A mail change is pending or needs review.",
        has(
          mailPlacementOperation,
          sql`${mailPlacementOperation.status} in ('pending', 'submitting', 'uncertain')`
        ),
        has(
          mailCommandReceipt,
          sql`
          ${mailCommandReceipt.result}->'receipt'->>'status' in ('pending', 'uncertain')
          or (${mailCommandReceipt.result} is null and (
            ${mailCommandReceipt.executionState}->>'phase' in ('dispatched', 'follow-up')
            or ${mailCommandReceipt.claimedAt} >= now() - interval '1 minute'
            or (${mailCommandReceipt.executionState} is null and ${mailCommandReceipt.claimedAt} is not null)
          ))
        `
        )
      ),
      compose: reason(
        "A draft or send is waiting for confirmation.",
        has(
          gmailComposeOperation,
          sql`
          (${gmailComposeOperation.status} in ('unknown', 'submitting')
            and ${gmailComposeOperation.operationKey} not like 'lock:%'
            and ${unreviewedReceipt("compose")}
            and not (${enteringRecovery} and ${abandonedSubmission}))
          or (${gmailComposeOperation.status} = 'submitting'
            and ${gmailComposeOperation.operationKey} like 'lock:%'
            and ${gmailComposeOperation.updatedAt} >= timezone('UTC', now()) - interval '2 minutes')
        `
        )
      ),
      processing: reason(
        "Mailbox processing is in progress. Try again in a moment.",
        has(gmailMessageWork, sql`${gmailMessageWork.leaseUntil} > now()`),
        has(
          gmailWatchState,
          sql`${gmailWatchState.processingLeaseExpiresAt} > now()`
        ),
        has(
          gmailCaptureState,
          sql`${gmailCaptureState.leaseExpiresAt} > now()`
        ),
        has(
          mailboxVerificationCode,
          sql`${mailboxVerificationCode.leaseUntil} > now()`
        ),
        has(
          mailMessageImportance,
          sql`${mailMessageImportance.leaseExpiresAt} > now()`
        ),
        has(
          mailReminderSuggestion,
          sql`${mailReminderSuggestion.leaseUntil} > now()`
        ),
        has(
          semanticIndexRequest,
          sql`${semanticIndexRequest.leaseExpiresAt} > now()`
        ),
        has(
          dailyBriefSettings,
          sql`${dailyBriefSettings.leaseExpiresAt} > now()`
        ),
        has(
          aiMemoryMailboxState,
          sql`${aiMemoryMailboxState.status} = 'processing'
          and ${aiMemoryMailboxState.processingAt} + ${BOOTSTRAP_LEASE_MS} * interval '1 millisecond' > now()`
        ),
        has(
          userAiContextEvent,
          sql`${userAiContextEvent.mergedAt} is null and ${userAiContextEvent.skippedAt} is null
          and ${userAiContextEvent.processingAt} + ${AI_MEMORY_EVENT_LEASE_MS} * interval '1 millisecond' > now()`
        )
      ),
      reminders: reason(
        "A reminder is scheduled or still processing.",
        has(
          mailReminder,
          sql`${mailReminder.status} = 'active' and ${mailReminder.firedAt} is null`
        ),
        reminderJobs(sql`${mailReminderJob.completedAt} is null and (
          ${mailReminderJob.leaseUntil} > now()
          or (${mailReminder.status} = 'active' and ${mailReminder.scheduleVersion} = ${mailReminderJob.scheduleVersion})
        )`),
        has(
          gmailComposeOperation,
          sql`${gmailComposeOperation.kind} = 'send' and ${gmailComposeOperation.status} = 'accepted'
          and ${gmailComposeOperation.followUpReminder} is not null`
        )
      ),
      scheduled: reason(
        "Check scheduled messages and pending sends before switching.",
        has(
          scheduledMailSend,
          sql`${scheduledMailSend.status} in ('preparing', 'scheduled', 'sending', 'uncertain')`
        )
      ),
      snoozes: reason(
        "A snoozed conversation is waiting to return or needs review.",
        has(
          mailSnooze,
          sql`${mailSnooze.status} in ('preparing', 'active', 'returning', 'uncertain')`
        ),
        has(
          mailSnoozeOperation,
          sql`${mailSnoozeOperation.status} in ('pending', 'uncertain')`
        )
      ),
    })
    .from(mailbox)
    .where(eq(mailbox.id, mailboxId));
  return row === undefined
    ? ["This mailbox is no longer available."]
    : Object.values(row).filter((value) => value !== null);
};
