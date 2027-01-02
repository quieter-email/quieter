import { withRequestDatabaseClient } from "@quieter/database/client";
import { GMAIL_MAILBOX_WAKE_PATH } from "@quieter/mail/updates";
import { claimGmailSchedulerRepairs } from "@quieter/orpc/gmail-pubsub";

import { acceptGmailJob } from "./gmail-accept-job";
import { executeGmailMailboxDispatch } from "./gmail-mailbox-executor";
import { handleMailUpdates } from "./mail-updates";
import { withSentryReporting } from "./worker-runtime";
import {
  handlePubSub,
  readGmailMailboxWake,
  requestErrorResponse,
} from "./worker-utils";

export { GmailMailboxScheduler } from "./gmail-mailbox-scheduler";
export { GmailProjectQuota } from "./gmail-project-quota";
export { MailLiveUser } from "./mail-live-user";

export default withSentryReporting({
  async fetch(request, env, ctx) {
    const route = new URL(request.url).pathname;
    try {
      if (route === "/mail/live" || route === "/mail/events") {
        return await handleMailUpdates(request, env, ctx);
      }
      if (route === "/gmail/pubsub" && request.method === "POST") {
        return await handlePubSub(request, env, async (notification) => {
          await acceptGmailJob(
            { ...notification, notificationReceivedAt: Date.now() },
            env
          );
        });
      }
      if (route === GMAIL_MAILBOX_WAKE_PATH && request.method === "POST") {
        const wake = await readGmailMailboxWake(request, env);
        if (wake instanceof Response) {
          return wake;
        }
        if (wake.kind !== "sync") {
          return new Response(null, { status: 403 });
        }
        await acceptGmailJob(
          { kind: "maintain", mailboxId: wake.mailboxId },
          env
        );
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 404 });
    } catch (error) {
      return requestErrorResponse(error, route);
    }
  },
  queue: executeGmailMailboxDispatch,
  async scheduled(_event, env) {
    const repairs = await withRequestDatabaseClient(
      async () => await claimGmailSchedulerRepairs(25)
    );
    await Promise.all(
      repairs.map(async ({ mailboxId }) => {
        await acceptGmailJob({ kind: "maintain", mailboxId }, env);
      })
    );
  },
} satisfies ExportedHandler<Env>);
