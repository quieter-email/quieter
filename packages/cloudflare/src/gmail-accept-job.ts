import { withRequestDatabaseClient } from "@quieter/database/client";

import { gmailMailboxScheduler } from "./gmail-mailbox-scheduler";
import type { GmailJob } from "./gmail-processing-job";

export const acceptGmailJob = async (job: GmailJob, env: Env) => {
  const now = Date.now();
  if ("kind" in job && job.kind === "dispatch-wake") {
    await gmailMailboxScheduler(env, job.mailboxId).wake(
      job.mailboxId,
      Object.fromEntries(job.tasks.map((task) => [task, job.dueAt ?? now]))
    );
    return;
  }
  if ("kind" in job && job.kind === "work") {
    await gmailMailboxScheduler(env, job.mailboxId).wake(job.mailboxId, {
      [job.priority]: job.notBefore ?? now,
    });
    return;
  }
  if ("kind" in job && job.kind === "automation") {
    await gmailMailboxScheduler(env, job.mailboxId).wake(
      job.mailboxId,
      Object.fromEntries(job.tasks.map((task) => [task, now]))
    );
    return;
  }
  if ("kind" in job && job.kind === "maintain") {
    await gmailMailboxScheduler(env, job.mailboxId).wake(job.mailboxId, {
      sync: now,
    });
    return;
  }
  const notification = "kind" in job ? job.notification : job;
  const { findConnectedGmailMailbox } =
    await import("@quieter/orpc/gmail-pubsub");
  const account = await withRequestDatabaseClient(
    async () => await findConnectedGmailMailbox(notification.emailAddress)
  );
  if (account !== null) {
    await gmailMailboxScheduler(env, account.id).wake(
      account.id,
      { ...("kind" in job ? {} : { discover: now }), sync: now },
      "kind" in job
        ? undefined
        : {
            notificationReceivedAt: notification.notificationReceivedAt ?? now,
            observedHistoryId: notification.historyId,
          }
    );
  }
};
