import { COMPATIBILITY_DATE } from "@quieter/cloudflare/compatibility-date";
import {
  parseSelfHostDatabaseUrl,
  selfHostBillingEnvironment,
} from "@quieter/env/self-host";
import type { SelfHostDeployment } from "@quieter/env/self-host";
import { selfHostSecretNames } from "@quieter/env/sst-secrets";

import {
  createSelfHostGmail,
  selfHostGmailEnvironment,
} from "./self-host-gmail";
import type { SecretResources, SstLinkable } from "./types";
import { webSitePath, WebTanStackStart } from "./web-tanstack";

const workerBuild = {
  esbuild: {
    external: ["cloudflare:sockets"],
  },
};

const createSelfHostDatabase = (
  config: SelfHostDeployment,
  database: sst.Secret
) => {
  const password = database.value.apply((value) =>
    decodeURIComponent(
      parseSelfHostDatabaseUrl(value, config, "runtime").password
    )
  );
  return new sst.cloudflare.Hyperdrive(
    "AppDatabaseV2",
    {
      accountId: config.accountId,
      caching: false,
      mtls: { caCertificateId: config.caCertificateId, sslmode: "verify-full" },
      origin: {
        database: config.databaseName,
        host: config.databaseHost,
        password,
        port: 5432,
        scheme: "postgres",
        user: config.runtimeUsername,
      },
      transform: {
        hyperdrive(args) {
          args.name = `${config.prefix}-database`;
        },
      },
    },
    { protect: true }
  );
};

