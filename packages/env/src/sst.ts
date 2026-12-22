import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

import {
  optionalBooleanString,
  optionalString,
  throwEnvironmentValidationError,
} from "./schema";
import type { RuntimeEnvironment } from "./schema";

const gmailPubSubVariableNames = [
  "GMAIL_PUBSUB_PUSH_AUDIENCE",
  "GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT",
  "GMAIL_PUBSUB_SUBSCRIPTION",
  "GMAIL_PUBSUB_TOPIC",
] as const;

const polarProductVariableNames = [
  "POLAR_PRODUCT_MANAGED_ID",
  "POLAR_PRODUCT_PRO_ID",
] as const;

const stagingVariableNames = [
  "CLOUDFLARE_DEFAULT_ACCOUNT_ID",
  "QUIETER_AUTH_MAIL_SENDER",
  "QUIETER_PRODUCTION_AWS_ACCOUNT_ID",
  "QUIETER_PRODUCTION_CLOUDFLARE_ACCOUNT_ID",
  "QUIETER_STAGING_AWS_ACCOUNT_ID",
  "QUIETER_STAGING_GOOGLE_PROJECT_ID",
  "QUIETER_STAGING_GOOGLE_PROJECT_NUMBER",
] as const;

const r2VariableNames = ["R2_ACCOUNT_ID", "R2_BUCKET"] as const;

const stagingDomain = z
  .hostname()
  .max(253 - "dispatch.".length)
  .regex(/^[a-z0-9.-]+\.[a-z]{2,63}$/u)
  .refine((host) => !/(?:^|\.)quieter\.(?:email|dev)$/u.test(host));

export const getStagingDomain = (
  runtimeEnv: RuntimeEnvironment = process.env
) => {
  const result = stagingDomain.safeParse(runtimeEnv.QUIETER_STAGING_DOMAIN);
  if (!result.success) {
    throw new Error(
      "QUIETER_STAGING_DOMAIN must be a lowercase DNS zone separate from quieter.email and quieter.dev."
    );
  }
  return result.data;
};

const awsAccountId = z
  .string()
  .regex(/^\d{12}$/u)
  .optional();

const isMissing = (value: string | undefined) =>
  value === undefined || value === "";

const assertCompleteOrEmpty = (
  label: string,
  missing: readonly string[],
  total: number
) => {
  if (missing.length > 0 && missing.length < total) {
    throw new Error(`${label} is incomplete: ${missing.join(", ")}`);
  }
};

type DeploymentEnvironment = "local" | "production" | "staging";

const assertRequiredWhenHosted = (
  environment: DeploymentEnvironment,
  label: string,
  missing: readonly string[]
) => {
  if (environment !== "local" && missing.length > 0) {
    throw new Error(
      `${label} is required in ${environment}: ${missing.join(", ")}`
    );
  }
};

/**
 * Parses deployment configuration that is intentionally not stored in SST
 * Secret. Credentials and tokens are declared and consumed as sst.Secret
 * resources under infra/.
 */
