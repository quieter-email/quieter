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
import { listDueBulkMailboxes } from "@quieter/orpc/mail-bulk-jobs";
import { cleanupMailCommandReceipts } from "@quieter/orpc/mail-command-retention";
import { listDueOlderMail } from "@quieter/orpc/mail-history-worker";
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
import { DurableObject } from "cloudflare:workers";

import { readBoundedJson } from "./bounded-json";
import { withDurableObjectReporting } from "./durable-object";
import {
  mailMaintenanceBootstrap,
  mailMaintenanceDispatchSchema,
  runMailMaintenance,
  searchEnrollmentIntervalMs,
  wakeMaintenance,
} from "./mail-maintenance-tasks";
import type { MailMaintenanceDispatch } from "./mail-maintenance-tasks";
import { requestErrorResponse } from "./request-error";
import {
  reportWorkerError,
  runScheduledJob,
  withSentryReporting,
} from "./worker-runtime";

export { GmailProjectQuota } from "./gmail-project-quota";

type Pending = {
  cursor: string | null;
  dueAt: number | null;
  retries: number;
  scopeKey: string;
  task: MailMaintenanceDispatch["task"];
};

const wakeSearchEnrollment = async (env: Env) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "local") {
    await wakeMaintenance(env, {
      dueAt: Date.now() + searchEnrollmentIntervalMs,
      scopeKey: "global",
      task: "semantic-index-enroll",
    });
  }
};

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

const wakeDueBulkMailboxes = async (env: Env) => {
  const mailboxIds = await listDueBulkMailboxes();
  await Promise.all(
    mailboxIds.map(async (scopeKey) => {
      await wakeMaintenance(env, { scopeKey, task: "bulk-mail-jobs" });
    })
  );
  return { mailboxesScheduled: mailboxIds.length };
};

class MailMaintenanceSchedulerBase extends DurableObject<Env> {
  async wake(dispatch: MailMaintenanceDispatch) {
    await this.ctx.storage.transaction(async (storage) => {
      const pending = await storage.get<Pending>("pending");
      const dueAt = Math.min(
        dispatch.dueAt ?? Date.now(),
        pending?.dueAt ?? Infinity
      );
      if (pending?.dueAt === dueAt) {
        return;
      }
      await storage.put("pending", {
        cursor: pending?.cursor ?? null,
        dueAt,
        retries: pending?.retries ?? 0,
        scopeKey: dispatch.scopeKey,
        task: dispatch.task,
      } satisfies Pending);
      await storage.setAlarm(Math.max(Date.now() + 1, dueAt));
    });
  }

  async alarm() {
    const pending = await this.ctx.storage.transaction(async (storage) => {
      const current = await storage.get<Pending>("pending");
      if (current === undefined) {
        return null;
      }
      if (current.dueAt !== null && current.dueAt > Date.now()) {
        await storage.setAlarm(current.dueAt);
        return null;
      }
      await storage.put("pending", { ...current, dueAt: null });
      // Recover an interrupted drain even after the platform exhausts its retries.
      await storage.setAlarm(Date.now() + 120_000);
      return current;
    });
    if (pending === null) {
      return;
    }

    let nextWakeAt: number | null;
    let { cursor } = pending;
    let retries = 0;
    try {
      const result = await withRequestDatabaseClient(
        async () =>
          await runMailMaintenance(
            { scopeKey: pending.scopeKey, task: pending.task },
            pending.cursor,
            this.env
          )
      );
      ({ nextWakeAt } = result);
      if (result.cursor !== undefined) {
        ({ cursor } = result);
      } else if (nextWakeAt === null) {
        cursor = null;
      }
      if (pending.task === "billing-recovery") {
        await wakeSearchEnrollment(this.env);
      }
    } catch (error) {
      reportWorkerError(error, {
        category: "mail_maintenance_error",
        route: pending.task,
      });
      retries = pending.retries + 1;
      nextWakeAt =
        Date.now() + Math.min(300_000, 5000 * 2 ** Math.min(retries, 6));
    }

    await this.ctx.storage.transaction(async (storage) => {
      const current = await storage.get<Pending>("pending");
      const dueAt = Math.min(
        current?.dueAt ?? Infinity,
        nextWakeAt ?? Infinity
      );
      if (!Number.isFinite(dueAt)) {
        await storage.delete("pending");
        await storage.deleteAlarm();
        return;
      }
      await storage.put("pending", { ...pending, cursor, dueAt, retries });
      await storage.setAlarm(Math.max(Date.now() + 1, dueAt));
    });
  }
}

