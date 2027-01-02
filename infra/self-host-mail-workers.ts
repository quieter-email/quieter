import { COMPATIBILITY_DATE } from "@quieter/cloudflare/compatibility-date";
import { selfHostBillingEnvironment } from "@quieter/env/self-host";
import type { SelfHostDeployment } from "@quieter/env/self-host";
import type { selfHostSecretNames } from "@quieter/env/sst-secrets";

import type { SstLinkable } from "./types";

export const createSelfHostMailWorkers = (input: {
  appDatabase: sst.cloudflare.Hyperdrive;
  bindings: Partial<Record<keyof typeof selfHostSecretNames, SstLinkable>>;
  config: SelfHostDeployment;
  environment: Record<string, $util.Input<string>>;
  liveSecret: sst.Secret;
  mailSendResources: string[];
}) => {
  const { appDatabase, config, liveSecret } = input;
  const { accountId, managed, prefix, zoneId } = config;
  if (!managed) {
    throw new Error("Missing self-hosted mail settings.");
  }

  const binding = (name: keyof typeof selfHostSecretNames) => {
    const link = input.bindings[name];
    if (!link) {
      throw new Error(`Missing managed mail binding ${name}.`);
    }
    return link;
  };
  const shared = {
    accountId,
    build: {
      esbuild: {
        conditions: ["workerd", "worker", "module", "node"],
        external: ["cloudflare:sockets"],
        mainFields: ["module", "main"],
      },
    },
    compatibility: {
      date: COMPATIBILITY_DATE,
      flags: ["nodejs_compat", "global_fetch_strictly_public"],
    },
    environment: {
      ...selfHostBillingEnvironment(config),
      ...Object.fromEntries(
        Object.entries(input.environment).filter(([key]) =>
          [
            "AWS_REGION",
            "BETTER_AUTH_APP_NAME",
            "BETTER_AUTH_URL",
            "IMAP_ACCESS_PAUSED",
            "MAIL_DISPATCH_URL",
            "MAIL_UPDATES_URL",
            "NODE_ENV",
            "QUIETER_AUTH_MAIL_SENDER",
            "QUIETER_DEPLOYMENT_ENV",
            "QUIETER_GMAIL_AI_AUTOMATION_ENABLED",
            "QUIETER_MAIL_API_URL",
            "QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED",
            "QUIETER_SEARCH_ENGINE",
            "QUIETER_SELF_HOSTED",
            "QUIETER_SELF_HOST_DATABASE_NAME",
            "QUIETER_SELF_HOST_INSTALLATION",
            "QUIETER_SELF_HOST_MAIL_API_ORIGIN",
            "QUIETER_SELF_HOST_MANAGED",
            "QUIETER_SELF_HOST_RUNTIME_ROLE",
            "R2_ACCOUNT_ID",
            "R2_BUCKET",
            "R2_ENDPOINT",
            "SES_CONFIGURATION_SET_NAME",
          ].includes(key)
        )
      ),
    },
    url: false,
  };
  const links = [appDatabase, binding("GMAIL_LIVE_SYNC_TOKEN_SECRET")];
  const storage = [
    binding("R2_ACCESS_KEY_ID"),
    binding("R2_SECRET_ACCESS_KEY"),
  ];
  const user = new sst.cloudflare.DurableObject("MailLiveUser", {
    className: "MailLiveUser",
  });
  const updates = new sst.cloudflare.Worker("MU", {
    ...shared,
    handler: "packages/cloudflare/src/mail-update-worker.ts",
    link: [...links, user, liveSecret],
    migrations: [{ newSqliteClasses: [user.className], tag: "updates-v1" }],
    transform: {
      worker(args) {
        if (args.scriptName !== `quieter-self-host-${prefix}-muscript`) {
          throw new Error("Unexpected operator updates Worker name.");
        }
        args.observability = { enabled: false };
      },
    },
  });
  const mailUpdates = updates.nodes.worker.scriptName;

  const scheduler = new sst.cloudflare.DurableObject(
    "MailMaintenanceScheduler",
    {
      className: "MailMaintenanceScheduler",
    }
  );
  const maintenance = new sst.cloudflare.Worker("MM", {
    ...shared,
    handler: "packages/cloudflare/src/mail-maintenance-worker.ts",
    link: [
      ...links,
      ...storage,
      scheduler,
      ...(config.business
        ? [binding("POLAR_ACCESS_TOKEN"), binding("QUIETER_MAIL_API_KEY")]
        : []),
    ],
    migrations: [
      { newSqliteClasses: [scheduler.className], tag: "maintenance-v1" },
    ],
    transform: {
      worker(args) {
        if (args.scriptName !== `quieter-self-host-${prefix}-mmscript`) {
          throw new Error("Unexpected operator maintenance Worker name.");
        }
        args.observability = { enabled: false };
      },
    },
  });
  const mailMaintenance = maintenance.nodes.worker.scriptName;
  void new cloudflare.WorkersScriptSubdomain(
    "MailMaintenancePrivateUrls",
    {
      accountId,
      enabled: false,
      previewsEnabled: false,
      scriptName: mailMaintenance,
    },
    { dependsOn: [maintenance] }
  );

  const repair = new sst.cloudflare.Queue("MailDispatchRepairQueue", {
    accountId,
    transform: {
      queue(args) {
        args.queueName = `${prefix}-repair`;
      },
    },
  });
  const dead = new sst.cloudflare.Queue("MailDispatchRepairDead", {
    accountId,
    transform: {
      queue(args) {
        args.queueName = `${prefix}-repair-dead`;
      },
    },
  });
  const dispatch = new sst.cloudflare.Worker("MailDispatchWorker", {
    ...shared,
    handler: "packages/cloudflare/src/mail-dispatch-worker.ts",
    link: [...links, user, liveSecret, repair],
    transform: {
      worker(args) {
        args.scriptName = `${prefix}-dispatch`;
        args.observability = { enabled: false };
        args.bindings = $util
          .all([args.bindings, mailUpdates, mailMaintenance])
          .apply(([bindings, updatesScript, maintenanceScript]) => [
            ...(bindings ?? []).map((item) =>
              item.name === "MailLiveUser"
                ? { ...item, scriptName: updatesScript }
                : item
            ),
            {
              name: "MAIL_MAINTENANCE",
              service: maintenanceScript,
              type: "service",
            },
          ]);
      },
    },
  });
  const mailDispatch = dispatch.nodes.worker.scriptName;
  void new cloudflare.QueueConsumer("MailDispatchRepairConsumer", {
    accountId,
    deadLetterQueue: dead.nodes.queue.queueName,
    queueId: repair.id,
    scriptName: mailDispatch,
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
    accountId,
    schedules: [{ cron: "*/5 * * * *" }],
    scriptName: mailDispatch,
  });

  const send = new sst.Linkable("MailApiAwsPermissions", {
    include: [
      {
        actions: ["ses:SendEmail", "ses:SendRawEmail"],
        resources: input.mailSendResources,
        type: "aws.permission",
      },
    ],
    properties: {},
  });
  const api = new sst.cloudflare.Worker("MailApi", {
    ...shared,
    handler: "packages/cloudflare/src/mail-api-worker.ts",
    link: [
      ...links,
      ...storage,
      send,
      binding("BETTER_AUTH_SECRET"),
      ...(config.business ? [binding("POLAR_ACCESS_TOKEN")] : []),
      binding("QUIETER_SELF_HOST_OWNER_EMAIL"),
      binding("QUIETER_SELF_HOST_ALLOWED_EMAILS"),
    ],
    transform: {
      worker(args) {
        args.scriptName = `${prefix}-api`;
        args.observability = { enabled: false };
      },
    },
  });
  const mailApi = api.nodes.worker.scriptName;

  for (const [name, hostname, service] of [
    ["MailApiDomain", managed.apiDomain, mailApi],
    ["MailUpdatesDomain", managed.liveDomain, mailUpdates],
    ["MailDispatchDomain", managed.dispatchDomain, mailDispatch],
  ] as const) {
    void new cloudflare.WorkersCustomDomain(name, {
      accountId,
      hostname,
      service,
      zoneId,
    });
  }
  return { mailApi, mailDispatch, mailMaintenance, mailUpdates };
};