export const createSstConfigEnv = (
  options: { environment: DeploymentEnvironment },
  runtimeEnv: RuntimeEnvironment = process.env
) => {
  const stagingZone =
    options.environment === "staging"
      ? getStagingDomain(runtimeEnv)
      : undefined;
  const env = createEnv({
    emptyStringAsUndefined: true,
    onValidationError: throwEnvironmentValidationError,
    runtimeEnvStrict: {
      CLOUDFLARE_DEFAULT_ACCOUNT_ID: runtimeEnv.CLOUDFLARE_DEFAULT_ACCOUNT_ID,
      GMAIL_BODY_STORAGE_ENABLED: runtimeEnv.GMAIL_BODY_STORAGE_ENABLED,
      GMAIL_PUBSUB_PUSH_AUDIENCE: runtimeEnv.GMAIL_PUBSUB_PUSH_AUDIENCE,
      GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT:
        runtimeEnv.GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT,
      GMAIL_PUBSUB_SUBSCRIPTION: runtimeEnv.GMAIL_PUBSUB_SUBSCRIPTION,
      GMAIL_PUBSUB_TOPIC: runtimeEnv.GMAIL_PUBSUB_TOPIC,
      IMAP_ACCESS_PAUSED: runtimeEnv.IMAP_ACCESS_PAUSED,
      IMAP_HOST: runtimeEnv.IMAP_HOST,
      POLAR_ORGANIZATION_ID: runtimeEnv.POLAR_ORGANIZATION_ID,
      POLAR_PRODUCT_MANAGED_ID: runtimeEnv.POLAR_PRODUCT_MANAGED_ID,
      POLAR_PRODUCT_PRO_ID: runtimeEnv.POLAR_PRODUCT_PRO_ID,
      POLAR_SANDBOX: runtimeEnv.POLAR_SANDBOX,
      QUIETER_AGENT_INBOX_ROLLOUT: runtimeEnv.QUIETER_AGENT_INBOX_ROLLOUT,
      QUIETER_AUTH_MAIL_SENDER: runtimeEnv.QUIETER_AUTH_MAIL_SENDER,
      QUIETER_GMAIL_AI_AUTOMATION_ENABLED:
        runtimeEnv.QUIETER_GMAIL_AI_AUTOMATION_ENABLED,
      QUIETER_GMAIL_BACKGROUND_AI_REQUESTS_PER_MINUTE:
        runtimeEnv.QUIETER_GMAIL_BACKGROUND_AI_REQUESTS_PER_MINUTE,
      QUIETER_GMAIL_BACKGROUND_QUOTA_UNITS_PER_MINUTE:
        runtimeEnv.QUIETER_GMAIL_BACKGROUND_QUOTA_UNITS_PER_MINUTE,
      QUIETER_GMAIL_EVENTS_ENABLED: runtimeEnv.QUIETER_GMAIL_EVENTS_ENABLED,
      QUIETER_MAIL_DISPATCH_ENABLED: runtimeEnv.QUIETER_MAIL_DISPATCH_ENABLED,
      QUIETER_MAIL_DISPATCH_REQUIRE_TLS_13:
        runtimeEnv.QUIETER_MAIL_DISPATCH_REQUIRE_TLS_13,
      QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED:
        runtimeEnv.QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED,
      QUIETER_PRODUCTION_AWS_ACCOUNT_ID:
        runtimeEnv.QUIETER_PRODUCTION_AWS_ACCOUNT_ID,
      QUIETER_PRODUCTION_CLOUDFLARE_ACCOUNT_ID:
        runtimeEnv.QUIETER_PRODUCTION_CLOUDFLARE_ACCOUNT_ID,
      QUIETER_STAGING_AWS_ACCOUNT_ID: runtimeEnv.QUIETER_STAGING_AWS_ACCOUNT_ID,
      QUIETER_STAGING_GOOGLE_PROJECT_ID:
        runtimeEnv.QUIETER_STAGING_GOOGLE_PROJECT_ID,
      QUIETER_STAGING_GOOGLE_PROJECT_NUMBER:
        runtimeEnv.QUIETER_STAGING_GOOGLE_PROJECT_NUMBER,
      R2_ACCOUNT_ID: runtimeEnv.R2_ACCOUNT_ID,
      R2_BUCKET: runtimeEnv.R2_BUCKET,
      R2_ENDPOINT: runtimeEnv.R2_ENDPOINT,
    },
    server: {
      CLOUDFLARE_DEFAULT_ACCOUNT_ID: z.string().optional(),
      GMAIL_BODY_STORAGE_ENABLED: optionalBooleanString,
      GMAIL_PUBSUB_PUSH_AUDIENCE: optionalString,
      GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT: z.email().optional(),
      GMAIL_PUBSUB_SUBSCRIPTION: optionalString,
      GMAIL_PUBSUB_TOPIC: optionalString,
      IMAP_ACCESS_PAUSED: optionalBooleanString,
      IMAP_HOST: optionalString,
      POLAR_ORGANIZATION_ID: optionalString,
      POLAR_PRODUCT_MANAGED_ID: optionalString,
      POLAR_PRODUCT_PRO_ID: optionalString,
      POLAR_SANDBOX: optionalBooleanString,
      QUIETER_AGENT_INBOX_ROLLOUT: z
        .enum(["off", "prepare", "active"])
        .default("off"),
      QUIETER_AUTH_MAIL_SENDER: z.email().optional(),
      QUIETER_GMAIL_AI_AUTOMATION_ENABLED: optionalBooleanString,
      QUIETER_GMAIL_BACKGROUND_AI_REQUESTS_PER_MINUTE: z.coerce
        .number()
        .int()
        .min(60)
        .max(1_000_000)
        .optional(),
      QUIETER_GMAIL_BACKGROUND_QUOTA_UNITS_PER_MINUTE: z.coerce
        .number()
        .int()
        .min(15_000)
        .max(100_000_000)
        .default(600_000),
      QUIETER_GMAIL_EVENTS_ENABLED: optionalBooleanString,
      QUIETER_MAIL_DISPATCH_ENABLED: optionalBooleanString,
      QUIETER_MAIL_DISPATCH_REQUIRE_TLS_13: optionalBooleanString,
      QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED: optionalBooleanString,
      QUIETER_PRODUCTION_AWS_ACCOUNT_ID: awsAccountId,
      QUIETER_PRODUCTION_CLOUDFLARE_ACCOUNT_ID: z
        .string()
        .regex(/^[\da-f]{32}$/u)
        .optional(),
      QUIETER_STAGING_AWS_ACCOUNT_ID: awsAccountId,
      QUIETER_STAGING_GOOGLE_PROJECT_ID: optionalString,
      QUIETER_STAGING_GOOGLE_PROJECT_NUMBER: z
        .string()
        .regex(/^\d+$/u)
        .optional(),
      R2_ACCOUNT_ID: optionalString,
      R2_BUCKET: optionalString,
      R2_ENDPOINT: optionalString,
    },
  });

  const missingGmailPubSubVariables = gmailPubSubVariableNames.filter((name) =>
    isMissing(env[name])
  );
  assertCompleteOrEmpty(
    "Gmail Pub/Sub configuration",
    missingGmailPubSubVariables,
    gmailPubSubVariableNames.length
  );
  assertRequiredWhenHosted(
    options.environment,
    "Gmail Pub/Sub configuration",
    missingGmailPubSubVariables
  );
  assertRequiredWhenHosted(
    options.environment,
    "Polar product configuration",
    polarProductVariableNames.filter((name) => isMissing(env[name]))
  );
  assertRequiredWhenHosted(
    options.environment,
    "R2 raw mail storage configuration",
    r2VariableNames.filter((name) => isMissing(env[name]))
  );

  if (options.environment === "staging") {
    assertRequiredWhenHosted(
      options.environment,
      "Isolation configuration",
      stagingVariableNames.filter((name) => isMissing(env[name]))
    );
    const googleProject = env.QUIETER_STAGING_GOOGLE_PROJECT_ID;
    const conflicts = Object.entries({
      "CLOUDFLARE_DEFAULT_ACCOUNT_ID must be a Cloudflare account separate from production":
        !/^[\da-f]{32}$/u.test(env.CLOUDFLARE_DEFAULT_ACCOUNT_ID ?? "") ||
        env.CLOUDFLARE_DEFAULT_ACCOUNT_ID ===
          env.QUIETER_PRODUCTION_CLOUDFLARE_ACCOUNT_ID,
      "GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT must belong to the staging Google project":
        env.GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT?.endsWith(
          `@${googleProject}.iam.gserviceaccount.com`
        ) !== true,
      "GMAIL_PUBSUB_SUBSCRIPTION must belong to the staging Google project":
        env.GMAIL_PUBSUB_SUBSCRIPTION?.startsWith(
          `projects/${googleProject}/subscriptions/`
        ) !== true,
      "GMAIL_PUBSUB_TOPIC must belong to the staging Google project":
        env.GMAIL_PUBSUB_TOPIC?.startsWith(
          `projects/${googleProject}/topics/`
        ) !== true,
      "IMAP_HOST must be a DNS hostname under QUIETER_STAGING_DOMAIN":
        env.IMAP_HOST !== undefined &&
        (!z.hostname().safeParse(env.IMAP_HOST).success ||
          !env.IMAP_HOST.endsWith(`.${stagingZone}`)),
      "POLAR_SANDBOX cannot be disabled": env.POLAR_SANDBOX === false,
      "QUIETER_AGENT_INBOX_ROLLOUT must be off":
        env.QUIETER_AGENT_INBOX_ROLLOUT !== "off",
      "QUIETER_AUTH_MAIL_SENDER must use QUIETER_STAGING_DOMAIN":
        env.QUIETER_AUTH_MAIL_SENDER?.toLowerCase().endsWith(
          `@${stagingZone}`
        ) !== true,
      "QUIETER_STAGING_AWS_ACCOUNT_ID must differ from production":
        env.QUIETER_STAGING_AWS_ACCOUNT_ID ===
        env.QUIETER_PRODUCTION_AWS_ACCOUNT_ID,
      "R2_ACCOUNT_ID must match CLOUDFLARE_DEFAULT_ACCOUNT_ID":
        env.R2_ACCOUNT_ID !== env.CLOUDFLARE_DEFAULT_ACCOUNT_ID,
      "R2_BUCKET must start with quieter-staging-":
        env.R2_BUCKET?.startsWith("quieter-staging-") !== true,
      "R2_ENDPOINT must use the staging account's HTTPS R2 endpoint":
        env.R2_ENDPOINT !== undefined &&
        env.R2_ENDPOINT !==
          `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` &&
        env.R2_ENDPOINT !==
          `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/`,
    }).flatMap(([message, conflict]) => (conflict ? [message] : []));
    if (conflicts.length > 0) {
      throw new Error(`Unsafe staging configuration: ${conflicts.join("; ")}`);
    }
  }

  return {
    ...env,
    GMAIL_PUBSUB_ENABLED: missingGmailPubSubVariables.length === 0,
    QUIETER_STAGING_DOMAIN: stagingZone,
  };
};