const ReportedMailMaintenanceScheduler = withDurableObjectReporting(
  "MailMaintenanceScheduler",
  MailMaintenanceSchedulerBase
);
export type MailMaintenanceScheduler = MailMaintenanceSchedulerBase;
export { ReportedMailMaintenanceScheduler as MailMaintenanceScheduler };

const privateTasks = new Set<MailMaintenanceDispatch["task"]>([
  "send-recovery",
  "raw-object-cleanup",
  "rate-limit-retention",
  "compose-retention",
  "managed-rules",
  "code-retention",
  "bootstrap-managed-search",
]);

const isPrivateTask = ({ task }: MailMaintenanceDispatch) =>
  privateTasks.has(task) ||
  (task === "imap-session-retention" && serverEnv.IMAP_ACCESS_PAUSED === false);

export default withSentryReporting({
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method !== "POST") {
      return new Response(null, { status: 405 });
    }
    const privateMail = serverEnv.QUIETER_SELF_HOSTED === true;
    if (
      privateMail &&
      (serverEnv.QUIETER_SELF_HOST_MANAGED !== true ||
        ![
          "/internal/maintenance/bootstrap",
          "/internal/maintenance/dispatch",
          "/internal/maintenance/repair",
        ].includes(pathname))
    ) {
      return new Response(null, { status: 404 });
    }
    if (pathname === "/internal/maintenance/managed-auto-labels") {
      if (serverEnv.QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED === true) {
        await withRequestDatabaseClient(retryPendingManagedAutoLabels);
      }
      return new Response(null, { status: 204 });
    }
    if (pathname === "/internal/maintenance/snoozes") {
      if (serverEnv.QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED === true) {
        await withRequestDatabaseClient(
          async () => await reconcileMailSnoozes({ limit: 20 })
        );
      }
      return new Response(null, { status: 204 });
    }
    if (pathname === "/internal/maintenance/older-mail") {
      const due = await withRequestDatabaseClient(listDueOlderMail);
      await Promise.all(
        due.map(async ({ mailboxId }) => {
          await wakeMaintenance(env, {
            scopeKey: mailboxId,
            task: "older-mail",
          });
        })
      );
      return new Response(null, { status: 204 });
    }
    if (pathname === "/internal/maintenance/bulk-mail-jobs") {
      return Response.json(
        await withRequestDatabaseClient(
          async () => await wakeDueBulkMailboxes(env)
        )
      );
    }
    let registrations: MailMaintenanceDispatch[];
    if (pathname === "/internal/maintenance/bootstrap") {
      registrations = mailMaintenanceBootstrap;
    } else if (privateMail && pathname === "/internal/maintenance/repair") {
      registrations = mailMaintenanceBootstrap.filter(
        ({ task }) => task !== "bootstrap-managed-search"
      );
    } else if (pathname === "/internal/maintenance/dispatch") {
      const value = await readBoundedJson(request, 4096).catch(
        (error: unknown) => requestErrorResponse(error, pathname)
      );
      if (value instanceof Response) {
        return value;
      }
      const parsed = mailMaintenanceDispatchSchema.safeParse(value);
      if (!parsed.success) {
        return new Response(null, { status: 400 });
      }
      registrations = [parsed.data];
    } else {
      return new Response(null, { status: 404 });
    }
    await Promise.all(
      registrations.map(async (dispatch) => {
        if (privateMail && !isPrivateTask(dispatch)) {
          return;
        }
        await wakeMaintenance(env, dispatch);
      })
    );
    return new Response(null, { status: 204 });
  },
  async scheduled(_controller, env) {
    if (
      serverEnv.QUIETER_SELF_HOSTED === true ||
      serverEnv.QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED === true
    ) {
      return;
    }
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
            runScheduledJob("rate-limit-retention", cleanupRateLimitBuckets),
            runScheduledJob(
              "imap-session-retention",
              cleanupExpiredImapSessions
            ),
            runScheduledJob("managed-rules", processManagedRuleBackfills),
            runScheduledJob(
              "managed-auto-labels",
              retryPendingManagedAutoLabels
            ),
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
  },
} satisfies ExportedHandler<Env>);
