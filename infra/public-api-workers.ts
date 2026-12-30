import { COMPATIBILITY_DATE } from "@quieter/cloudflare/compatibility-date";

import type { createAppDatabase } from "./database";
import { PRODUCTION_MCP_WORKER } from "./public-api-worker-names";
import {
  cloudflareWorkerBuild,
  cloudflareWorkerObservability,
} from "./runtime";
import { getDeploymentGuardBindings, requireSecretBinding } from "./secrets";
import { production, staging } from "./stage";
import type { SecretBindings, SecretResource, SstLinkable } from "./types";

export const createPublicApiWorkers = (input: {
  appDatabase: ReturnType<typeof createAppDatabase>;
  environment: Record<string, $util.Input<string>>;
  mailSendResources: string[];
  permissions: SstLinkable[];
  secrets: SecretBindings;
  sentrySecret: SecretResource;
}) => {
  const { appDatabase, environment, permissions, secrets, sentrySecret } =
    input;
  const mailSend = new sst.Linkable("MailApiAwsPermissions", {
    include: [
      {
        actions: ["ses:SendEmail", "ses:SendRawEmail"],
        resources: input.mailSendResources,
        type: "aws.permission",
      },
    ],
    properties: {},
  });

  const build = {
    esbuild: {
      ...cloudflareWorkerBuild.esbuild,
      conditions: ["workerd", "worker", "module", "node"],
    },
  };
  const mailApi = new sst.cloudflare.Worker("MailApi", {
    build,
    compatibility: {
      date: COMPATIBILITY_DATE,
      flags: [
        "nodejs_compat",
        ...(staging ? ["global_fetch_strictly_public"] : []),
      ],
    },
    dev: false,
    environment: Object.fromEntries(
      Object.entries(environment).filter(([key]) =>
        /^(?:AWS_|BETTER_AUTH_|MAIL_DISPATCH_URL$|NODE_ENV$|POLAR_|R2_|QUIETER_DEPLOYMENT_ENV$|QUIETER_GMAIL_LIVE_URL$|SENTRY_ENVIRONMENT$|SES_)/u.test(
          key
        )
      )
    ),
    handler: "packages/cloudflare/src/mail-api-worker.ts",
    link: [
      appDatabase,
      mailSend,
      sentrySecret,
      ...(
        [
          "BETTER_AUTH_SECRET",
          "GMAIL_LIVE_SYNC_TOKEN_SECRET",
          "POLAR_ACCESS_TOKEN",
          "QUIETER_MAIL_API_KEY",
          "R2_ACCESS_KEY_ID",
          "R2_SECRET_ACCESS_KEY",
        ] as const
      ).map((name) => requireSecretBinding(secrets, name)),
      ...getDeploymentGuardBindings(secrets),
      ...(staging
        ? [requireSecretBinding(secrets, "QUIETER_GMAIL_LIVE_SECRET")]
        : []),
    ],
    transform: {
      worker(args) {
        args.observability = cloudflareWorkerObservability;
      },
    },
    url: false,
  });

  const mcp = new sst.cloudflare.Worker("Mcp", {
    build,
    compatibility: {
      date: COMPATIBILITY_DATE,
      flags: ["nodejs_compat", "global_fetch_strictly_public"],
    },
    dev: false,
    environment: Object.fromEntries(
      Object.entries(environment).filter(([key]) => !key.startsWith("VITE_"))
    ),
    handler: "packages/cloudflare/src/mcp-worker.ts",
    link: [
      appDatabase,
      ...permissions,
      sentrySecret,
      ...Object.entries(secrets).flatMap(([name, secret]) =>
        /^(?:APP_SITE_PASSWORD|GOOGLE_AUTH_CLIENT_ID|GOOGLE_AUTH_CLIENT_SECRET|GMAIL_CREDENTIAL_ROTATION_TOKEN|IMAP_CREDENTIAL_SECRET|IMAP_GATEWAY_TOKEN|POLAR_WEBHOOK_SECRET|SENTRY_DSN)$/u.test(
          name
        ) ||
        (!staging && name === "QUIETER_GMAIL_LIVE_SECRET")
          ? []
          : [secret]
      ),
    ],
    transform: {
      worker(args) {
        args.observability = cloudflareWorkerObservability;
        if (production) {
          args.scriptName = PRODUCTION_MCP_WORKER;
        }
      },
    },
    url: false,
  });
  return {
    mailApi: mailApi.nodes.worker.scriptName,
    mcp: mcp.nodes.worker.scriptName,
  };
};