export const createSelfHostInfrastructure = async (
  config: SelfHostDeployment
) => {
  const database = new sst.Secret(selfHostSecretNames.DATABASE_URL);
  const appDatabase = createSelfHostDatabase(config, database);
  const secretResources: SecretResources = { DATABASE_URL: database };
  const { managed } = config;
  const bindings: Partial<
    Record<keyof typeof selfHostSecretNames, SstLinkable>
  > = {};
  let liveSecret: sst.Secret | undefined;
  for (const name of config.secretNames) {
    if (name === "DATABASE_URL") {
      continue;
    }
    const secret = new sst.Secret(selfHostSecretNames[name]);
    if (
      name !== "QUIETER_SELF_HOST_OWNER_EMAIL" &&
      name !== "QUIETER_SELF_HOST_ALLOWED_EMAILS"
    ) {
      secretResources[name] = secret;
    }
    if (name === "MAIL_INGEST_TOKEN") {
      continue;
    }
    if (name === "GMAIL_LIVE_SYNC_TOKEN_SECRET") {
      liveSecret = secret;
    }
    bindings[name] = new sst.Linkable(name, {
      include: [
        sst.cloudflare.binding({
          properties: { text: secret.value },
          type: "secretTextBindings",
        }),
      ],
      properties: {},
    });
  }
  const { business } = config;
  const live = config.gmailLive && selfHostGmailEnvironment(config.gmailLive);
  const environment = {
    ...selfHostBillingEnvironment(config),
    BETTER_AUTH_APP_NAME: business?.brand ?? "quieter",
    QUIETER_SELF_HOST_DESKTOP: String(Boolean(business?.desktop)),
    VITE_QUIETER_SELF_HOST_BUSINESS: String(Boolean(business)),
    ...(business && {
      VITE_QUIETER_BRAND: business.brand,
      VITE_QUIETER_PRIVACY_URL: business.privacyUrl,
      VITE_QUIETER_SITE_URL: business.siteUrl,
      VITE_QUIETER_SUPPORT_EMAIL: business.supportEmail,
      VITE_QUIETER_TERMS_URL: business.termsUrl,
    }),
    BETTER_AUTH_TRUSTED_ORIGINS: config.origin,
    BETTER_AUTH_URL: config.origin,
    GMAIL_BODY_STORAGE_ENABLED: "false",
    IMAP_ACCESS_PAUSED: String(!managed?.imapDomain),
    ...(managed?.imapDomain && { IMAP_HOST: managed.imapDomain }),
    NODE_ENV: "production",
    QUIETER_AGENT_INBOXES_ENABLED: "false",
    ...(config.authMailDomain && {
      QUIETER_MAIL_API_URL: `https://${config.authMailDomain}`,
    }),
    QUIETER_AUTH_MAIL_MODE: "api",
    QUIETER_AUTH_MAIL_SENDER: business?.sender ?? `auth@${config.domain}`,
    QUIETER_BUILD_ID: config.buildId,
    QUIETER_DEPLOYMENT_ENV: "production",
    QUIETER_GMAIL_AI_AUTOMATION_ENABLED: "false",
    QUIETER_GMAIL_EVENTS_ENABLED: "false",
    QUIETER_GMAIL_MAILBOX_LANES: "false",
    QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED: String(Boolean(managed)),
    QUIETER_PREVIEW_PERSONAS_ENABLED: "false",
    QUIETER_SEARCH_ENGINE: config.searchEngine,
    QUIETER_SELF_HOSTED: "true",
    QUIETER_SELF_HOST_MANAGED: String(Boolean(managed)),
    VITE_QUIETER_SELF_HOST_MANAGED: String(Boolean(managed)),
    ...(managed && {
      QUIETER_SELF_HOST_MAIL_API_ORIGIN: `https://${managed.apiDomain}`,
      VITE_QUIETER_MAIL_API_ORIGIN: `https://${managed.apiDomain}`,
    }),
    QUIETER_SELF_HOST_DATABASE_NAME: config.databaseName,
    QUIETER_SELF_HOST_INSTALLATION: config.prefix,
    QUIETER_SELF_HOST_RUNTIME_ROLE: config.runtimeRole,
    VITE_LOGO_DEV_PUBLISHABLE_KEY: "",
    VITE_PUBLIC_POSTHOG_HOST: "",
    VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: "",
    VITE_QUIETER_LOCAL_TELEMETRY: "false",
    VITE_QUIETER_PREVIEW_PERSONAS_ENABLED: "false",
    VITE_QUIETER_SELF_HOSTED: "true",
    VITE_QUIETER_SELF_HOST_AUTH_MAIL: String(Boolean(config.authMailDomain)),
    VITE_QUIETER_SELF_HOST_GMAIL: String(config.gmail),
    VITE_QUIETER_SELF_HOST_LIVE: String(Boolean(live ?? managed)),
    ...live,
    VITE_SENTRY_DSN: "",
  } as const;

  const mailModule = managed ? await import("./self-host-managed") : undefined;
  const mail =
    mailModule && liveSecret
      ? await mailModule.createSelfHostManaged({
          appDatabase,
          bindings,
          config,
          environment,
          liveSecret,
          secretResources,
        })
      : undefined;

  if (config.gmailLive && liveSecret) {
    createSelfHostGmail(
      config,
      appDatabase,
      bindings,
      liveSecret,
      mail?.outputs.mailUpdates
    );
  }

  $util.runtime.registerStackTransformation(({ name, opts, props, type }) =>
    type === "command:local:Command" && name === "WebBuilder"
      ? {
          opts,
          props: {
            ...props,
            // The command provider inherits runner credentials without tracking them.
            environment: $util
              .output(props.environment)
              .apply((values: Record<string, string>) => ({
                ...Object.fromEntries(
                  Object.entries(values).filter(
                    ([key]) =>
                      Object.hasOwn(environment, key) ||
                      key === "SST" ||
                      key === "SST_WRANGLER_PATH" ||
                      key === "QUIETER_BUILD_ID" ||
                      key.startsWith("SST_RESOURCE_")
                  )
                ),
                SENTRY_AUTH_TOKEN: "",
              })),
          },
        }
      : undefined
  );

  const scriptName = `${config.prefix}-web`;
  const web = new WebTanStackStart("Web", {
    accountId: config.accountId,
    buildCommand: "vp run build",
    dev: false,
    environment,
    path: webSitePath,
    transform: {
      server(args) {
        // Site links are serialized into Wrangler config. Only the deployed Worker gets secrets.
        args.link = [
          appDatabase,
          ...Object.values(bindings),
          ...(mail ? [mail.webAwsPermissions] : []),
        ];
        if (mail) {
          args.environment = $util
            .output(args.environment ?? {})
            .apply((values) => ({ ...values, ...mail.webEnvironment }));
        }
        args.build = workerBuild;
        args.compatibility = {
          date: COMPATIBILITY_DATE,
          flags: ["nodejs_compat", "global_fetch_strictly_public"],
        };
        args.url = false;
        args.transform = {
          worker(workerArgs) {
            workerArgs.observability = { enabled: false };
            workerArgs.scriptName = scriptName;
            if (mail) {
              workerArgs.bindings = $util
                .output(workerArgs.bindings ?? [])
                .apply((values) => [
                  ...values,
                  {
                    name: "MailApi",
                    service: mail.outputs.mailApi,
                    type: "service" as const,
                  },
                ]);
            }
          },
        };
      },
    },
  });

  const { server } = web.nodes;
  if (server === undefined) {
    throw new Error("The self-hosted web Worker was not created.");
  }

  const customDomain = new cloudflare.WorkersCustomDomain("WebDomain", {
    accountId: config.accountId,
    hostname: config.domain,
    service: server.nodes.worker.scriptName,
    zoneId: config.zoneId,
  });

  return {
    ...mail?.outputs,
    buildId: config.buildId,
    domain: customDomain.hostname,
    hyperdriveId: appDatabase.id,
    hyperdriveName: appDatabase.name,
    stage: $app.stage,
    webUrl: $util.interpolate`https://${customDomain.hostname}`,
    webWorker: server.nodes.worker.scriptName,
  };
};
