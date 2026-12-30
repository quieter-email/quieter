import {
  actionReleaseEnvironmentSchema,
  PERSONAL_ACTION_PROTOCOL,
} from "@quieter/env/deployment";
import { createSstCommandEnv, createSstConfigEnv } from "@quieter/env/sst";

import { requireSecretResource } from "./secrets";
import {
  deploymentEnvironment,
  mailDispatchDomain,
  production,
  sentryEnvironment,
  staging,
} from "./stage";
import type { SecretResources } from "./types";

// postgres.js v4 selects a Workers entry that statically imports the
// `cloudflare:sockets` runtime built-in. Vite preserves that import in the
// server bundle, so SST's esbuild pass must leave it external instead of
// trying to resolve it from node_modules.
export const cloudflareWorkerBuild: {
  esbuild: { external: string[] };
} = {
  esbuild: {
    external: ["cloudflare:sockets"],
  },
};

export const cloudflareWorkerObservability = {
  enabled: true,
  logs: {
    enabled: true,
    headSamplingRate: 1,
    invocationLogs: true,
    persist: true,
  },
  traces: {
    enabled: true,
    headSamplingRate: 0.01,
    persist: true,
  },
} as const;

type SstEnvironment = ReturnType<typeof createSstConfigEnv>;

const createGmailPubSubEnvironment = (env: SstEnvironment) => ({
  GMAIL_PUBSUB_PUSH_AUDIENCE: env.GMAIL_PUBSUB_PUSH_AUDIENCE ?? "",
  GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT:
    env.GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT ?? "",
  GMAIL_PUBSUB_SUBSCRIPTION: env.GMAIL_PUBSUB_SUBSCRIPTION ?? "",
  GMAIL_PUBSUB_TOPIC: env.GMAIL_PUBSUB_TOPIC ?? "",
});

export const gmailLiveEnvironment: Record<string, string> = staging
  ? { QUIETER_GMAIL_LIVE_URL: "https://dispatch.quieter.email/gmail/live" }
  : {};

export const createDeploymentContext = (secretResources: SecretResources) => {
  const env = createSstConfigEnv({ environment: deploymentEnvironment });
  const { QUIETER_ACTION_CUTOVER_BUILD_ID, QUIETER_BUILD_ID } =
    createSstCommandEnv();
  if (
    QUIETER_ACTION_CUTOVER_BUILD_ID !== undefined &&
    (QUIETER_ACTION_CUTOVER_BUILD_ID !== QUIETER_BUILD_ID || !production)
  ) {
    throw new Error("The cutover build ID must match the production release.");
  }
  const mailAutomationAiEnabled = String(
    env.QUIETER_GMAIL_AI_AUTOMATION_ENABLED ?? production
  );

  return {
    billingEnvironment: {
      POLAR_AUTO_TOP_UP_ENABLED: String(env.POLAR_AUTO_TOP_UP_ENABLED ?? false),
      POLAR_ORGANIZATION_ID: env.POLAR_ORGANIZATION_ID ?? "",
      POLAR_PRODUCT_CREDITS_ID: env.POLAR_PRODUCT_CREDITS_ID ?? "",
      POLAR_PRODUCT_MANAGED_ID: env.POLAR_PRODUCT_MANAGED_ID ?? "",
      POLAR_PRODUCT_PRO_ID: env.POLAR_PRODUCT_PRO_ID ?? "",
      POLAR_SANDBOX: production
        ? "false"
        : String(staging || (env.POLAR_SANDBOX ?? "")),
      QUIETER_DEPLOYMENT_ENV: deploymentEnvironment,
    },
    connectorTokenEncryptionKey: requireSecretResource(
      secretResources,
      "CONNECTOR_TOKEN_ENCRYPTION_KEY"
    ).value,
    env,
    gmailLiveEnvironment,
    gmailPubSubEnabled: env.GMAIL_PUBSUB_ENABLED,
    gmailPubSubEnvironment: createGmailPubSubEnvironment(env),
    gmailTokenEncryptionKey: requireSecretResource(
      secretResources,
      "GMAIL_TOKEN_ENCRYPTION_KEY"
    ).value,
    gmailTokenEncryptionKeyCurrent: requireSecretResource(
      secretResources,
      "GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT"
    ).value,
    googleGmailClientId: requireSecretResource(
      secretResources,
      "GOOGLE_GMAIL_CLIENT_ID"
    ).value,
    googleGmailClientSecret: requireSecretResource(
      secretResources,
      "GOOGLE_GMAIL_CLIENT_SECRET"
    ).value,
    linearClientId: requireSecretResource(secretResources, "LINEAR_CLIENT_ID")
      .value,
    linearClientSecret: requireSecretResource(
      secretResources,
      "LINEAR_CLIENT_SECRET"
    ).value,
    mailAutomationAiEnabled,
    openRouterApiKey: requireSecretResource(
      secretResources,
      "OPENROUTER_API_KEY"
    ).value,
    polarAccessToken: requireSecretResource(
      secretResources,
      "POLAR_ACCESS_TOKEN"
    ).value,
    releaseEnvironment: {
      QUIETER_ACTION_PROTOCOL: PERSONAL_ACTION_PROTOCOL,
      QUIETER_AGENT_INBOXES_ENABLED: String(
        production && env.QUIETER_AGENT_INBOX_ROLLOUT === "active"
      ),
      ...(QUIETER_ACTION_CUTOVER_BUILD_ID === undefined
        ? {}
        : {
            QUIETER_BUILD_ID:
              actionReleaseEnvironmentSchema.shape.QUIETER_BUILD_ID.parse(
                QUIETER_ACTION_CUTOVER_BUILD_ID
              ),
          }),
      MAIL_DISPATCH_URL:
        env.QUIETER_MAIL_DISPATCH_ENABLED === true
          ? `https://${mailDispatchDomain}/mail/dispatch/event`
          : "",
    },
    sentryEnvironment: { SENTRY_ENVIRONMENT: sentryEnvironment },
  };
};

export type DeploymentContext = ReturnType<typeof createDeploymentContext>;
