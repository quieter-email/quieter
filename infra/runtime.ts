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

const createR2Environment = (
  env: SstEnvironment,
  secretResources: SecretResources
) => ({
  R2_ACCESS_KEY_ID: requireSecretResource(secretResources, "R2_ACCESS_KEY_ID")
    .value,
  R2_ACCOUNT_ID: env.R2_ACCOUNT_ID ?? "",
  R2_BUCKET: env.R2_BUCKET ?? "",
  R2_ENDPOINT: env.R2_ENDPOINT ?? "",
  R2_SECRET_ACCESS_KEY: requireSecretResource(
    secretResources,
    "R2_SECRET_ACCESS_KEY"
  ).value,
});

const createSentryEnvironment = (secretResources: SecretResources) => ({
  SENTRY_DSN: requireSecretResource(secretResources, "SENTRY_DSN").value,
  SENTRY_ENVIRONMENT: sentryEnvironment,
});

/** Binds the pinned private build only while a personal account is enrolled. */
const createPersonalGmailCandidateBindings = (
  secretResources: SecretResources
) => {
  const buildId = secretResources.QUIETER_PERSONAL_BUILD_ID?.value;
  const subject = secretResources.QUIETER_PERSONAL_GMAIL_SUBJECT?.value;
  if (!production || buildId === undefined || subject === undefined) {
    return $util.output([]);
  }
  // The build is a commit SHA and only the presence of the subject is exposed.
  return $util.unsecret(
    $util.all([buildId, subject]).apply(([build, account]) => {
      if (build !== "" && !/^[\da-f]{40}$/u.test(build)) {
        throw new Error("QuieterPersonalBuildId must be a full commit SHA.");
      }
      return build === "" || account === ""
        ? []
        : [
            {
              name: "PersonalGmailCandidate",
              service: `quieter-personal-gmail-${build}`,
              type: "service",
            },
          ];
    })
  );
};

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
      POLAR_ORGANIZATION_ID: env.POLAR_ORGANIZATION_ID ?? "",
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
    databaseUrl: requireSecretResource(secretResources, "DATABASE_URL").value,
    env,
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
    personalGmailCandidateBindings:
      createPersonalGmailCandidateBindings(secretResources),
    polarAccessToken: requireSecretResource(
      secretResources,
      "POLAR_ACCESS_TOKEN"
    ).value,
    r2Environment: createR2Environment(env, secretResources),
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
    sentryEnvironment: createSentryEnvironment(secretResources),
  };
};

export type DeploymentContext = ReturnType<typeof createDeploymentContext>;
