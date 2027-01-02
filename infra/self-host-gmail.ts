import { COMPATIBILITY_DATE } from "@quieter/cloudflare/compatibility-date";
import type { SelfHostDeployment } from "@quieter/env/self-host";
import type { selfHostSecretNames } from "@quieter/env/sst-secrets";

import type { SstLinkable } from "./types";

export const selfHostGmailEnvironment = (
  live: NonNullable<SelfHostDeployment["gmailLive"]>
) => ({
  GMAIL_LIVE_SYNC_URL: `wss://${live.domain}/mail/live`,
  GMAIL_PUBSUB_TOPIC: live.topic,
  MAIL_UPDATES_URL: `wss://${live.domain}/mail/live`,
  QUIETER_GMAIL_MAILBOX_LANES: "true",
});

export const createSelfHostGmail = (
  config: SelfHostDeployment,
  appDatabase: sst.cloudflare.Hyperdrive,
  bindings: Partial<Record<keyof typeof selfHostSecretNames, SstLinkable>>,
  liveSecret: sst.Secret,
  mailUpdates?: $util.Input<string>
) => {
  const { accountId, gmailLive: live } = config;
  if (!live) {
    throw new Error("Missing self-hosted Gmail live settings.");
  }

  const links = (
    [
      "GMAIL_LIVE_SYNC_TOKEN_SECRET",
      "GMAIL_TOKEN_ENCRYPTION_KEY",
      "GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT",
      "GOOGLE_GMAIL_CLIENT_ID",
      "GOOGLE_GMAIL_CLIENT_SECRET",
      "QUIETER_SELF_HOST_OWNER_EMAIL",
      "QUIETER_SELF_HOST_ALLOWED_EMAILS",
    ] as const
  ).map((name) => {
    const binding = bindings[name];
    if (!binding) {
      throw new Error(`Missing Gmail live binding ${name}.`);
    }
    return binding;
  });
  const environment = selfHostGmailEnvironment(live);
  const users =
    mailUpdates === undefined
      ? new sst.cloudflare.DurableObject("MailLiveUser", {
          className: "MailLiveUser",
        })
      : undefined;
  const scheduler = new sst.cloudflare.DurableObject("GmailMailboxScheduler", {
    className: "GmailMailboxScheduler",
  });
  const quota = new sst.cloudflare.DurableObject("GmailProjectQuota", {
    className: "GmailProjectQuota",
  });
  const queue = new sst.cloudflare.Queue("GmailMailboxFreshQueue0", {
    accountId,
    transform: {
      queue(args) {
        args.queueName = live.queueName;
      },
    },
  });
  const dead = new sst.cloudflare.Queue("GmailDeadLetterQueue", {
    accountId,
    transform: {
      queue(args) {
        args.queueName = live.deadLetterQueueName;
      },
    },
  });
  // SST uses the generated script name to look up Durable Object migration tags.
  const worker = new sst.cloudflare.Worker("GM", {
    accountId,
    build: {
      esbuild: {
        conditions: ["workerd", "worker", "module", "node"],
        external: ["cloudflare:sockets"],
      },
    },
    compatibility: {
      date: COMPATIBILITY_DATE,
      flags: ["nodejs_compat", "global_fetch_strictly_public"],
    },
    environment: {
      ...environment,
      BETTER_AUTH_URL: config.origin,
      GMAIL_BODY_STORAGE_ENABLED: "false",
      GMAIL_PUBSUB_PUSH_AUDIENCE: `https://${live.domain}/gmail/pubsub`,
      GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT: live.serviceAccount,
      GMAIL_PUBSUB_SUBSCRIPTION: live.subscription,
      NODE_ENV: "production",
      QUIETER_DEPLOYMENT_ENV: "production",
      QUIETER_GMAIL_AI_AUTOMATION_ENABLED: "false",
      QUIETER_GMAIL_EVENTS_ENABLED: "false",
      QUIETER_SEARCH_ENGINE: config.searchEngine,
      QUIETER_SELF_HOSTED: "true",
      QUIETER_SELF_HOST_BUSINESS: String(Boolean(config.business)),
      QUIETER_SELF_HOST_DATABASE_NAME: config.databaseName,
      QUIETER_SELF_HOST_INSTALLATION: config.prefix,
      QUIETER_SELF_HOST_MANAGED: String(Boolean(config.managed)),
      QUIETER_SELF_HOST_RUNTIME_ROLE: config.runtimeRole,
    },
    handler: "packages/cloudflare/src/self-host-gmail-worker.ts",
    link: [
      appDatabase,
      ...(users ? [users] : []),
      scheduler,
      quota,
      queue,
      liveSecret,
      ...links,
    ],
    migrations: [
      {
        newSqliteClasses: [
          ...(users ? [users.className] : []),
          scheduler.className,
          quota.className,
        ],
        tag: "gmail-v1",
      },
    ],
    transform: {
      worker(args) {
        if (args.scriptName !== live.workerName) {
          throw new Error("Unexpected operator Gmail Worker name.");
        }
        if (mailUpdates !== undefined) {
          args.bindings = $util
            .all([args.bindings, mailUpdates])
            .apply(([workerBindings, scriptName]) => [
              ...(workerBindings ?? []),
              {
                className: "MailLiveUser",
                name: "MailLiveUser",
                scriptName,
                type: "durable_object_namespace" as const,
              },
            ]);
        }
        args.limits = { cpuMs: 300_000 };
        args.observability = { enabled: false };
      },
    },
    url: false,
  });
  const { scriptName } = worker.nodes.worker;
  // oxlint-disable-next-line no-new -- SST registers the queue subscription during construction.
  new cloudflare.QueueConsumer("GmailDispatchConsumer", {
    accountId,
    deadLetterQueue: dead.nodes.queue.queueName,
    queueId: queue.id,
    scriptName,
    settings: { batchSize: 1, maxRetries: 8, maxWaitTimeMs: 0, retryDelay: 60 },
    type: "worker",
  });
  // oxlint-disable-next-line no-new -- Run the same scheduler repair sweep as hosted Gmail.
  new cloudflare.WorkersCronTrigger("GmailSchedulerRepair", {
    accountId,
    schedules: [{ cron: "* * * * *" }],
    scriptName,
  });
  // oxlint-disable-next-line no-new -- Bind only the explicitly verified hostname and zone.
  new cloudflare.WorkersCustomDomain("GmailLiveDomain", {
    accountId,
    hostname: live.domain,
    service: scriptName,
    zoneId: config.zoneId,
  });
};
