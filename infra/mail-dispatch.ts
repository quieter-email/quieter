import { COMPATIBILITY_DATE } from "@quieter/cloudflare/compatibility-date";

import type { createAppDatabase } from "./database";
import type { createMailUpdateResources } from "./mail-updates";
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
  deploymentEnvironment,
  hosted,
  hostedZone,
  mailDispatchDomain,
  sentryEnvironment,
  staging,
} from "./stage";
import type { SecretBindings, SecretResources } from "./types";

export const createMailDispatchWorker = (input: {
  appDatabase: ReturnType<typeof createAppDatabase>;
  gmailProcessor: sst.cloudflare.Worker | undefined;
  maintenanceScript: $util.Output<string>;
  requireTls13: boolean;
  secretBindings: SecretBindings;
  secretResources: SecretResources;
  updates: ReturnType<typeof createMailUpdateResources>;
}) => {
  const repairQueue = new sst.cloudflare.Queue("MailDispatchRepairQueue");
  const worker = new sst.cloudflare.Worker("MailDispatchWorker", {
    build: cloudflareWorkerBuild,
    compatibility: {
      date: COMPATIBILITY_DATE,
      flags: [
        "nodejs_compat",
        ...(staging ? ["global_fetch_strictly_public"] : []),
      ],
    },
    domain: mailDispatchDomain,
    environment: {
      ...gmailLiveEnvironment,
      QUIETER_DEPLOYMENT_ENV: deploymentEnvironment,
      SENTRY_ENVIRONMENT: sentryEnvironment,
    },
    handler: "packages/cloudflare/src/mail-dispatch-worker.ts",
    link: [
      input.appDatabase,
      input.updates.user,
      repairQueue,
      ...(input.gmailProcessor === undefined ? [] : [input.gmailProcessor]),
      requireSecretBinding(input.secretBindings, "SENTRY_DSN"),
      ...getDeploymentGuardBindings(input.secretBindings),
      ...(hosted
        ? [
            requireSecretBinding(
              input.secretBindings,
              "QUIETER_GMAIL_LIVE_SECRET"
            ),
          ]
        : []),
      requireSecretResource(
        input.secretResources,
        "GMAIL_LIVE_SYNC_TOKEN_SECRET"
      ),
    ],
    transform: {
      worker(args) {
        args.bindings = $util
          .all([
            args.bindings,
            input.updates.worker.nodes.worker.scriptName,
            input.maintenanceScript,
          ])
          .apply(([bindings, updatesScript, maintenanceScript]) => [
            ...(bindings ?? []).map((binding) =>
              binding.name === "MailLiveUser"
                ? { ...binding, scriptName: updatesScript }
                : binding
            ),
            {
              name: "MAIL_MAINTENANCE",
              service: maintenanceScript,
              type: "service",
            },
          ]);
        args.observability = cloudflareWorkerObservability;
      },
    },
    url: !hosted,
  });
  const { accountId, scriptName } = worker.nodes.worker;
  const workerAccountId = accountId.apply((id) => {
    if (id === undefined) {
      throw new Error("Mail dispatch Worker is missing its account ID.");
    }
    return id;
  });
  if (hosted && input.requireTls13) {
    const zoneId = cloudflare
      .getZonesOutput({
        account: { id: workerAccountId },
        name: hostedZone,
      })
      .results.apply((zones) => {
        const zone = zones.at(0);
        if (zones.length !== 1 || zone === undefined) {
          throw new Error(
            `Mail dispatch requires exactly one ${hostedZone} zone.`
          );
        }
        return zone.id;
      });
    // oxlint-disable-next-line no-new -- Declare the hostname's edge policy.
    new cloudflare.HostnameTlsSetting("MailDispatchMinimumTls", {
      hostname: mailDispatchDomain,
      settingId: "min_tls_version",
      value: "1.3",
      zoneId,
    });
  }
  // oxlint-disable-next-line no-new -- Register a consumer on the existing Worker.
  new cloudflare.QueueConsumer("MailDispatchRepairConsumer", {
    accountId: repairQueue.nodes.queue.accountId.apply((id) => {
      if (id === undefined) {
        throw new Error(
          "Mail dispatch repair queue is missing its account ID."
        );
      }
      return id;
    }),
    queueId: repairQueue.id,
    scriptName,
    settings: {
      batchSize: 1,
      maxConcurrency: 4,
      maxRetries: 3,
      maxWaitTimeMs: 0,
      retryDelay: 30,
    },
    type: "worker",
  });
  void new cloudflare.WorkersCronTrigger("MailDispatchRepair", {
    accountId: workerAccountId,
    schedules: [{ cron: "*/5 * * * *" }],
    scriptName,
  });
  return scriptName;
};