export const createSstCommandEnv = (
  runtimeEnv: RuntimeEnvironment = process.env
) =>
  createEnv({
    emptyStringAsUndefined: true,
    onValidationError: throwEnvironmentValidationError,
    runtimeEnvStrict: {
      CLOUDFLARE_DEFAULT_ACCOUNT_ID: runtimeEnv.CLOUDFLARE_DEFAULT_ACCOUNT_ID,
      QUIETER_ACTION_CUTOVER_BUILD_ID:
        runtimeEnv.QUIETER_ACTION_CUTOVER_BUILD_ID,
      QUIETER_BUILD_ID: runtimeEnv.QUIETER_BUILD_ID,
      QUIETER_NATIVE_WEB: runtimeEnv.QUIETER_NATIVE_WEB,
      QUIETER_NATIVE_WEB_BOOTSTRAP: runtimeEnv.QUIETER_NATIVE_WEB_BOOTSTRAP,
      SST_STAGE: runtimeEnv.SST_STAGE,
    },
    server: {
      CLOUDFLARE_DEFAULT_ACCOUNT_ID: z.string().optional(),
      QUIETER_ACTION_CUTOVER_BUILD_ID: z.string().optional(),
      QUIETER_BUILD_ID: z.string().optional(),
      QUIETER_NATIVE_WEB: z.enum(["true", "false"]).optional(),
      QUIETER_NATIVE_WEB_BOOTSTRAP: z.enum(["true", "false"]).optional(),
      SST_STAGE: z.string().optional(),
    },
  });
