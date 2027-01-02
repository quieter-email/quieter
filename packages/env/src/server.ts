import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

import {
  nodeEnvironment,
  optionalBooleanString,
  optionalHttpUrl,
  optionalString,
  optionalUrl,
  selfHostAllowedEmails,
  throwEnvironmentValidationError,
  webSocketUrl,
} from "./schema";
import type { RuntimeEnvironment } from "./schema";

export const createServerEnv = (runtimeEnv: RuntimeEnvironment = process.env) =>
  createEnv({
    emptyStringAsUndefined: true,
    onValidationError: throwEnvironmentValidationError,
    runtimeEnvStrict: {
      AGENT_WEBHOOK_ENCRYPTION_KEY: runtimeEnv.AGENT_WEBHOOK_ENCRYPTION_KEY,
      APP_SITE_PASSWORD: runtimeEnv.APP_SITE_PASSWORD,
      AWS_DEFAULT_REGION: runtimeEnv.AWS_DEFAULT_REGION,
      AWS_LAMBDA_FUNCTION_NAME: runtimeEnv.AWS_LAMBDA_FUNCTION_NAME,
      AWS_REGION: runtimeEnv.AWS_REGION,
      BACKFILL_BATCH_SIZE: runtimeEnv.BACKFILL_BATCH_SIZE,
      BACKFILL_CONCURRENCY: runtimeEnv.BACKFILL_CONCURRENCY,
      BETTER_AUTH_APP_NAME: runtimeEnv.BETTER_AUTH_APP_NAME,
      BETTER_AUTH_SECRET: runtimeEnv.BETTER_AUTH_SECRET,
      BETTER_AUTH_TRUSTED_ORIGINS: runtimeEnv.BETTER_AUTH_TRUSTED_ORIGINS,
      BETTER_AUTH_URL: runtimeEnv.BETTER_AUTH_URL,
      CLICKUP_CLIENT_ID: runtimeEnv.CLICKUP_CLIENT_ID,
      CLICKUP_CLIENT_SECRET: runtimeEnv.CLICKUP_CLIENT_SECRET,
      CLOUDFLARE_ACCOUNT_ID: runtimeEnv.CLOUDFLARE_ACCOUNT_ID,
      CONNECTOR_TOKEN_ENCRYPTION_KEY: runtimeEnv.CONNECTOR_TOKEN_ENCRYPTION_KEY,
      DATABASE_MIGRATION_URL: runtimeEnv.DATABASE_MIGRATION_URL,
      DATABASE_URL: runtimeEnv.DATABASE_URL,
      DOMAIN_CONNECT_PRIVATE_KEY_B64: runtimeEnv.DOMAIN_CONNECT_PRIVATE_KEY_B64,
      GMAIL_BODY_ENCRYPTION_KEY: runtimeEnv.GMAIL_BODY_ENCRYPTION_KEY,
      GMAIL_BODY_STORAGE_ENABLED: runtimeEnv.GMAIL_BODY_STORAGE_ENABLED,
      GMAIL_CREDENTIAL_ROTATION_TOKEN:
        runtimeEnv.GMAIL_CREDENTIAL_ROTATION_TOKEN,
      GMAIL_LIVE_SYNC_TOKEN_SECRET: runtimeEnv.GMAIL_LIVE_SYNC_TOKEN_SECRET,
      GMAIL_LIVE_SYNC_URL: runtimeEnv.GMAIL_LIVE_SYNC_URL,
      GMAIL_PUBSUB_PUSH_AUDIENCE: runtimeEnv.GMAIL_PUBSUB_PUSH_AUDIENCE,
      GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT:
        runtimeEnv.GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT,
      GMAIL_PUBSUB_SUBSCRIPTION: runtimeEnv.GMAIL_PUBSUB_SUBSCRIPTION,
      GMAIL_PUBSUB_TOPIC: runtimeEnv.GMAIL_PUBSUB_TOPIC,
      GMAIL_TOKEN_ENCRYPTION_KEY: runtimeEnv.GMAIL_TOKEN_ENCRYPTION_KEY,
      GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT:
        runtimeEnv.GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT,
      GOOGLE_AUTH_CLIENT_ID: runtimeEnv.GOOGLE_AUTH_CLIENT_ID,
      GOOGLE_AUTH_CLIENT_SECRET: runtimeEnv.GOOGLE_AUTH_CLIENT_SECRET,
      GOOGLE_GMAIL_CLIENT_ID: runtimeEnv.GOOGLE_GMAIL_CLIENT_ID,
      GOOGLE_GMAIL_CLIENT_SECRET: runtimeEnv.GOOGLE_GMAIL_CLIENT_SECRET,
      IMAP_ACCESS_PAUSED: runtimeEnv.IMAP_ACCESS_PAUSED,
      IMAP_CREDENTIAL_SECRET: runtimeEnv.IMAP_CREDENTIAL_SECRET,
      IMAP_GATEWAY_TOKEN: runtimeEnv.IMAP_GATEWAY_TOKEN,
      IMAP_HOST: runtimeEnv.IMAP_HOST,
      LINEAR_CLIENT_ID: runtimeEnv.LINEAR_CLIENT_ID,
      LINEAR_CLIENT_SECRET: runtimeEnv.LINEAR_CLIENT_SECRET,
      MAIL_BUCKET: runtimeEnv.MAIL_BUCKET,
      MAIL_DISPATCH_URL: runtimeEnv.MAIL_DISPATCH_URL,
      MAIL_RECEIPT_ROLE_ARN: runtimeEnv.MAIL_RECEIPT_ROLE_ARN,
      MAIL_RECEIPT_RULE_SET_NAME: runtimeEnv.MAIL_RECEIPT_RULE_SET_NAME,
      MAIL_RECEIPT_TOPIC_ARN: runtimeEnv.MAIL_RECEIPT_TOPIC_ARN,
      MAIL_UPDATES_URL: runtimeEnv.MAIL_UPDATES_URL,
      MICROSOFT_CLIENT_ID: runtimeEnv.MICROSOFT_CLIENT_ID,
      MICROSOFT_CLIENT_SECRET: runtimeEnv.MICROSOFT_CLIENT_SECRET,
      NODE_ENV: runtimeEnv.NODE_ENV,
      NOTION_CLIENT_ID: runtimeEnv.NOTION_CLIENT_ID,
      NOTION_CLIENT_SECRET: runtimeEnv.NOTION_CLIENT_SECRET,
      OPENROUTER_API_KEY: runtimeEnv.OPENROUTER_API_KEY,
      OPENROUTER_STRICT_API_KEY: runtimeEnv.OPENROUTER_STRICT_API_KEY,
      POLAR_ACCESS_TOKEN: runtimeEnv.POLAR_ACCESS_TOKEN,
      POLAR_AUTO_TOP_UP_ENABLED: runtimeEnv.POLAR_AUTO_TOP_UP_ENABLED,
      POLAR_CREDIT_USAGE_SYNC_LIMIT: runtimeEnv.POLAR_CREDIT_USAGE_SYNC_LIMIT,
      POLAR_ORGANIZATION_ID: runtimeEnv.POLAR_ORGANIZATION_ID,
      POLAR_PRODUCT_CREDITS_ID: runtimeEnv.POLAR_PRODUCT_CREDITS_ID,
      POLAR_PRODUCT_MANAGED_ID: runtimeEnv.POLAR_PRODUCT_MANAGED_ID,
      POLAR_PRODUCT_PRO_ID: runtimeEnv.POLAR_PRODUCT_PRO_ID,
      POLAR_SANDBOX: runtimeEnv.POLAR_SANDBOX,
      POLAR_WEBHOOK_SECRET: runtimeEnv.POLAR_WEBHOOK_SECRET,
      QUIETER_AGENT_INBOXES_ENABLED: runtimeEnv.QUIETER_AGENT_INBOXES_ENABLED,
      QUIETER_AUTH_MAIL_MODE: runtimeEnv.QUIETER_AUTH_MAIL_MODE,
      QUIETER_AUTH_MAIL_SENDER: runtimeEnv.QUIETER_AUTH_MAIL_SENDER,
      QUIETER_BACKGROUND_MODEL: runtimeEnv.QUIETER_BACKGROUND_MODEL,
      QUIETER_CHAT_MODEL: runtimeEnv.QUIETER_CHAT_MODEL,
      QUIETER_DEPLOYMENT_ENV: runtimeEnv.QUIETER_DEPLOYMENT_ENV,
      QUIETER_GMAIL_AI_AUTOMATION_ENABLED:
        runtimeEnv.QUIETER_GMAIL_AI_AUTOMATION_ENABLED,
      QUIETER_GMAIL_BACKGROUND_AI_REQUESTS_PER_MINUTE:
        runtimeEnv.QUIETER_GMAIL_BACKGROUND_AI_REQUESTS_PER_MINUTE,
      QUIETER_GMAIL_BACKGROUND_QUOTA_UNITS_PER_MINUTE:
        runtimeEnv.QUIETER_GMAIL_BACKGROUND_QUOTA_UNITS_PER_MINUTE,
      QUIETER_GMAIL_EVENTS_ENABLED: runtimeEnv.QUIETER_GMAIL_EVENTS_ENABLED,
      QUIETER_GMAIL_LIVE_SECRET: runtimeEnv.QUIETER_GMAIL_LIVE_SECRET,
      QUIETER_GMAIL_LIVE_URL: runtimeEnv.QUIETER_GMAIL_LIVE_URL,
      QUIETER_GMAIL_MAILBOX_LANES: runtimeEnv.QUIETER_GMAIL_MAILBOX_LANES,
      QUIETER_LOCAL_BILLING_BYPASS: runtimeEnv.QUIETER_LOCAL_BILLING_BYPASS,
      QUIETER_LOCAL_CALENDAR_WRITE_ACCOUNTS:
        runtimeEnv.QUIETER_LOCAL_CALENDAR_WRITE_ACCOUNTS,
      QUIETER_LOCAL_CONNECTOR_WRITE_ACCOUNTS:
        runtimeEnv.QUIETER_LOCAL_CONNECTOR_WRITE_ACCOUNTS,
      QUIETER_LOCAL_GMAIL_WATCH_OWNER:
        runtimeEnv.QUIETER_LOCAL_GMAIL_WATCH_OWNER,
      QUIETER_LOCAL_GMAIL_WRITE_ACCOUNTS:
        runtimeEnv.QUIETER_LOCAL_GMAIL_WRITE_ACCOUNTS,
      QUIETER_LOCAL_LINEAR_WRITES: runtimeEnv.QUIETER_LOCAL_LINEAR_WRITES,
      QUIETER_LOCAL_MAIL_TRANSPORT: runtimeEnv.QUIETER_LOCAL_MAIL_TRANSPORT,
      QUIETER_LOCAL_PLANETSCALE_HOST: runtimeEnv.QUIETER_LOCAL_PLANETSCALE_HOST,
      QUIETER_LOCAL_PROVIDER_MODE: runtimeEnv.QUIETER_LOCAL_PROVIDER_MODE,
      QUIETER_LOCAL_WORKER_TOKEN: runtimeEnv.QUIETER_LOCAL_WORKER_TOKEN,
      QUIETER_MAIL_API_KEY: runtimeEnv.QUIETER_MAIL_API_KEY,
      QUIETER_MAIL_API_URL: runtimeEnv.QUIETER_MAIL_API_URL,
      QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED:
        runtimeEnv.QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED,
      QUIETER_PREVIEW_PERSONAS_ENABLED:
        runtimeEnv.QUIETER_PREVIEW_PERSONAS_ENABLED,
      QUIETER_SEARCH_ENGINE: runtimeEnv.QUIETER_SEARCH_ENGINE,
      QUIETER_SELF_HOSTED: runtimeEnv.QUIETER_SELF_HOSTED,
      QUIETER_SELF_HOST_ALLOWED_EMAILS:
        runtimeEnv.QUIETER_SELF_HOST_ALLOWED_EMAILS,
      QUIETER_SELF_HOST_BUSINESS: runtimeEnv.QUIETER_SELF_HOST_BUSINESS,
      QUIETER_SELF_HOST_DATABASE_HOST:
        runtimeEnv.QUIETER_SELF_HOST_DATABASE_HOST,
      QUIETER_SELF_HOST_DATABASE_NAME:
        runtimeEnv.QUIETER_SELF_HOST_DATABASE_NAME,
      QUIETER_SELF_HOST_DATABASE_USER:
        runtimeEnv.QUIETER_SELF_HOST_DATABASE_USER,
      QUIETER_SELF_HOST_DESKTOP: runtimeEnv.QUIETER_SELF_HOST_DESKTOP,
      QUIETER_SELF_HOST_INSTALLATION: runtimeEnv.QUIETER_SELF_HOST_INSTALLATION,
      QUIETER_SELF_HOST_MAIL_API_ORIGIN:
        runtimeEnv.QUIETER_SELF_HOST_MAIL_API_ORIGIN,
      QUIETER_SELF_HOST_MANAGED: runtimeEnv.QUIETER_SELF_HOST_MANAGED,
      QUIETER_SELF_HOST_MONTHLY_MAIL_CENTS:
        runtimeEnv.QUIETER_SELF_HOST_MONTHLY_MAIL_CENTS,
      QUIETER_SELF_HOST_OWNER_EMAIL: runtimeEnv.QUIETER_SELF_HOST_OWNER_EMAIL,
      QUIETER_SELF_HOST_RUNTIME_ROLE: runtimeEnv.QUIETER_SELF_HOST_RUNTIME_ROLE,
      QUIETER_STAGING_DATABASE_HOST: runtimeEnv.QUIETER_STAGING_DATABASE_HOST,
      R2_ACCESS_KEY_ID: runtimeEnv.R2_ACCESS_KEY_ID,
      R2_ACCOUNT_ID: runtimeEnv.R2_ACCOUNT_ID,
      R2_BUCKET: runtimeEnv.R2_BUCKET,
      R2_ENDPOINT: runtimeEnv.R2_ENDPOINT,
      R2_SECRET_ACCESS_KEY: runtimeEnv.R2_SECRET_ACCESS_KEY,
      SENTRY_AUTH_TOKEN: runtimeEnv.SENTRY_AUTH_TOKEN,
      SENTRY_DSN: runtimeEnv.SENTRY_DSN ?? runtimeEnv.VITE_SENTRY_DSN,
      SENTRY_ENVIRONMENT: runtimeEnv.SENTRY_ENVIRONMENT,
      SENTRY_ORG: runtimeEnv.SENTRY_ORG,
      SENTRY_PROJECT: runtimeEnv.SENTRY_PROJECT,
      SES_CONFIGURATION_SET_NAME: runtimeEnv.SES_CONFIGURATION_SET_NAME,
      SES_FEEDBACK_TOPIC_ARN: runtimeEnv.SES_FEEDBACK_TOPIC_ARN,
      TODOIST_CLIENT_ID: runtimeEnv.TODOIST_CLIENT_ID,
      TODOIST_CLIENT_SECRET: runtimeEnv.TODOIST_CLIENT_SECRET,
      VITE_LOGO_DEV_PUBLISHABLE_KEY: runtimeEnv.VITE_LOGO_DEV_PUBLISHABLE_KEY,
      VITE_QUIETER_LOCAL_TELEMETRY: runtimeEnv.VITE_QUIETER_LOCAL_TELEMETRY,
      VITE_SENTRY_DSN: runtimeEnv.VITE_SENTRY_DSN,
    },
    server: {
      AGENT_WEBHOOK_ENCRYPTION_KEY: z
        .string()
        .regex(/^[\da-f]{64}(?:,[\da-f]{64})*$/iu)
        .optional(),
      APP_SITE_PASSWORD: optionalString,
      AWS_DEFAULT_REGION: optionalString,
      AWS_LAMBDA_FUNCTION_NAME: optionalString,
      AWS_REGION: optionalString,
      BACKFILL_BATCH_SIZE: z.coerce
        .number()
        .int()
        .min(1)
        .max(1000)
        .default(100),
      BACKFILL_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(5),
      BETTER_AUTH_APP_NAME: z.string().trim().min(1).default("quieter"),
      BETTER_AUTH_SECRET: optionalString,
      BETTER_AUTH_TRUSTED_ORIGINS: optionalString,
      BETTER_AUTH_URL: optionalHttpUrl,
      CLICKUP_CLIENT_ID: optionalString,
      CLICKUP_CLIENT_SECRET: optionalString,
      CLOUDFLARE_ACCOUNT_ID: optionalString,
      CONNECTOR_TOKEN_ENCRYPTION_KEY: optionalString,
      DATABASE_MIGRATION_URL: optionalUrl,
      DATABASE_URL: optionalUrl,
      DOMAIN_CONNECT_PRIVATE_KEY_B64: optionalString,
      GMAIL_BODY_ENCRYPTION_KEY: optionalString,
      GMAIL_BODY_STORAGE_ENABLED: optionalBooleanString,
      GMAIL_CREDENTIAL_ROTATION_TOKEN: optionalString,
      GMAIL_LIVE_SYNC_TOKEN_SECRET: optionalString,
      GMAIL_LIVE_SYNC_URL: webSocketUrl.optional(),
      GMAIL_PUBSUB_PUSH_AUDIENCE: optionalHttpUrl,
      GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT: z.email().optional(),
      GMAIL_PUBSUB_SUBSCRIPTION: optionalString,
      GMAIL_PUBSUB_TOPIC: optionalString,
      GMAIL_TOKEN_ENCRYPTION_KEY: optionalString,
      GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT: optionalString,
      GOOGLE_AUTH_CLIENT_ID: optionalString,
      GOOGLE_AUTH_CLIENT_SECRET: optionalString,
      GOOGLE_GMAIL_CLIENT_ID: optionalString,
      GOOGLE_GMAIL_CLIENT_SECRET: optionalString,
      IMAP_ACCESS_PAUSED: optionalBooleanString,
      IMAP_CREDENTIAL_SECRET: optionalString,
      IMAP_GATEWAY_TOKEN: optionalString,
      IMAP_HOST: optionalString,
      LINEAR_CLIENT_ID: optionalString,
      LINEAR_CLIENT_SECRET: optionalString,
      MAIL_BUCKET: optionalString,
      MAIL_DISPATCH_URL: z.url().optional(),
      MAIL_RECEIPT_ROLE_ARN: optionalString,
      MAIL_RECEIPT_RULE_SET_NAME: optionalString,
      MAIL_RECEIPT_TOPIC_ARN: optionalString,
      MAIL_UPDATES_URL: webSocketUrl.optional(),
      MICROSOFT_CLIENT_ID: optionalString,
      MICROSOFT_CLIENT_SECRET: optionalString,
      NODE_ENV: nodeEnvironment,
      NOTION_CLIENT_ID: optionalString,
      NOTION_CLIENT_SECRET: optionalString,
      OPENROUTER_API_KEY: optionalString,
      OPENROUTER_STRICT_API_KEY: optionalString,
      POLAR_ACCESS_TOKEN: optionalString,
      POLAR_AUTO_TOP_UP_ENABLED: optionalBooleanString,
      POLAR_CREDIT_USAGE_SYNC_LIMIT: optionalString,
      POLAR_ORGANIZATION_ID: optionalString,
      POLAR_PRODUCT_CREDITS_ID: optionalString,
      POLAR_PRODUCT_MANAGED_ID: optionalString,
      POLAR_PRODUCT_PRO_ID: optionalString,
      POLAR_SANDBOX: optionalBooleanString,
      POLAR_WEBHOOK_SECRET: optionalString,
      QUIETER_AGENT_INBOXES_ENABLED: optionalBooleanString,
      QUIETER_AUTH_MAIL_MODE: z.enum(["api", "console"]).default("api"),
      QUIETER_AUTH_MAIL_SENDER: z.email().default("auth@quieter.email"),
      QUIETER_BACKGROUND_MODEL: optionalString,
      QUIETER_CHAT_MODEL: optionalString,
      QUIETER_DEPLOYMENT_ENV: z
        .enum(["local", "production", "staging"])
        .default("local"),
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
      QUIETER_GMAIL_LIVE_SECRET: optionalString,
      QUIETER_GMAIL_LIVE_URL: optionalHttpUrl,
      QUIETER_GMAIL_MAILBOX_LANES: optionalBooleanString,
      QUIETER_LOCAL_BILLING_BYPASS: optionalBooleanString,
      QUIETER_LOCAL_CALENDAR_WRITE_ACCOUNTS: optionalString,
      QUIETER_LOCAL_CONNECTOR_WRITE_ACCOUNTS: optionalString,
      QUIETER_LOCAL_GMAIL_WATCH_OWNER: z
        .enum(["production", "local"])
        .default("production"),
      QUIETER_LOCAL_GMAIL_WRITE_ACCOUNTS: optionalString,
      QUIETER_LOCAL_LINEAR_WRITES: optionalBooleanString,
      QUIETER_LOCAL_MAIL_TRANSPORT: z.literal("fixture").optional(),
      QUIETER_LOCAL_PLANETSCALE_HOST: optionalString,
      QUIETER_LOCAL_PROVIDER_MODE: z
        .enum(["observe", "write"])
        .default("observe"),
      QUIETER_LOCAL_WORKER_TOKEN: z.string().min(32).optional(),
      QUIETER_MAIL_API_KEY: optionalString,
      QUIETER_MAIL_API_URL: optionalHttpUrl,
      QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED: optionalBooleanString,
      QUIETER_PREVIEW_PERSONAS_ENABLED: optionalBooleanString,
      QUIETER_SEARCH_ENGINE: z
        .enum(["tin", "postgres"])
        .default("tin")
        .refine(
          (engine) =>
            engine === "tin" ||
            runtimeEnv.QUIETER_SELF_HOSTED === "true" ||
            (runtimeEnv.QUIETER_DEPLOYMENT_ENV ?? "local") === "local",
          "Hosted deployments require TIN."
        ),
      QUIETER_SELF_HOSTED: optionalBooleanString,
      QUIETER_SELF_HOST_ALLOWED_EMAILS: selfHostAllowedEmails.optional(),
      QUIETER_SELF_HOST_BUSINESS: optionalBooleanString.refine(
        (enabled) =>
          enabled !== true ||
          (runtimeEnv.QUIETER_SELF_HOSTED === "true" &&
            runtimeEnv.QUIETER_SELF_HOST_MANAGED === "true"),
        "Business mode requires a managed self-host installation."
      ),
      QUIETER_SELF_HOST_DATABASE_HOST: optionalString,
      QUIETER_SELF_HOST_DATABASE_NAME: optionalString,
      QUIETER_SELF_HOST_DATABASE_USER: optionalString,
      QUIETER_SELF_HOST_DESKTOP: optionalBooleanString,
      QUIETER_SELF_HOST_INSTALLATION: optionalString,
      QUIETER_SELF_HOST_MAIL_API_ORIGIN: optionalHttpUrl,
      QUIETER_SELF_HOST_MANAGED: optionalBooleanString,
      QUIETER_SELF_HOST_MONTHLY_MAIL_CENTS: z.coerce
        .number()
        .int()
        .min(0)
        .max(100_000_000)
        .default(2500),
      QUIETER_SELF_HOST_OWNER_EMAIL: z
        .string()
        .trim()
        .toLowerCase()
        .pipe(z.email())
        .optional(),
      QUIETER_SELF_HOST_RUNTIME_ROLE: optionalString,
      QUIETER_STAGING_DATABASE_HOST: optionalString,
      R2_ACCESS_KEY_ID: optionalString,
      R2_ACCOUNT_ID: optionalString,
      R2_BUCKET: optionalString,
      R2_ENDPOINT: optionalHttpUrl,
      R2_SECRET_ACCESS_KEY: optionalString,
      SENTRY_AUTH_TOKEN: optionalString,
      SENTRY_DSN: optionalHttpUrl,
      SENTRY_ENVIRONMENT: optionalString,
      SENTRY_ORG: optionalString,
      SENTRY_PROJECT: optionalString,
      SES_CONFIGURATION_SET_NAME: optionalString,
      SES_FEEDBACK_TOPIC_ARN: optionalString,
      TODOIST_CLIENT_ID: optionalString,
      TODOIST_CLIENT_SECRET: optionalString,
      VITE_LOGO_DEV_PUBLISHABLE_KEY: optionalString,
      VITE_QUIETER_LOCAL_TELEMETRY: optionalBooleanString,
      VITE_SENTRY_DSN: optionalHttpUrl,
    },
  });

// oxlint-disable-next-line import/no-mutable-exports -- AWS linked secrets are attached at handler entry.
export let serverEnv = createServerEnv();

export const configureServerEnv = (overrides: RuntimeEnvironment) => {
  serverEnv = createServerEnv({ ...process.env, ...overrides });
};

type ServerStringKey = {
  [Key in keyof typeof serverEnv]-?: Exclude<
    (typeof serverEnv)[Key],
    undefined
  > extends string
    ? Key
    : never;
}[keyof typeof serverEnv];

export const requireServerEnv = (name: ServerStringKey) => {
  const value = serverEnv[name];

  if (typeof value !== "string" || value === "") {
    throw new Error(`${name} environment variable is missing.`);
  }

  return value;
};
