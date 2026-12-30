import { COMPATIBILITY_DATE } from "@quieter/cloudflare/compatibility-date";

import type { createAppDatabase } from "./database";
import {
  cloudflareWorkerBuild,
  cloudflareWorkerObservability,
  gmailLiveEnvironment,
} from "./runtime";
import {
  getDeploymentGuardBindings,
  requireSecretBinding,
  requireSecretResource,
} from "./secrets";
import {
  appOrigin,
  deploymentEnvironment,
  getEnvironmentValue,
  mailUpdatesDomain,
  stage,
  staging,
} from "./stage";
import type { SecretBindings, SecretResources } from "./types";

export const createMailUpdateResources = (
  secretBindings: SecretBindings,
  secretResources: SecretResources,
  appDatabase: ReturnType<typeof createAppDatabase>,
  mailDispatchUrl: string
) => {
  const user = new sst.cloudflare.DurableObject("MailLiveUser", {
    className: "MailLiveUser",
  });
  const reminders = new sst.cloudflare.DurableObject("ReminderMailbox", {
    className: "ReminderMailbox",
  });
  const scheduledSends = new sst.cloudflare.DurableObject("ScheduledSend", {
    className: "ScheduledSend",
  });
  const snoozes = new sst.cloudflare.DurableObject("MailSnooze", {
    className: "MailSnooze",
  });
  const worker = new sst.cloudflare.Worker("MailUpdatesWorker", {
    build: cloudflareWorkerBuild,
    compatibility: {
      date: COMPATIBILITY_DATE,
      flags: [
        "nodejs_compat",
        ...(staging ? ["global_fetch_strictly_public"] : []),
      ],
    },
    domain: mailUpdatesDomain,
    environment: {
      ...gmailLiveEnvironment,
      BETTER_AUTH_URL: appOrigin,
      MAIL_DISPATCH_URL: mailDispatchUrl,
      MAIL_UPDATES_URL: `wss://${mailUpdatesDomain}/mail/live`,
      QUIETER_DEPLOYMENT_ENV: deploymentEnvironment,
      QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED: getEnvironmentValue(
        "QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED",
        "false"
      ),
      SENTRY_ENVIRONMENT: stage,
    },
    handler: "packages/cloudflare/src/mail-update-worker.ts",
    link: [
      user,
      reminders,
      scheduledSends,
      snoozes,
      appDatabase,
      requireSecretResource(secretResources, "GMAIL_LIVE_SYNC_TOKEN_SECRET"),
      requireSecretBinding(secretBindings, "GMAIL_LIVE_SYNC_TOKEN_SECRET"),
      requireSecretResource(secretResources, "SENTRY_DSN"),
      requireSecretBinding(secretBindings, "SENTRY_DSN"),
      ...getDeploymentGuardBindings(secretBindings),
      ...(staging
        ? [requireSecretBinding(secretBindings, "QUIETER_GMAIL_LIVE_SECRET")]
        : []),
    ],
    migrations: [
      { newSqliteClasses: [user.className], tag: "v1" },
      { newSqliteClasses: [reminders.className], tag: "reminders-v1" },
      {
        newSqliteClasses: [scheduledSends.className],
        tag: "scheduled-send-v1",
      },
      { newSqliteClasses: [snoozes.className], tag: "mail-snooze-v1" },
    ],
    transform: {
      worker(args) {
        args.observability = {
          ...cloudflareWorkerObservability,
          logs: {
            ...cloudflareWorkerObservability.logs,
            invocationLogs: false,
          },
        };
      },
    },
    url: true,
  });
  return {
    reminders,
    scheduledSends,
    snoozes,
    url: worker.url.apply(() => `wss://${mailUpdatesDomain}/mail/live`),
    user,
    worker,
  };
};
