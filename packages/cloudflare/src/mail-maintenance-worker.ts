import { withRequestDatabaseClient } from "@quieter/database/client";
import { serverEnv } from "@quieter/env/server";
import { DurableObject } from "cloudflare:workers";

import { readBoundedJson } from "./bounded-json";
import { withDurableObjectReporting } from "./durable-object";
import {
  mailMaintenanceBootstrap,
  mailMaintenanceDispatchSchema,
  wakeDueBulkMailboxes,
  wakeMaintenance,
  wakeRecurringTasks,
} from "./mail-maintenance-dispatch";
import type { MailMaintenanceDispatch } from "./mail-maintenance-dispatch";
import { requestErrorResponse } from "./request-error";
import { reportWorkerError, withSentryReporting } from "./worker-runtime";

// Cloudflare refuses a worker that takes too long to start. Only load here what
// every request needs, and import the code of a task when it runs.
export { GmailProjectQuota } from "./gmail-project-quota";

type Pending = {
  cursor: string | null;
  dueAt: number | null;
  retries: number;
  scopeKey: string;
  task: MailMaintenanceDispatch["task"];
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
      const { runMailMaintenance } = await import("./mail-maintenance-tasks");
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
        await wakeRecurringTasks(this.env);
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
        const { retryPendingManagedAutoLabels } =
          await import("@quieter/orpc/managed-mail/ingestion");
        await withRequestDatabaseClient(retryPendingManagedAutoLabels);
      }
      return new Response(null, { status: 204 });
    }
    if (pathname === "/internal/maintenance/snoozes") {
      if (serverEnv.QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED === true) {
        const { reconcileMailSnoozes } =
          await import("@quieter/orpc/snooze/repair");
        await withRequestDatabaseClient(
          async () => await reconcileMailSnoozes({ limit: 20 })
        );
      }
      return new Response(null, { status: 204 });
    }
    if (pathname === "/internal/maintenance/older-mail") {
      const { listDueOlderMail } =
        await import("@quieter/orpc/mail-history-worker");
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
    const { runFallbackMaintenance } =
      await import("./mail-maintenance-fallback");
    await runFallbackMaintenance(env);
  },
} satisfies ExportedHandler<Env>);
