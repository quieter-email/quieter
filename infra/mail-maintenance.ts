import { COMPATIBILITY_DATE } from "@quieter/cloudflare/compatibility-date";

import type { createAppDatabase } from "./database";
import type { createGmailResources } from "./gmail";
import {
  cloudflareWorkerBuild,
  cloudflareWorkerObservability,
} from "./runtime";
import type { DeploymentContext } from "./runtime";
import { getDeploymentGuardBindings, requireSecretBinding } from "./secrets";
import { appOrigin, getEnvironmentValue, production, staging } from "./stage";
import type { SecretBindings } from "./types";

export const createMailMaintenanceResources = (
  context: DeploymentContext,
  secretBindings: SecretBindings,
  appDatabase: ReturnType<typeof createAppDatabase>,
  updatesUrl: $util.Input<string>,
  gmail: Pick<
    ReturnType<typeof createGmailResources>,
    "processingWorker" | "projectQuota"
  >
) => {
  const sentryDsnBinding = requireSecretBinding(secretBindings, "SENTRY_DSN");
  const eventsEnabled =
    context.env.QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED === true;
  const scheduler = new sst.cloudflare.DurableObject(
    "MailMaintenanceScheduler",
    {
      className: "MailMaintenanceScheduler",
    }
  );
  const gmailProcessingScript = gmail.processingWorker?.nodes.worker.scriptName;
  const worker = new sst.cloudflare.Worker("MailMaintenanceHandler", {
    build: {
      esbuild: {
        ...cloudflareWorkerBuild.esbuild,
        // SST bundles for Node; browser exports mix AWS SDK stubs with Node runtimeConfig.
        conditions: ["workerd", "worker", "module", "node"],
      },
    },
    compatibility: {
      date: COMPATIBILITY_DATE,
      flags: ["nodejs_compat", "global_fetch_strictly_public"],
    },
    environment: {
      ...context.billingEnvironment,
      ...context.gmailLiveEnvironment,
      ...context.releaseEnvironment,
      BETTER_AUTH_URL: appOrigin,
      GMAIL_BODY_STORAGE_ENABLED: String(
        context.env.GMAIL_BODY_STORAGE_ENABLED ?? false
      ),
      MAIL_UPDATES_URL: updatesUrl,
      QUIETER_AUTH_MAIL_SENDER: getEnvironmentValue(
        "QUIETER_AUTH_MAIL_SENDER",
        "auth@quieter.email"
      ),
      QUIETER_GMAIL_AI_AUTOMATION_ENABLED: context.mailAutomationAiEnabled,
      QUIETER_GMAIL_BACKGROUND_QUOTA_UNITS_PER_MINUTE: String(
        context.env.QUIETER_GMAIL_BACKGROUND_QUOTA_UNITS_PER_MINUTE
      ),
      QUIETER_GMAIL_MAILBOX_LANES: String(context.gmailPubSubEnabled),
      QUIETER_MAIL_API_URL: `${appOrigin}/api/send`,
      QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED: String(eventsEnabled),
      R2_ACCOUNT_ID: context.env.R2_ACCOUNT_ID ?? "",
      R2_BUCKET: context.env.R2_BUCKET ?? "",
      R2_ENDPOINT: context.env.R2_ENDPOINT ?? "",
      SENTRY_ENVIRONMENT: context.sentryEnvironment.SENTRY_ENVIRONMENT,
    },
    handler: "packages/cloudflare/src/mail-maintenance-worker.ts",
    link: [
      scheduler,
      gmail.projectQuota,
      appDatabase,
      sentryDsnBinding,
      ...(staging
        ? [requireSecretBinding(secretBindings, "QUIETER_GMAIL_LIVE_SECRET")]
        : []),
      ...(production || staging
        ? [requireSecretBinding(secretBindings, "AGENT_WEBHOOK_ENCRYPTION_KEY")]
        : []),
      ...(
        [
          "GMAIL_LIVE_SYNC_TOKEN_SECRET",
          "CONNECTOR_TOKEN_ENCRYPTION_KEY",
          "LINEAR_CLIENT_ID",
          "LINEAR_CLIENT_SECRET",
          "NOTION_CLIENT_ID",
          "NOTION_CLIENT_SECRET",
          "TODOIST_CLIENT_ID",
          "TODOIST_CLIENT_SECRET",
          "CLICKUP_CLIENT_ID",
          "CLICKUP_CLIENT_SECRET",
          "MICROSOFT_CLIENT_ID",
          "MICROSOFT_CLIENT_SECRET",
          "POLAR_ACCESS_TOKEN",
          "QUIETER_MAIL_API_KEY",
          "OPENROUTER_API_KEY",
          "OPENROUTER_STRICT_API_KEY",
          "QUIETER_BACKGROUND_MODEL",
          "GMAIL_TOKEN_ENCRYPTION_KEY",
          "GMAIL_BODY_ENCRYPTION_KEY",
          "GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT",
          "GOOGLE_GMAIL_CLIENT_ID",
          "GOOGLE_GMAIL_CLIENT_SECRET",
          "R2_ACCESS_KEY_ID",
          "R2_SECRET_ACCESS_KEY",
        ] as const
      ).map((name) => requireSecretBinding(secretBindings, name)),
      ...getDeploymentGuardBindings(secretBindings),
    ],
    migrations: [
      { newSqliteClasses: [scheduler.className], tag: "maintenance-v1" },
      {
        newSqliteClasses: [gmail.projectQuota.className],
        tag: "maintenance-gmail-quota-v1",
      },
    ],
    transform: {
      worker(args) {
        args.bindings = $util
          .all([args.bindings, gmailProcessingScript])
          .apply(([bindings, scriptName]) =>
            (bindings ?? []).map((binding) =>
              binding.name === "GmailProjectQuota" && scriptName !== undefined
                ? { ...binding, scriptName }
                : binding
            )
          );
        args.observability = cloudflareWorkerObservability;
      },
    },
    url: false,
  });
  const { scriptName } = worker.nodes.worker;
  const accountId = worker.nodes.worker.accountId.apply((id) => {
    if (id === undefined) {
      throw new Error("Mail maintenance worker is missing its account ID.");
    }
    return id;
  });
  const privateUrls = new cloudflare.WorkersScriptSubdomain(
    "MailMaintenancePrivateUrls",
    {
      accountId,
      enabled: false,
      previewsEnabled: false,
      scriptName,
    },
    { dependsOn: [worker] }
  );
  const fallbackTrigger = eventsEnabled
    ? undefined
    : new cloudflare.WorkersCronTrigger(
        "MailMaintenanceFallbackTrigger",
        {
          accountId,
          schedules: [{ cron: "* * * * *" }],
          scriptName,
        },
        {
          aliases: [
            {
              name: "MailMaintenanceTrigger",
              parent: $util.createUrn("MailMaintenance", "sst:cloudflare:Cron"),
            },
          ],
        }
      );
  return { fallbackTrigger, privateUrls, worker };
};
