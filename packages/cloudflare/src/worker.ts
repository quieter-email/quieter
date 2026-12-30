import { GMAIL_MAILBOX_WAKE_PATH } from "@quieter/mail/updates";

import { processGmailQueue, sendGmailProcessingJob } from "./gmail-processing";
import { handleMailUpdates } from "./mail-updates";
import { withSentryReporting } from "./worker-runtime";
import {
  handlePubSub,
  readGmailMailboxWake,
  requestErrorResponse,
} from "./worker-utils";

export { GmailLiveSyncMailboxV2 } from "./gmail-live-sync-mailbox";
export { signaturesMatch } from "./worker-utils";

export default withSentryReporting({
  async fetch(request: Request, env: Env, ctx?: ExecutionContext) {
    const route = new URL(request.url).pathname;
    try {
      if (route.startsWith("/mail/")) {
        return await handleMailUpdates(request, env, ctx);
      }
      if (route === GMAIL_MAILBOX_WAKE_PATH && request.method === "POST") {
        const wake = await readGmailMailboxWake(request, env);
        if (wake instanceof Response) {
          return wake;
        }
        const { kind, mailboxId } = wake;
        const decision = await sendGmailProcessingJob(
          env,
          kind === "sync"
            ? { kind: "maintain", mailboxId }
            : { kind: "automation", mailboxId, tasks: [kind] }
        );
        return new Response(null, {
          status: decision.action === "ack" ? 204 : 503,
        });
      }
      if (route === "/gmail/pubsub" && request.method === "POST") {
        return await handlePubSub(request, env);
      }
      return new Response(null, { status: 404 });
    } catch (error) {
      return requestErrorResponse(error, route);
    }
  },
  queue: processGmailQueue,
} satisfies ExportedHandler<Env>);

export { MailLiveUser } from "./mail-live-user";
export { MailSnooze } from "./mail-snooze";
export { ReminderMailbox } from "./reminder-mailbox";
export { ScheduledSend } from "./scheduled-send";
