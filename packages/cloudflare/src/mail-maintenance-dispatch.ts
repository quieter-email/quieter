import { serverEnv } from "@quieter/env/server";
import { mailMaintenanceScopeKeySchema } from "@quieter/mail/dispatch";
import { z } from "zod";

import { retryDurableObject } from "./retry-durable-object";

const globalTasks = [
  "send-recovery",
  "billing-recovery",
  "account-deadlines",
  "raw-object-cleanup",
  "mail-retention",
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
      "bootstrap-importance",
      "bulk-mail-jobs",
      "older-mail",
    ]),
  })
  .refine(({ scopeKey, task }) =>
    task === "older-mail" ||
    task === "bulk-mail-jobs" ||
    task === "importance-backfill"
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

const managedTasks = new Set<MailMaintenanceDispatch["task"]>([
  "send-recovery",
  "raw-object-cleanup",
  "rate-limit-retention",
  "compose-retention",
  "managed-rules",
  "code-retention",
  "bootstrap-managed-search",
]);

export const isMaintenanceTaskEnabled = (
  task: MailMaintenanceDispatch["task"]
) => {
  if (serverEnv.QUIETER_SELF_HOSTED !== true) {
    return true;
  }
  if (serverEnv.QUIETER_SELF_HOST_MANAGED !== true) {
    return false;
  }
  if (task === "billing-recovery" || task === "account-deadlines") {
    return serverEnv.QUIETER_SELF_HOST_BUSINESS === true;
  }
  return (
    managedTasks.has(task) ||
    (task === "imap-session-retention" &&
      serverEnv.IMAP_ACCESS_PAUSED === false)
  );
};

export const searchEnrollmentIntervalMs = 5 * 60_000;
export const mailRetentionIntervalMs = 60 * 60_000;

export const wakeMaintenance = async (
  env: Pick<Env, "MailMaintenanceScheduler">,
  dispatch: MailMaintenanceDispatch
) => {
  if (!isMaintenanceTaskEnabled(dispatch.task)) {
    return;
  }
  const identity = JSON.stringify([dispatch.task, dispatch.scopeKey]);
  await retryDurableObject(async () => {
    await env.MailMaintenanceScheduler.getByName(identity).wake(dispatch);
  });
};

export const wakeSearchEnrollment = async (env: Env) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "local") {
    await wakeMaintenance(env, {
      dueAt: Date.now() + searchEnrollmentIntervalMs,
      scopeKey: "global",
      task: "semantic-index-enroll",
    });
  }
};

/**
 * Enrollment registers the global tasks once. A task added later that keeps
 * itself running needs this to start, and to start again after it was lost.
 */
export const wakeRecurringTasks = async (env: Env) => {
  await wakeSearchEnrollment(env);
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "local") {
    await wakeMaintenance(env, {
      dueAt: Date.now() + 60_000,
      scopeKey: "global",
      task: "account-deadlines",
    });
    await wakeMaintenance(env, {
      dueAt: Date.now() + mailRetentionIntervalMs,
      scopeKey: "global",
      task: "mail-retention",
    });
  }
};

export const wakeDueBulkMailboxes = async (env: Env) => {
  const { listDueBulkMailboxes } = await import("@quieter/orpc/mail-bulk-jobs");
  const mailboxIds = await listDueBulkMailboxes();
  await Promise.all(
    mailboxIds.map(async (scopeKey) => {
      await wakeMaintenance(env, { scopeKey, task: "bulk-mail-jobs" });
    })
  );
  return { mailboxesScheduled: mailboxIds.length };
};
