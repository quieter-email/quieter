import { withRequestDatabaseClient } from "@quieter/database/client";
import { serverEnv } from "@quieter/env/server";
import { cleanupRateLimitBuckets } from "@quieter/orpc/abuse-protection";
import { purgeExpiredAiGeneratedMailBodies } from "@quieter/orpc/ai-mail-authorship";
import { processPendingAiMemoryEvents } from "@quieter/orpc/ai-memory";
import {
  listMissingMailMemoryMailboxes,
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
import { cleanupMailCommandReceipts } from "@quieter/orpc/mail-command-retention";
import {
  processPendingMailImportance,
  reportPendingMailImportanceUsage,
} from "@quieter/orpc/mail-importance";
import { recoverMailSends } from "@quieter/orpc/mail-send";
import { cleanupExpiredImapSessions } from "@quieter/orpc/managed-mail/imap/retention";
import {
  retryPendingManagedAutoLabels,
  retryPendingManagedVerificationCodes,
} from "@quieter/orpc/managed-mail/ingestion";
import { processManagedRuleBackfills } from "@quieter/orpc/managed-mail/rule-backfills";
import { cleanupMailObjects } from "@quieter/orpc/managed-mail/storage";
import { reconcileReminderSchedules } from "@quieter/orpc/reminders/clock";
import {
  processReminderJobs,
  reportPendingReminderUsage,
  reportPendingReminderSuggestionUsage,
} from "@quieter/orpc/reminders/runtime";
import { reconcileScheduledSends } from "@quieter/orpc/scheduled-send/repair";
import { processPendingSemanticIndexes } from "@quieter/orpc/semantic-index";
import { reconcileMailSnoozes } from "@quieter/orpc/snooze/repair";
import { cleanupMailboxVerificationCodes } from "@quieter/orpc/verification-codes";

import {
  mailRetentionIntervalMs,
  wakeDueBulkMailboxes,
  wakeMaintenance,
  wakeSearchEnrollment,
} from "./mail-maintenance-dispatch";
import { runMailMaintenance } from "./mail-maintenance-tasks";
import { runScheduledJob } from "./worker-runtime";

const seedGmailMemory = async () => {
  const pageSize = 10;
  let after: { createdAt: Date; id: string } | undefined;
  let seeded = 0;
  for (let page = 0; page < 10 && seeded < 2; page += 1) {
    // oxlint-disable-next-line no-await-in-loop -- Paginate past inactive mailboxes sequentially.
    const boxes = await listMissingMailMemoryMailboxes({
      after,
      limit: pageSize,
      provider: "gmail",
    });
    for (const box of boxes) {
      if (seeded >= 2) {
        break;
      }
      // oxlint-disable-next-line no-await-in-loop -- Respect the per-run enrollment cap.
      const outcome = await withGmailLive(box.id, async () => {
        await seedMissingMailMemoryBootstrap({
          mailboxId: box.id,
          provider: "gmail",
        });
      });
      if (outcome.kind === "ran") {
        seeded += 1;
      }
    }
    const last = boxes.at(-1);
    if (!last || boxes.length < pageSize) {
      break;
    }
    after = { createdAt: last.createdAt, id: last.id };
  }
};

/** Runs every task from the cron trigger while maintenance events are off. */
export const runFallbackMaintenance = async (env: Env) => {
  const failed = await runScheduledJob(
    "database-scope",
    async () =>
      await withRequestDatabaseClient(async () => {
        const mailboxLanes =
          serverEnv.QUIETER_DEPLOYMENT_ENV !== "local" ||
          serverEnv.QUIETER_GMAIL_MAILBOX_LANES === true;
        const globalScope = mailboxLanes
          ? ({ provider: "managed" } as const)
          : {};
        const results = await Promise.allSettled([
          runScheduledJob("semantic-index-enroll", wakeSearchEnrollment, env),
          runScheduledJob(
            "billing-recovery",
            runMailMaintenance,
            { scopeKey: "global", task: "billing-recovery" },
            null,
            env
          ),
          runScheduledJob(
            "account-deadlines",
            runMailMaintenance,
            { scopeKey: "global", task: "account-deadlines" },
            null,
            env
          ),
          runScheduledJob("bulk-mail-jobs", wakeDueBulkMailboxes, env),
          runScheduledJob("send-recovery", recoverMailSends),
          runScheduledJob(
            "memory-events",
            processPendingAiMemoryEvents,
            globalScope
          ),
          mailboxLanes
            ? runScheduledJob(
                "memory-events-unscoped",
                processPendingAiMemoryEvents,
                {
                  unscopedOnly: true,
                }
              )
            : undefined,
          runScheduledJob(
            "semantic-index",
            processPendingSemanticIndexes,
            globalScope
          ),
          runScheduledJob(
            "memory-bootstrap",
            processPendingMailMemoryBootstrap,
            globalScope
          ),
          mailboxLanes
            ? runScheduledJob("bootstrap-memory", seedGmailMemory)
            : undefined,
          runScheduledJob(
            "generated-body-retention",
            purgeExpiredAiGeneratedMailBodies
          ),
          runScheduledJob("compose-retention", cleanupGmailComposeOperations),
          runScheduledJob("command-retention", cleanupMailCommandReceipts),
          runScheduledJob("gmail-body-backfill", backfillGmailCapturedBodies),
          runScheduledJob("raw-object-cleanup", cleanupMailObjects),
          // The scheduler remembers the page, so mail that fails holds up no other mail.
          runScheduledJob("mail-retention", wakeMaintenance, env, {
            dueAt: Date.now() + mailRetentionIntervalMs,
            scopeKey: "global",
            task: "mail-retention",
          }),
          runScheduledJob("rate-limit-retention", cleanupRateLimitBuckets),
          runScheduledJob("imap-session-retention", cleanupExpiredImapSessions),
          runScheduledJob("managed-rules", processManagedRuleBackfills),
          runScheduledJob("managed-auto-labels", retryPendingManagedAutoLabels),
          runScheduledJob(
            "managed-codes",
            retryPendingManagedVerificationCodes
          ),
          runScheduledJob("code-retention", cleanupMailboxVerificationCodes),
          runScheduledJob("agent-webhooks", wakeMaintenance, env, {
            scopeKey: "global",
            task: "agent-webhooks",
          }),
          runScheduledJob("mcp-events", wakeMaintenance, env, {
            scopeKey: "global",
            task: "mcp-events",
          }),
          runScheduledJob("agent-runs", drainMailAgentRuns, {
            concurrency: 4,
            limit: 8,
            ...globalScope,
          }),
          mailboxLanes
            ? runScheduledJob("agent-usage", reportPendingMailAgentUsage, {
                provider: "gmail",
              })
            : undefined,
          runScheduledJob("importance", processPendingMailImportance, {
            limit: 20,
            ...globalScope,
          }),
          mailboxLanes
            ? runScheduledJob(
                "importance-usage",
                reportPendingMailImportanceUsage,
                undefined,
                "gmail"
              )
            : undefined,
          runScheduledJob("bootstrap-reminders", reconcileReminderSchedules, {
            limit: 20,
          }),
          runScheduledJob("reminders", processReminderJobs, {
            limit: 4,
            ...globalScope,
          }),
          mailboxLanes
            ? runScheduledJob("reminder-usage", reportPendingReminderUsage, {
                provider: "gmail",
              })
            : undefined,
          mailboxLanes
            ? runScheduledJob(
                "reminder-suggestion-usage",
                reportPendingReminderSuggestionUsage,
                {
                  provider: "gmail",
                }
              )
            : undefined,
          runScheduledJob(
            "bootstrap-scheduled-sends",
            reconcileScheduledSends,
            { limit: 20 }
          ),
          runScheduledJob("snoozes", reconcileMailSnoozes, { limit: 20 }),
        ]);
        return results.find((result) => result.status === "rejected");
      })
  );
  if (failed !== undefined) {
    throw failed.reason;
  }
};
