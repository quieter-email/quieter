import { handleMailUpdates } from "./mail-updates";
import { requestErrorResponse } from "./request-error";
import { withSentryReporting } from "./worker-runtime";

export { MailLiveUser } from "./mail-live-user";
export { MailSnooze } from "./mail-snooze";
export { ReminderMailbox } from "./reminder-mailbox";
export { ScheduledSend } from "./scheduled-send";

export default withSentryReporting({
  async fetch(request, env, ctx) {
    try {
      return await handleMailUpdates(request, env, ctx);
    } catch (error) {
      return requestErrorResponse(error, "/mail");
    }
  },
} satisfies ExportedHandler<Env>);
