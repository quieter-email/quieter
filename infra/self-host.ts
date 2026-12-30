import { COMPATIBILITY_DATE } from "@quieter/cloudflare/compatibility-date";
import { parseSelfHostDatabaseUrl } from "@quieter/env/self-host";
import type { SelfHostDeployment } from "@quieter/env/self-host";
import { selfHostSecretNames } from "@quieter/env/sst-secrets";

import { createSelfHostGmail } from "./self-host-gmail";
import type { SstLinkable } from "./types";
import { webSitePath, WebTanStackStart } from "./web-tanstack";

const workerBuild = {
  esbuild: {
    external: ["cloudflare:sockets"],
  },
};

const createSelfHostDatabase = (config: SelfHostDeployment) => {
  const database = new sst.Secret(selfHostSecretNames.DATABASE_URL);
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

export const createSelfHostInfrastructure = (config: SelfHostDeployment) => {
  const appDatabase = createSelfHostDatabase(config);
  const bindings: Partial<
    Record<keyof typeof selfHostSecretNames, SstLinkable>
  > = {};
  let liveSecret: sst.Secret | undefined;
  for (const name of config.secretNames) {
    if (name === "DATABASE_URL") {
      continue;
    }
    const secret = new sst.Secret(selfHostSecretNames[name]);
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
  const live =
    config.gmailLive && liveSecret
      ? createSelfHostGmail(config, appDatabase, bindings, liveSecret)
      : undefined;
  const environment = {
    BETTER_AUTH_APP_NAME: "quieter",
    BETTER_AUTH_TRUSTED_ORIGINS: config.origin,
    BETTER_AUTH_URL: config.origin,
    GMAIL_BODY_STORAGE_ENABLED: "false",
    IMAP_ACCESS_PAUSED: "true",
    NODE_ENV: "production",
    POLAR_AUTO_TOP_UP_ENABLED: "false",
    QUIETER_AGENT_INBOXES_ENABLED: "false",
    ...(config.authMailDomain && {
      QUIETER_MAIL_API_URL: `https://${config.authMailDomain}`,
    }),
    QUIETER_AUTH_MAIL_MODE: "api",
    QUIETER_AUTH_MAIL_SENDER: `auth@${config.domain}`,
    QUIETER_BUILD_ID: config.buildId,
    QUIETER_DEPLOYMENT_ENV: "production",
    QUIETER_GMAIL_AI_AUTOMATION_ENABLED: "false",
    QUIETER_GMAIL_EVENTS_ENABLED: "false",
    QUIETER_GMAIL_MAILBOX_LANES: "false",
    QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED: "false",
    QUIETER_PREVIEW_PERSONAS_ENABLED: "false",
    QUIETER_SEARCH_ENGINE: config.searchEngine,
    QUIETER_SELF_HOSTED: "true",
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
    VITE_QUIETER_SELF_HOST_LIVE: String(Boolean(live)),
    ...live,
    VITE_SENTRY_DSN: "",
  } as const;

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
        args.link = [appDatabase, ...Object.values(bindings)];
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
    buildId: config.buildId,
    domain: customDomain.hostname,
    hyperdriveId: appDatabase.id,
    hyperdriveName: appDatabase.name,
    stage: $app.stage,
    webUrl: $util.interpolate`https://${customDomain.hostname}`,
    webWorker: server.nodes.worker.scriptName,
  };
};
